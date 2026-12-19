"""API for the iPhone app and the Apple Pay Shortcut.

A phone signs in with its token (see app/accounts/phones.py).

GET  /api/app/review, /api/app/categories and the confirm / label routes are
the web app's To review (app/routers/labelling.py) for the phone.
"""

from __future__ import annotations

import re
from decimal import Decimal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.databases import Databases, get_databases
from app.accounts.phones import forget_phone
from app.config import settings
from app.database import get_session
from app.models.bank_account import BankAccount
from app.models.pot import Pot
from app.models.tap_event import TapEvent
from app.models.transaction import Transaction
from app.models.transaction_split import TransactionSplit
from app.schemas.phone import (
    AccountOut,
    ItemOut,
    PotBudgetIn,
    PotBudgetsIn,
    PotMonthIn,
    NoPotCategoryOut,
    PotOut,
    PotsOut,
    RefreshOut,
    SetPotIn,
    SplitOut,
    SplitsIn,
    TapIn,
    TapOut,
)
from app.labelling.live import relabel
from app.labelling.present import name_of, why
from app.labelling.rules import make_rule
from app.models.merchant import Merchant
from app.routers import labelling as web_labelling
from app.routers import labelling_rules as web_rules
from app.routers.categories import CategoryOut
from app.routers.categories import _full as all_categories
from app.services.clock import local_today
from app.services.lunchflow import LunchFlowError
from app.services.pots import (
    PotMap,
    compute_month,
    load_pot_map,
    load_splits,
    month_bounds,
    month_key,
    save_budgets,
)
from app.services.sources import (
    countable_taps,
    countable_transactions,
    statement_source_by_id,
)
from app.services.sync import seconds_since_last_sync, sync_all
from app.services.taps import record_tap

router = APIRouter(prefix="/api/app", tags=["phone"])

ZERO = Decimal(0)


def _parse_month(month: str | None) -> tuple[int, int]:
    if not month:
        today = local_today()
        return today.year, today.month
    m = re.fullmatch(r"(\d{4})-(\d{2})", month)
    if not m or not 1 <= int(m.group(2)) <= 12:
        raise HTTPException(422, "month must look like 2026-12")
    return int(m.group(1)), int(m.group(2))


def _money(value: Decimal) -> str:
    sign = "-" if value < 0 else ""
    return f"{sign}£{abs(value):,.2f}"


async def build_pots(session: AsyncSession, month: str | None) -> PotsOut:
    year, mon = _parse_month(month)
    today = local_today()
    summary = await compute_month(session, year, mon, today)
    fraction = summary.day_of_month / summary.days_in_month
    pots: list[PotOut] = []
    for line in summary.pots:
        net = line.spent - line.income
        used = (
            float(net / line.budget) if line.budget > 0 else (1.0 if net > 0 else 0.0)
        )
        if line.remaining < 0:
            status = "over"
        elif line.pace() > fraction + 0.1:
            status = "ahead"
        else:
            status = "ok"
        pots.append(
            PotOut(
                id=line.id,
                name=line.name,
                budget=line.budget,
                spent=line.spent,
                pending=line.pending,
                income=line.income,
                net_spent=line.net_spent,
                remaining=line.remaining,
                unconfirmed=line.unconfirmed,
                upfront=line.upfront,
                used_fraction=round(used, 4),
                status=status,
                is_default=line.is_default,
            )
        )
    accounts = (
        (await session.execute(select(BankAccount).order_by(BankAccount.id)))
        .scalars()
        .all()
    )
    synced = [a.last_synced_at for a in accounts if a.last_synced_at]
    return PotsOut(
        month=summary.month,
        day_of_month=summary.day_of_month,
        days_in_month=summary.days_in_month,
        month_fraction=round(fraction, 4),
        total_budget=sum((p.budget for p in pots), ZERO),
        total_spent=sum((p.spent for p in pots), ZERO),
        total_income=sum((p.income for p in pots), ZERO),
        total_remaining=sum((p.remaining for p in pots), ZERO),
        salary=summary.salary,
        unallocated_income=summary.unallocated_income,
        unallocated_count=summary.unallocated_count,
        unpotted_spend=summary.unpotted_spend,
        categories_without_pot=[
            NoPotCategoryOut(**vars(line))
            for line in sorted(summary.no_pot.values(), key=lambda c: c.name.lower())
        ],
        unconfirmed_spend=summary.unconfirmed_spend,
        pots=pots,
        accounts=[
            AccountOut(
                id=a.id,
                name=a.name,
                institution=a.institution,
                balance=a.balance,
                last_synced_at=a.last_synced_at,
                last_sync_error=a.last_sync_error,
                wallet_card_names=a.wallet_card_names,
            )
            for a in accounts
        ],
        last_synced_at=min(synced) if synced else None,
    )


