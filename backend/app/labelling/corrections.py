"""Corrections and confirmations (design §5.3, §6).

Labels are worked out afresh on every relabel, so a change to a merchant's
usual category would reach all its payments. The scopes decide which:

  one              this payment only (a manual label)
  future           the merchant's usual category from now on; earlier
                   payments keep the category they had ("kept")
  past_and_future  the usual category for all its payments, except ones you
                   set by hand and ones you untick in the preview
  payer_amount     money in: a rule for this payer and this exact amount

Confirming a merchant in To review is `future` for the whole group: its
unconfirmed payments take the category, confirmed ones stay as they are.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.state import state_of
from app.labelling.clean.common import is_processor_only
from app.labelling.pipeline import rescan
from app.labelling.rules import make_rule
from app.models.merchant import Merchant
from app.models.transaction import Transaction
from app.models.transaction_split import TransactionSplit

SCOPES = ("one", "future", "past_and_future", "payer_amount")


def checked_every_time(merchant: Merchant) -> bool:
    """Generic platforms, and a bare payment processor ("Stripe" alone could
    be any business): every payment is asked about, none gets a usual category."""
    return bool(merchant.always_review) or is_processor_only(merchant.display_name)


class CorrectionError(ValueError):
    pass


@dataclass
class Change:
    """A payment whose label changes (plain values, so a preview survives its rollback)."""

    txn_id: int
    date: object
    description: str
    amount: Decimal
    is_credit: bool
    old_state: str | None
    old_category_id: int | None  # confirmed, or the suggestion when not
    new_state: str | None
    new_category_id: int | None


def _change(t: Transaction, old: tuple[str | None, int | None]) -> Change:
    return Change(t.id, t.date, t.description, Decimal(t.amount), bool(t.is_credit),
                  old[0], old[1], *_shown(t))


def _shown(txn: Transaction) -> tuple[str | None, int | None]:
    cid = txn.category_id if txn.label_state == "confirmed" else txn.suggested_category_id
    return txn.label_state, cid


async def merchant_payments(session: AsyncSession, merchant_id: int) -> list[Transaction]:
    return list((await session.execute(
        select(Transaction).where(Transaction.merchant_id == merchant_id)
        .order_by(Transaction.date, Transaction.id)
    )).scalars())


def _unpin(txn: Transaction) -> None:
    if txn.label_source in ("manual", "kept"):
        txn.label_source = None
        txn.category_id = None
        txn.label_state = None


def _pin(txn: Transaction, category_id: int | None, source: str) -> None:
    txn.label_source = source
    txn.category_id = category_id
    txn.suggested_category_id = None
    txn.label_state = "confirmed"
    txn.label_rule_id = None


def accept_suggestion(txn: Transaction) -> None:
    """Keep this payment's suggestion as its category (To review › dismiss
    older): pinned like a kept label, so relabelling leaves it."""
    _pin(txn, txn.suggested_category_id, "kept")


async def _clear_pot_choice(session: AsyncSession, txn: Transaction) -> None:
    """A new category decides the pot again: drop a pot or split you chose."""
    if txn.pot_source in ("manual", "split"):
        await session.execute(
            delete(TransactionSplit).where(TransactionSplit.transaction_id == txn.id))
        txn.pot_id = None
        txn.pot_source = None


def set_usual(merchant: Merchant, is_credit: bool, category_id: int | None,
              source: str) -> None:
    """The merchant's usual category for money out (or in)."""
    if category_id is not None and (merchant.always_review
                                    or is_processor_only(merchant.display_name)):
        raise CorrectionError(
            f"{merchant.display_name} is checked every time, so it has no usual category")
    if is_credit:
        merchant.default_in_category_id = category_id
    else:
        merchant.default_category_id = category_id
    merchant.default_source = source
    now = datetime.now()
    merchant.confirmed_at = merchant.confirmed_at or now
    merchant.checked_at = now


async def _set_usual_keeping_past(session: AsyncSession, merchant: Merchant, is_credit: bool,
                                  category_id: int, source: str,
                                  before: tuple | None) -> list[Change]:
    """Set the usual category; confirmed payments earlier than `before`
    (all of them when None) keep the category they had."""
    payments = await merchant_payments(session, merchant.id)
    was = {t.id: _shown(t) for t in payments}
    set_usual(merchant, is_credit, category_id, source)
    await rescan(session, legacy_manual=False)
    changes = []
    for t in payments:
        old_state, old_cid = was[t.id]
        earlier = before is None or (t.date, t.id) < before
        if earlier and old_state == "confirmed" and _shown(t) != (old_state, old_cid):
            _pin(t, old_cid, "kept")
        if _shown(t) != (old_state, old_cid):
            changes.append(_change(t, (old_state, old_cid)))
    await session.flush()
    return changes


