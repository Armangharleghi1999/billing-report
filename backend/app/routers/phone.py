"""API for the iPhone app and the Apple Pay Shortcut.

Every route needs a device token (see app/services/device_auth.py).
"""

from __future__ import annotations

import re
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_session
from app.models.bank_account import BankAccount
from app.models.income_rule import IncomeRule
from app.models.pot import Pot
from app.models.tap_event import TapEvent
from app.models.transaction import Transaction
from app.schemas.phone import (
    AccountOut,
    ItemOut,
    PotBudgetIn,
    PotOut,
    PotsOut,
    RefreshOut,
    SetPotIn,
    TapIn,
    TapOut,
)
from app.services.categoriser import DEFAULT_CATEGORY
from app.services.clock import local_today
from app.services.device_auth import require_device
from app.services.pots import (
    INTERNAL_CATEGORIES,
    classify,
    compute_month,
    load_pot_map,
    month_bounds,
)
from app.services.sync import seconds_since_last_sync, sync_all
from app.services.taps import record_tap

router = APIRouter(
    prefix="/api/app", tags=["phone"], dependencies=[Depends(require_device)]
)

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
        elif used > fraction + 0.1:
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
                remaining=line.remaining,
                used_fraction=round(used, 4),
                status=status,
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
    since = seconds_since_last_sync()
    if since is not None and since < settings.REFRESH_DEBOUNCE_SECONDS:
        return RefreshOut(
            synced=False,
            message="Synced a moment ago",
            pots=await build_pots(session, None),
        )
    results = await sync_all(session, trigger="app")
    errors = [r for r in results if r.error]
    if not results:
        message = "No bank connection configured"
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
    start, end = month_bounds(year, mon)
    txns = (
        (
            await session.execute(
                select(Transaction)
                .where(
                    Transaction.account_id.is_not(None),
                    Transaction.date >= start,
                    Transaction.date <= end,
                )
                .order_by(Transaction.date.desc(), Transaction.id.desc())
            )
        )
        .scalars()
        .all()
    )
    taps = (
        (
            await session.execute(
                select(TapEvent)
                .where(
                    TapEvent.status == "live",
                    TapEvent.date >= start,
                    TapEvent.date <= end,
                )
                .order_by(TapEvent.occurred_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return list(txns), list(taps)


def _txn_item(t: Transaction) -> ItemOut:
    return ItemOut(
        kind="transaction",
        id=t.id,
        date=t.date,
        description=t.description,
        merchant=t.merchant,
        amount=t.amount,
        is_credit=t.is_credit,
        status=t.status or "booked",
        category=t.category,
        pot_id=t.pot_id,
        pot_source=t.pot_source,
    )


def _tap_item(t: TapEvent) -> ItemOut:
    return ItemOut(
        kind="tap",
        id=t.id,
        date=t.date,
        description=t.merchant,
        merchant=t.merchant,
        amount=t.amount,
        is_credit=False,
        status="tap",
        category=t.category,
        pot_id=t.pot_id,
        pot_source="manual" if t.pot_id else None,
        card_name=t.card_name,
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
    items: list[ItemOut] = []
    for t in txns:
        kind = classify(t)
        if (
            kind == "spend"
            and pot_map.pot_for_spend(t.category, t.pot_id) == pot_id
            or kind == "income"
            and pot_map.pot_for_income(t.category, t.pot_id) == pot_id
        ):
            items.append(_txn_item(t))
    for tap in taps:
        if tap.category in INTERNAL_CATEGORIES:
            continue
        if pot_map.pot_for_spend(tap.category, tap.pot_id) == pot_id:
            items.append(_tap_item(tap))
    items.sort(key=lambda i: (i.date, i.id), reverse=True)
    return items


@router.get("/to-sort", response_model=list[ItemOut])
async def to_sort(
    month: str | None = None, session: AsyncSession = Depends(get_session)
) -> list[ItemOut]:
    """Incoming money with no pot yet, and spending no rule recognised."""
    year, mon = _parse_month(month)
    pot_map = await load_pot_map(session)
    txns, taps = await _items_for_month(session, year, mon)
    items: list[ItemOut] = []
    for t in txns:
        kind = classify(t)
        if (
            kind == "income"
            and pot_map.pot_for_income(t.category, t.pot_id) is None
            or kind == "spend"
            and t.pot_id is None
            and t.category in (None, DEFAULT_CATEGORY)
        ):
            items.append(_txn_item(t))
    for tap in taps:
        if tap.pot_id is None and tap.category in (None, DEFAULT_CATEGORY):
            items.append(_tap_item(tap))
    items.sort(key=lambda i: (i.date, i.id), reverse=True)
    return items


async def _check_pot(session: AsyncSession, pot_id: int | None) -> Pot | None:
    if pot_id is None:
        return None
    pot = await session.get(Pot, pot_id)
    if pot is None:
        raise HTTPException(404, "Pot not found")
    return pot


def _payer_pattern(description: str) -> str:
    """'From J SMITH - RENT AND BILLS' -> regex matching 'From J SMITH'."""
    head = description.split(" - ")[0].strip() or description.strip()
    return re.escape(head)


@router.put("/transactions/{txn_id}/pot", response_model=ItemOut)
async def set_transaction_pot(
    txn_id: int, body: SetPotIn, session: AsyncSession = Depends(get_session)
) -> ItemOut:
    txn = await session.get(Transaction, txn_id)
    if txn is None or txn.account_id is None:
        raise HTTPException(404, "Transaction not found")
    await _check_pot(session, body.pot_id)
    txn.pot_id = body.pot_id
    txn.pot_source = "manual" if body.pot_id is not None else None
    if body.save_rule and body.pot_id is not None and classify(txn) == "income":
        session.add(
            IncomeRule(
                pattern=_payer_pattern(txn.description),
                amount=txn.amount if body.match_amount else None,
                pot_id=body.pot_id,
                priority=10 if body.match_amount else 0,
            )
        )
    await session.commit()
    return _txn_item(txn)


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
    pot_map = await load_pot_map(session)
    pot_id = pot_map.pot_for_spend(tap.category, tap.pot_id)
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
        category=tap.category,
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
    return _tap_item(tap)


@router.delete("/taps/{tap_id}", status_code=204)
async def delete_tap(tap_id: int, session: AsyncSession = Depends(get_session)) -> None:
    """For a tap that never went through (Shortcuts also fires on declines)."""
    tap = await session.get(TapEvent, tap_id)
    if tap is None:
        raise HTTPException(404, "Tap not found")
    tap.status = "deleted"
    await session.commit()


@router.put("/pots/{pot_id}", response_model=PotsOut)
async def set_pot_budget(
    pot_id: int, body: PotBudgetIn, session: AsyncSession = Depends(get_session)
) -> PotsOut:
    pot = await _check_pot(session, pot_id)
    assert pot is not None
    pot.monthly_budget = body.monthly_budget
    await session.commit()
    return await build_pots(session, None)


@router.get("/accounts", response_model=list[AccountOut])
async def list_accounts(
    session: AsyncSession = Depends(get_session),
) -> list[AccountOut]:
    return (await build_pots(session, None)).accounts