@router.get("/pots", response_model=PotsOut)
async def get_pots(
    month: str | None = Query(None, description="YYYY-MM, defaults to this month"),
    session: AsyncSession = Depends(get_session),
) -> PotsOut:
    return await build_pots(session, month)


@router.post("/refresh", response_model=RefreshOut)
async def refresh(session: AsyncSession = Depends(get_session)) -> RefreshOut:
    """Pull the latest from Lunch Flow (debounced), then return the pots."""
    since = seconds_since_last_sync(session)
    if since is not None and since < settings.REFRESH_DEBOUNCE_SECONDS:
        return RefreshOut(
            synced=False,
            message="Synced a moment ago",
            pots=await build_pots(session, None),
        )
    try:
        results = await sync_all(session, trigger="app")
    except (LunchFlowError, httpx.HTTPError):
        # Why is on Setup & accounts, where it can be put right.
        return RefreshOut(synced=False, message="Couldn't reach your bank connection",
                          pots=await build_pots(session, None))
    errors = [r for r in results if r.error]
    if not results:
        message = "No bank connected"
    elif errors:
        message = f"Could not refresh {', '.join(r.name for r in errors)}"
    else:
        message = f"{sum(r.inserted for r in results)} new transactions"
    return RefreshOut(
        synced=bool(results), message=message, pots=await build_pots(session, None)
    )


async def _items_for_month(
    session: AsyncSession, year: int, mon: int
) -> tuple[list[Transaction], list[TapEvent]]:
    """The same rows the pot totals count (services/sources.py)."""
    start, end = month_bounds(year, mon)
    return (
        await countable_transactions(session, start, end, month_key(year, mon)),
        await countable_taps(session, start, end),
    )


_ORIGIN = {"lunchflow": "bank", "amex": "amex statement", "chase": "chase statement",
           "barclaycard": "barclaycard statement"}


def _label_fields(t: Transaction | TapEvent, pot_map: PotMap,
                  merchants: dict[int, Merchant] | None) -> dict:
    confirmed = t.label_state == "confirmed"
    cid = t.category_id if confirmed else None
    sid = (t.suggested_category_id if isinstance(t, Transaction) else t.category_id
           ) if not confirmed else None
    fields = {
        "category": name_of(pot_map.cats, cid),
        "category_id": cid,
        "label_state": t.label_state,
        "suggested_category": name_of(pot_map.cats, sid),
        "suggested_category_id": sid,
        "merchant_id": t.merchant_id,
    }
    if isinstance(t, Transaction):
        m = (merchants or {}).get(t.merchant_id)
        fields["why"] = why(t, m, pot_map.rules.get(t.label_rule_id), pot_map.cats)
    return fields


async def merchants_by_id(session: AsyncSession) -> dict[int, Merchant]:
    return {m.id: m for m in (await session.execute(select(Merchant))).scalars()}


