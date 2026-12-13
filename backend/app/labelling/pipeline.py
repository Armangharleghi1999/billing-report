"""Run the labelling pipeline over stored payments ("rescan").

    rows = await load_rows(session)          # stage 1: clean
    resolver = await resolve_rows(...)       # stage 2: find merchant
    labels = await label_rows(...)           # stages 3-4, written to the new columns

Payments you labelled by hand keep their category. Until switch-over this
writes only the new label columns; the app still reads `category`.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.labelling.categories import CategoryIndex, load_category_index
from app.labelling.clean import Cleaned, IncomingTxn, bank_key, clean
from app.labelling.engine import Facts, Label, Labeller, build_similar_index
from app.labelling.merchant_list import MerchantList, bundled_list
from app.labelling.resolve import MerchantResolver
from app.labelling.rules import RuleSet
from app.labelling.transfers import PairCandidate, find_pairs
from app.models.app_setting import AppSetting
from app.models.bank_account import BankAccount
from app.models.statement import Statement
from app.models.tap_event import TapEvent
from app.models.transaction import Transaction
from app.labelling.text import text_for
from app.services.sources import PDF_SOURCES

OWNER_NAMES = "owner_names"


@dataclass
class Row:
    txn: Transaction
    source: str
    institution: str | None
    cleaned: Cleaned
    countable: bool = True

    @property
    def bank(self) -> str:
        return bank_key(self.source, self.institution)

    @property
    def account(self) -> str:
        if self.txn.account_id is not None:
            return f"account:{self.txn.account_id}"
        return f"pdf:{self.source}"


async def get_owner_names(session: AsyncSession) -> list[str]:
    setting = await session.get(AppSetting, OWNER_NAMES)
    value = setting.value if setting else None
    return [str(v) for v in value] if isinstance(value, list) else []


async def set_owner_names(session: AsyncSession, names: list[str]) -> None:
    setting = await session.get(AppSetting, OWNER_NAMES)
    cleaned = [n.strip() for n in names if n.strip()]
    if setting is None:
        session.add(AppSetting(key=OWNER_NAMES, value=cleaned))
    else:
        setting.value = cleaned


def incoming(txn: Transaction, source: str, institution: str | None) -> IncomingTxn:
    return IncomingTxn(
        source=source,
        raw_description=txn.description or "",
        raw_merchant=txn.merchant,
        institution=institution,
        is_credit=bool(txn.is_credit),
        amount=Decimal(txn.amount),
    )


async def load_rows(session: AsyncSession) -> list[Row]:
    """Every stored payment, cleaned (stage 1), with which ones count.

    A statement row doesn't count from the first day live sync has data for
    its bank (the same rule as services/sources.py).
    """
    result = await session.execute(
        select(Transaction, Statement.source, BankAccount.institution)
        .join(Statement, Transaction.statement_id == Statement.id)
        .outerjoin(BankAccount, Transaction.account_id == BankAccount.id)
        .order_by(Transaction.date, Transaction.id)
    )
    rows = [
        Row(txn, source, institution, clean(incoming(txn, source, institution)))
        for txn, source, institution in result.all()
    ]
    first_live: dict[str, date] = {}
    for row in rows:
        if row.txn.account_id is not None:
            bank = row.bank
            if bank not in first_live or row.txn.date < first_live[bank]:
                first_live[bank] = row.txn.date
    for row in rows:
        if row.txn.account_id is None and row.source in PDF_SOURCES:
            cutoff = first_live.get(row.bank)
            row.countable = cutoff is None or row.txn.date < cutoff
    return rows


async def resolve_rows(
    session: AsyncSession, rows: list[Row], resolver: MerchantResolver
) -> None:
    """Stage 2: write the cleaned fields and the merchant onto each payment."""
    resolved = []
    for row in rows:
        c = row.cleaned
        row.txn.counterparty = c.counterparty
        row.txn.reference = c.reference
        row.txn.processor = c.processor
        row.txn.txn_type = c.txn_type
        resolved.append(resolver.resolve(c))
    session.add_all(resolver.created)
    await session.flush()
    resolver.created = []
    resolver.index_ids()
    for row, merchant in zip(rows, resolved):
        row.txn.merchant_id = merchant.id


def pairs_for(rows: list[Row]) -> dict[int, int]:
    return find_pairs(
        [
            PairCandidate(
                id=r.txn.id,
                date=r.txn.date,
                amount=Decimal(r.txn.amount),
                is_credit=bool(r.txn.is_credit),
                bank=r.bank,
                txn_type=r.cleaned.txn_type,
                counterparty=r.cleaned.counterparty,
                account_id=r.txn.account_id,
            )
            for r in rows
            if r.countable
        ]
    )


# Label sources that pin a payment's category: you set it, or it was kept
# when you changed its merchant's usual category ("This and future").
PINNED_SOURCES = ("manual", "kept")


def manual_category(txn: Transaction, cats: CategoryIndex,
                    legacy: bool = True) -> tuple[int | None, str]:
    """A category you set by hand, and whether it was set (manual) or kept.

    Until switch-over a category set by hand in the old columns counts too
    (`legacy`). The switch-over copies those into the new columns once; after
    it only the new columns count, so a pin you remove stays removed.
    """
    if txn.label_source in PINNED_SOURCES and txn.category_id is not None:
        return txn.category_id, txn.label_source
    if legacy and txn.category_source == "manual":
        cat = cats.for_legacy(txn.category)
        return (cat.id if cat else None), "manual"
    return None, "manual"


async def make_labeller(
    session: AsyncSession, resolver: MerchantResolver, cats: CategoryIndex,
    merchant_list: MerchantList,
) -> Labeller:
    return Labeller(
        cats=cats,
        rules=await RuleSet.load(session),
        merchant_list=merchant_list,
        owner_names=await get_owner_names(session),
        similar=build_similar_index(list(resolver.by_key.values())),
    )


async def label_rows(
    session: AsyncSession,
    rows: list[Row],
    resolver: MerchantResolver,
    cats: CategoryIndex,
    merchant_list: MerchantList | None = None,
    legacy_manual: bool = True,
) -> dict[int, Label]:
    """Stages 3-4 for every payment; writes the label columns."""
    merchant_list = merchant_list or bundled_list()
    labeller = await make_labeller(session, resolver, cats, merchant_list)
    pairs = pairs_for(rows)
    type_of = {r.txn.id: r.cleaned.txn_type for r in rows}
    labels: dict[int, Label] = {}
    for row in rows:
        txn = row.txn
        manual_id, manual_source = manual_category(txn, cats, legacy_manual)
        facts = Facts(
            id=txn.id,
            is_credit=bool(txn.is_credit),
            amount=Decimal(txn.amount),
            txn_type=row.cleaned.txn_type,
            counterparty=row.cleaned.counterparty,
            account=row.account,
            text=text_for(txn),
            merchant=resolver.by_id[txn.merchant_id],
            paired=txn.id in pairs,
            partner_type=type_of.get(pairs[txn.id]) if txn.id in pairs else None,
            manual_category_id=manual_id,
            manual_source=manual_source,
        )
        label = labeller.label(facts)
        labels[txn.id] = label
        txn.label_state = label.state
        txn.label_source = label.source
        txn.category_id = label.category_id
        txn.suggested_category_id = label.suggested_category_id
        txn.label_rule_id = label.rule.id if label.rule is not None else None
    await session.flush()
    return labels


async def label_taps(
    session: AsyncSession, resolver: MerchantResolver, cats: CategoryIndex,
    merchant_list: MerchantList | None = None,
) -> int:
    """Apple Pay taps go through the same stages (their names are already clean)."""
    merchant_list = merchant_list or bundled_list()
    taps = list((await session.execute(select(TapEvent))).scalars())
    cleaned = [clean(IncomingTxn("tap", t.merchant or "", is_credit=False)) for t in taps]
    merchants = [resolver.resolve(c) for c in cleaned]
    session.add_all(resolver.created)
    await session.flush()
    resolver.created = []
    resolver.index_ids()
    labeller = await make_labeller(session, resolver, cats, merchant_list)
    for tap, c, m in zip(taps, cleaned, merchants):
        label = labeller.label(
            Facts(
                id=tap.id, is_credit=False, amount=Decimal(tap.amount), txn_type=c.txn_type,
                counterparty=c.counterparty, account=f"tap:{tap.card_name}",
                text=tap.merchant or "", merchant=m,
            )
        )
        tap.merchant_id = m.id
        tap.category_id = label.shown_category_id
        tap.label_state = label.state
    await session.flush()
    return len(taps)


async def rescan(session: AsyncSession, legacy_manual: bool = True,
                 ) -> tuple[list[Row], dict[int, Label], MerchantResolver]:
    """Stages 1-4 for every payment and tap. Caller commits."""
    cats = await load_category_index(session)
    resolver = await MerchantResolver.load(session, bundled_list())
    rows = await load_rows(session)
    await resolve_rows(session, rows, resolver)
    labels = await label_rows(session, rows, resolver, cats, legacy_manual=legacy_manual)
    await label_taps(session, resolver, cats)
    return rows, labels, resolver