async def label_one(session: AsyncSession, txn: Transaction, category_id: int) -> None:
    await _clear_pot_choice(session, txn)
    _pin(txn, category_id, "manual")
    await session.flush()


async def _past_and_future(session: AsyncSession, merchant: Merchant, txn: Transaction,
                           category_id: int, keep_ids: set[int]) -> list[Change]:
    payments = await merchant_payments(session, merchant.id)
    was = {t.id: _shown(t) for t in payments}
    for t in payments:
        if t.label_source == "kept" or t.id == txn.id:
            _unpin(t)
    if txn.pot_source in ("manual", "split"):
        await _clear_pot_choice(session, txn)
    set_usual(merchant, bool(txn.is_credit), category_id, "correction")
    await rescan(session, legacy_manual=False)
    changes = []
    for t in payments:
        old_state, old_cid = was[t.id]
        if t.id in keep_ids and old_state == "confirmed":
            _pin(t, old_cid, "kept")
        if _shown(t) != (old_state, old_cid):
            changes.append(_change(t, (old_state, old_cid)))
    await session.flush()
    return changes


async def correct(session: AsyncSession, txn: Transaction, category_id: int, scope: str,
                  keep_ids: set[int] | None = None, preview: bool = False) -> list[Change]:
    """Apply a correction (and commit), or with `preview` work out what it
    would change and undo it. Returns the payments whose label changes.

    A preview ends in a rollback, which expires everything the session had
    loaded: reload what you need afterwards."""
    if scope not in SCOPES:
        raise CorrectionError(f"Unknown scope {scope!r}")
    merchant = await session.get(Merchant, txn.merchant_id) if txn.merchant_id else None
    if scope != "one" and merchant is None:
        raise CorrectionError("This payment has no merchant yet")
    async with state_of(session).relabel_lock:
        try:
            before = _shown(txn)
            if scope == "one":
                await label_one(session, txn, category_id)
                changes = [_change(txn, before)]
            elif scope == "future":
                if checked_every_time(merchant):
                    raise CorrectionError(
                        f"{merchant.display_name} is checked every time: use 'Just this one'")
                _unpin(txn)
                await _clear_pot_choice(session, txn)
                changes = await _set_usual_keeping_past(
                    session, merchant, bool(txn.is_credit), category_id, "correction",
                    before=(txn.date, txn.id))
            elif scope == "past_and_future":
                if checked_every_time(merchant):
                    raise CorrectionError(
                        f"{merchant.display_name} is checked every time: use 'Just this one'")
                changes = await _past_and_future(session, merchant, txn, category_id,
                                                 keep_ids or set())
            else:  # payer_amount
                if not txn.is_credit:
                    raise CorrectionError("'Only when it's this amount' is for money in")
                _unpin(txn)
                await _clear_pot_choice(session, txn)
                session.add(make_rule(
                    {"merchant_id": merchant.id, "direction": "in",
                     "amount": {"op": "eq", "value": str(Decimal(txn.amount))}},
                    {"category_id": category_id}, "correction",
                    note=f"{merchant.display_name} £{Decimal(txn.amount)}"))
                await session.flush()
                await rescan(session, legacy_manual=False)
                changes = [_change(txn, before)]
        except Exception:
            await session.rollback()
            raise
        if preview:
            await session.rollback()
        else:
            await session.commit()
    return changes


async def confirm_merchant(session: AsyncSession, merchant: Merchant, is_credit: bool,
                           category_id: int) -> list[Change]:
    """To review's Confirm for a group: the usual category from now on, and
    for its unconfirmed payments; confirmed ones keep theirs."""
    async with state_of(session).relabel_lock:
        try:
            changes = await _set_usual_keeping_past(
                session, merchant, is_credit, category_id, "review", before=None)
        except Exception:
            await session.rollback()
            raise
        await session.commit()
    return changes


def repeated_one_offs(payments: list[Transaction]) -> bool:
    """Three or more different categories set by hand: suggest "ask me every time"."""
    cats = {t.category_id for t in payments if t.label_source == "manual"}
    return len(cats) >= 3