def _txn_item(
    t: Transaction,
    pot_map: PotMap,
    sources: dict[int, str] | None = None,
    splits: list[TransactionSplit] | None = None,
    pot_amount: Decimal | None = None,
    merchants: dict[int, Merchant] | None = None,
) -> ItemOut:
    source = (sources or {}).get(t.statement_id or 0)
    return ItemOut(
        kind="transaction",
        id=t.id,
        date=t.date,
        description=t.description,
        merchant=t.merchant,
        amount=t.amount,
        is_credit=t.is_credit,
        status=t.status or "booked",
        **_label_fields(t, pot_map, merchants),
        pot_id=t.pot_id,
        pot_source=t.pot_source,
        pot_month=t.pot_month,
        origin="bank" if t.account_id is not None else _ORIGIN.get(source or "", source),
        splits=[SplitOut(pot_id=s.pot_id, amount=s.amount) for s in splits or []],
        pot_amount=pot_amount,
    )


def _tap_item(t: TapEvent, pot_map: PotMap) -> ItemOut:
    return ItemOut(
        kind="tap",
        id=t.id,
        date=t.date,
        description=t.merchant,
        merchant=t.merchant,
        amount=t.amount,
        is_credit=False,
        status="tap",
        **_label_fields(t, pot_map, None),
        pot_id=t.pot_id,
        pot_source="manual" if t.pot_id else None,
        card_name=t.card_name,
        origin="apple pay",
    )


@router.get("/pots/{pot_id}/items", response_model=list[ItemOut])
async def pot_items(
    pot_id: int,
    month: str | None = None,
    session: AsyncSession = Depends(get_session),
) -> list[ItemOut]:
    year, mon = _parse_month(month)
    pot_map = await load_pot_map(session)
    if pot_id not in {p.id for p in pot_map.pots}:
        raise HTTPException(404, "Pot not found")
    txns, taps = await _items_for_month(session, year, mon)
    sources = await statement_source_by_id(session)
    splits = await load_splits(session, [t.id for t in txns])
    merchants = await merchants_by_id(session)
    items: list[ItemOut] = []
    for t in txns:
        choice = pot_map.choose(t, splits.get(t.id))
        if choice.kind not in ("spend", "income"):
            continue
        # A split can put several parts in one pot (e.g. rent and bills both in
        # Rent & bills): list the payment once, with those parts added up.
        parts = [part for part_pot, part in choice.parts if part_pot == pot_id]
        if parts:
            items.append(_txn_item(t, pot_map, sources, splits.get(t.id), sum(parts, ZERO),
                                   merchants))
    for tap in taps:
        choice = pot_map.choose_tap(tap)
        if choice.kind == "internal":
            continue
        if any(part_pot == pot_id for part_pot, _ in choice.parts):
            items.append(_tap_item(tap, pot_map))
    items.sort(key=lambda i: (i.date, i.id), reverse=True)
    return items


@router.get("/to-sort", response_model=list[ItemOut])
async def to_sort(
    month: str | None = None, session: AsyncSession = Depends(get_session)
) -> list[ItemOut]:
    """This month's payments waiting in To review: not confirmed, and not put
    in a pot or split by you. (The web app's To review covers every month.)"""
    year, mon = _parse_month(month)
    pot_map = await load_pot_map(session)
    txns, taps = await _items_for_month(session, year, mon)
    sources = await statement_source_by_id(session)
    splits = await load_splits(session, [t.id for t in txns])
    merchants = await merchants_by_id(session)
    items: list[ItemOut] = []
    for t in txns:
        if pot_map.choose(t, splits.get(t.id)).unconfirmed:
            items.append(_txn_item(t, pot_map, sources, merchants=merchants))
    for tap in taps:
        if pot_map.choose_tap(tap).unconfirmed:
            items.append(_tap_item(tap, pot_map))
    items.sort(key=lambda i: (i.date, i.id), reverse=True)
    return items


async def _check_pot(session: AsyncSession, pot_id: int | None) -> Pot | None:
    if pot_id is None:
        return None
    pot = await session.get(Pot, pot_id)
    if pot is None:
        raise HTTPException(404, "Pot not found")
    return pot


@router.put("/transactions/{txn_id}/pot", response_model=ItemOut)
async def set_transaction_pot(
    txn_id: int, body: SetPotIn, session: AsyncSession = Depends(get_session)
) -> ItemOut:
    txn = await session.get(Transaction, txn_id)
    if txn is None:
        raise HTTPException(404, "Transaction not found")
    await _check_pot(session, body.pot_id)
    pot_map = await load_pot_map(session)
    is_income = pot_map.choose(txn).kind == "income"
    await session.execute(delete(TransactionSplit).where(TransactionSplit.transaction_id == txn.id))
    txn.pot_id = body.pot_id
    txn.pot_source = "manual" if body.pot_id is not None else None
    if body.save_rule and body.pot_id is not None and is_income:
        if txn.merchant_id is None:
            raise HTTPException(422, "This payment has no payer to make a rule for")
        payer = await session.get(Merchant, txn.merchant_id)
        conditions: dict = {"merchant_id": txn.merchant_id, "direction": "in"}
        if body.match_amount:
            conditions["amount"] = {"op": "eq", "value": str(Decimal(txn.amount))}
        session.add(make_rule(conditions, {"pot_id": body.pot_id}, "correction",
                              note=payer.display_name if payer else None))
        # The rule decides the pot from now on, this payment included.
        txn.pot_id = None
        txn.pot_source = None
        await session.flush()
        await relabel(session)
    await session.commit()
    pot_map = await load_pot_map(session)
    return _txn_item(txn, pot_map, await statement_source_by_id(session),
                     merchants=await merchants_by_id(session))


@router.put("/transactions/{txn_id}/month", response_model=ItemOut)
async def set_transaction_month(
    txn_id: int, body: PotMonthIn, session: AsyncSession = Depends(get_session)
) -> ItemOut:
    """Count a payment in another month's pots (or back in the month it was
    paid, with null). Its pot and category stay as they are."""
    txn = await session.get(Transaction, txn_id)
    if txn is None:
        raise HTTPException(404, "Transaction not found")
    paid = month_key(txn.date.year, txn.date.month)
    txn.pot_month = body.month if body.month != paid else None
    await session.commit()
    pot_map = await load_pot_map(session)
    return _txn_item(txn, pot_map, await statement_source_by_id(session),
                     merchants=await merchants_by_id(session))


@router.put("/transactions/{txn_id}/splits", response_model=ItemOut)
async def set_transaction_splits(
    txn_id: int, body: SplitsIn, session: AsyncSession = Depends(get_session)
) -> ItemOut:
    """Customise allocation: split one payment across several pots."""
    txn = await session.get(Transaction, txn_id)
    if txn is None:
        raise HTTPException(404, "Transaction not found")
    pot_map = await load_pot_map(session)
    if pot_map.choose(txn).kind not in ("spend", "income"):
        raise HTTPException(422, "Only spending and money from others can be split")
    if len(body.splits) < 2:
        raise HTTPException(422, "Choose at least two pots to split between")
    pot_ids = [s.pot_id for s in body.splits]
    if len(set(pot_ids)) != len(pot_ids):
        raise HTTPException(422, "Each pot can appear only once in a split")
    for pot_id in pot_ids:
        await _check_pot(session, pot_id)
    total = sum((s.amount for s in body.splits), Decimal(0))
    if total != Decimal(txn.amount):
        raise HTTPException(
            422, f"The parts add up to £{total:.2f}, not the payment's £{Decimal(txn.amount):.2f}"
        )

    await session.execute(delete(TransactionSplit).where(TransactionSplit.transaction_id == txn.id))
    session.add_all(
        TransactionSplit(transaction_id=txn.id, pot_id=s.pot_id, amount=s.amount)
        for s in body.splits
    )
    # The parts decide the pots; "split" also keeps income rules off it.
    txn.pot_id = None
    txn.pot_source = "split"
    await session.commit()
    splits = (await load_splits(session, [txn.id])).get(txn.id)
    return _txn_item(txn, pot_map, await statement_source_by_id(session), splits)


@router.delete("/transactions/{txn_id}/splits", status_code=204)
async def delete_transaction_splits(
    txn_id: int, session: AsyncSession = Depends(get_session)
) -> None:
    """Undo a split: the payment goes back to its usual pot, or to sort."""
    txn = await session.get(Transaction, txn_id)
    if txn is None:
        raise HTTPException(404, "Transaction not found")
    await session.execute(delete(TransactionSplit).where(TransactionSplit.transaction_id == txn.id))
    if txn.pot_source == "split":
        txn.pot_source = None
    await session.commit()


@router.post("/taps", response_model=TapOut)
async def post_tap(body: TapIn, session: AsyncSession = Depends(get_session)) -> TapOut:
    try:
        tap = await record_tap(
            session,
            amount=body.amount,
            merchant=body.merchant,
            card=body.card,
            occurred_at=body.occurred_at,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    await session.commit()
    await relabel(session)
    pot_map = await load_pot_map(session)
    parts = pot_map.choose_tap(tap).parts
    pot_id = parts[0][0] if parts else None
    pots = await build_pots(session, None)
    pot = next((p for p in pots.pots if p.id == pot_id), None)
    if pot is None:
        message = f"{_money(tap.amount)} at {tap.merchant} recorded"
    else:
        message = f"{pot.name}: {_money(pot.remaining)} left this month"
    return TapOut(
        tap_id=tap.id,
        status=tap.status,
        amount=tap.amount,
        currency=tap.currency,
        category=pot_map.category_name(tap.category_id),
        pot_id=pot.id if pot else None,
        pot_name=pot.name if pot else None,
        pot_remaining=pot.remaining if pot else None,
        message=message,
    )


@router.put("/taps/{tap_id}/pot", response_model=ItemOut)
async def set_tap_pot(
    tap_id: int, body: SetPotIn, session: AsyncSession = Depends(get_session)
) -> ItemOut:
    tap = await session.get(TapEvent, tap_id)
    if tap is None:
        raise HTTPException(404, "Tap not found")
    await _check_pot(session, body.pot_id)
    tap.pot_id = body.pot_id
    if tap.matched_transaction_id:
        txn = await session.get(Transaction, tap.matched_transaction_id)
        if txn is not None:
            txn.pot_id = body.pot_id
            txn.pot_source = "manual" if body.pot_id is not None else None
    await session.commit()
    return _tap_item(tap, await load_pot_map(session))


@router.delete("/taps/{tap_id}", status_code=204)
async def delete_tap(tap_id: int, session: AsyncSession = Depends(get_session)) -> None:
    """For a tap that never went through (Shortcuts also fires on declines)."""
    tap = await session.get(TapEvent, tap_id)
    if tap is None:
        raise HTTPException(404, "Tap not found")
    tap.status = "deleted"
    await session.commit()


def _editable_month(month: str | None) -> str:
    """The month budgets are being saved for: this month or next. Past months
    keep the budgets they had."""
    year, mon = _parse_month(month)
    today = local_today()
    this = month_key(today.year, today.month)
    upcoming = month_key(today.year + today.month // 12, today.month % 12 + 1)
    key = month_key(year, mon)
    if key < this:
        raise HTTPException(422, "Budgets for past months can't be changed")
    if key > upcoming:
        raise HTTPException(422, "Budgets can be set for this month or next month")
    return key


@router.put("/pots", response_model=PotsOut)
async def set_pot_budgets(
    body: PotBudgetsIn,
    month: str | None = Query(
        None, description="YYYY-MM the budgets start from: this month (default) or next"
    ),
    session: AsyncSession = Depends(get_session),
) -> PotsOut:
    """Edit pots: save several budgets at once, all or nothing. They apply from
    `month` on, except in later months that have budgets of their own."""
    key = _editable_month(month)
    ids = [entry.pot_id for entry in body.budgets]
    found = set((await session.execute(select(Pot.id).where(Pot.id.in_(ids)))).scalars())
    if len(found) != len(ids):
        raise HTTPException(404, "Pot not found")
    await save_budgets(session, key, {e.pot_id: e.monthly_budget for e in body.budgets})
    await session.commit()
    return await build_pots(session, key)


@router.put("/pots/{pot_id}", response_model=PotsOut)
async def set_pot_budget(
    pot_id: int, body: PotBudgetIn, session: AsyncSession = Depends(get_session)
) -> PotsOut:
    """Change one pot's budget from this month on."""
    await _check_pot(session, pot_id)
    await save_budgets(session, _editable_month(None), {pot_id: body.monthly_budget})
    await session.commit()
    return await build_pots(session, None)


@router.delete("/this-phone", status_code=204)
async def sign_this_phone_out(
    request: Request, dbs: Databases = Depends(get_databases)
) -> None:
    """The app signing itself out. Its token was checked on the way in."""
    token = request.headers.get("authorization", "").partition(" ")[2].strip()
    if not token:
        raise HTTPException(400, "Only a phone can sign itself out")
    async with dbs.sign_in() as sign_in:
        await forget_phone(sign_in, token)


@router.get("/accounts", response_model=list[AccountOut])
async def list_accounts(
    session: AsyncSession = Depends(get_session),
) -> list[AccountOut]:
    return (await build_pots(session, None)).accounts


# --- To review (rules v2) ------------------------------------------------------
# The web app's To review, behind the device token, so the phone shows the
# same groups and its answers go through the same corrections.


@router.get("/review", response_model=web_labelling.ReviewOut)
async def to_review(session: AsyncSession = Depends(get_session)) -> web_labelling.ReviewOut:
    """Every payment waiting, from every month: grouped by merchant, the
    always-reviewed ones one at a time, and money in."""
    return await web_labelling.review(session)


@router.get("/categories", response_model=list[CategoryOut])
async def categories(session: AsyncSession = Depends(get_session)) -> list[CategoryOut]:
    """Categories you can choose (hidden ones left out)."""
    return [c for c in await all_categories(session) if not c.hidden]


@router.post("/rules", response_model=web_rules.RuleOut, status_code=201)
async def create_rule(body: web_rules.RuleIn,
                      session: AsyncSession = Depends(get_session)) -> web_rules.RuleOut:
    """Save a rule from the phone, as the web does: e.g. always split a merchant this way."""
    return await web_rules.create(body, session)


@router.post("/review/confirm", response_model=web_labelling.LabelOut)
async def confirm_group(body: web_labelling.ConfirmGroupIn,
                        session: AsyncSession = Depends(get_session)) -> web_labelling.LabelOut:
    """Confirm a merchant's group: its usual category from now on."""
    return await web_labelling.confirm_group(body, session)


@router.post("/payments/{txn_id}/confirm", response_model=web_labelling.LabelOut)
async def confirm_payment(txn_id: int,
                          session: AsyncSession = Depends(get_session)) -> web_labelling.LabelOut:
    """Confirm one payment's suggestion."""
    return await web_labelling.confirm_payment(txn_id, session)


@router.post("/payments/{txn_id}/label", response_model=web_labelling.LabelOut)
async def label_payment(txn_id: int, body: web_labelling.LabelIn,
                        session: AsyncSession = Depends(get_session)) -> web_labelling.LabelOut:
    """Choose a category: scope one | future | past_and_future | payer_amount."""
    return await web_labelling.label(txn_id, body, session)


@router.post("/merchants/{merchant_id}/always-review", response_model=web_labelling.LabelOut)
async def always_review(merchant_id: int,
                        session: AsyncSession = Depends(get_session)) -> web_labelling.LabelOut:
    """Ask about every payment from this merchant."""
    return await web_labelling.always_review(merchant_id, session)
