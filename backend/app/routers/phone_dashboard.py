"""The web Dashboard for the iPhone app.

Every route needs a device token (see app/services/device_auth.py) and calls
the same code as the web routes it mirrors, so both apps show the same figures:

GET   /api/app/dashboard              each month by category, in and out, top
                                      merchants, and the months both cards cover
GET   /api/app/dashboard/monthly      /api/analytics/monthly-spend-by-category
GET   /api/app/dashboard/drilldown    /api/analytics/category-drilldown
GET   /api/app/dashboard/flow         /api/analytics/spending-flow
GET   /api/app/dashboard/payments     a category's payments, biggest first
PATCH /api/app/dashboard/payments     /api/transactions/bulk (just these payments)
POST  /api/app/dashboard/recategorise /api/transactions/recategorise
GET   /api/app/merchant-notes         /api/merchant-notes
POST  /api/app/merchant-notes         /api/merchant-notes/bulk
"""

from __future__ import annotations

import calendar
from datetime import date, timedelta

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.models.statement import Statement
from app.routers import merchant_notes as web_notes
from app.routers import transactions as web_transactions
from app.schemas.analytics import (
    CategoryDrilldownItem,
    IncomeVsExpenses,
    MerchantBreakdownItem,
    MonthlySpendByCategory,
    SpendingFlow,
)
from app.schemas.transaction import BulkUpdateItem, TransactionOut
from app.services.analytics import (
    category_drilldown,
    income_vs_expenses,
    merchant_breakdown,
    monthly_spend_by_category,
    spending_flow,
)
from app.services.device_auth import require_device

router = APIRouter(
    prefix="/api/app", tags=["phone"], dependencies=[Depends(require_device)]
)



class DateRange(BaseModel):
    start: date
    end: date


class DashboardOut(BaseModel):
    monthly: list[MonthlySpendByCategory]
    in_out: list[IncomeVsExpenses]
    merchants: list[MerchantBreakdownItem]
    # Whole months both Amex and Chase statements cover; None without both.
    statements_range: DateRange | None


def _covered(statements: list[Statement], source: str) -> tuple[date, date] | None:
    mine = [s for s in statements if s.source == source]
    starts = [s.period_start for s in mine if s.period_start]
    ends = [s.period_end for s in mine if s.period_end]
    return (min(starts), max(ends)) if starts and ends else None


def statements_range(statements: list[Statement]) -> DateRange | None:
    """The web Dashboard's computeDefaultDateRange: where the Amex and Chase
    statements overlap, cut to whole calendar months."""
    amex, chase = _covered(statements, "amex"), _covered(statements, "chase")
    if not amex or not chase:
        return None
    start, end = max(amex[0], chase[0]), min(amex[1], chase[1])
    if start >= end:
        return None
    first = start if start.day == 1 else (start.replace(day=28) + timedelta(days=4)).replace(day=1)
    month_end = end.replace(day=calendar.monthrange(end.year, end.month)[1])
    last = month_end if end == month_end else end.replace(day=1) - timedelta(days=1)
    return DateRange(start=first, end=last) if first <= last else None


@router.get("/dashboard", response_model=DashboardOut)
async def dashboard(
    start_date: str | None = Query(None, description="YYYY-MM-DD"),
    end_date: str | None = Query(None, description="YYYY-MM-DD"),
    session: AsyncSession = Depends(get_session),
) -> DashboardOut:
    statements = (await session.execute(select(Statement))).scalars().all()
    return DashboardOut(
        monthly=await monthly_spend_by_category(session, start_date, end_date, False),
        in_out=await income_vs_expenses(session, start_date, end_date),
        merchants=await merchant_breakdown(session, start_date, end_date, 8),
        statements_range=statements_range(list(statements)),
    )


@router.get("/dashboard/monthly", response_model=list[MonthlySpendByCategory])
async def monthly(
    start_date: str | None = Query(None, description="YYYY-MM-DD"),
    end_date: str | None = Query(None, description="YYYY-MM-DD"),
    include_money_from_friends: bool = Query(False),
    session: AsyncSession = Depends(get_session),
) -> list[MonthlySpendByCategory]:
    return await monthly_spend_by_category(
        session, start_date, end_date, include_money_from_friends
    )


@router.get("/dashboard/drilldown", response_model=list[CategoryDrilldownItem])
async def drilldown(
    category: str = Query(...),
    start_date: str | None = Query(None, description="YYYY-MM-DD"),
    end_date: str | None = Query(None, description="YYYY-MM-DD"),
    session: AsyncSession = Depends(get_session),
) -> list[CategoryDrilldownItem]:
    return await category_drilldown(session, category, start_date, end_date)


@router.get("/dashboard/flow", response_model=SpendingFlow)
async def flow(
    start_date: str | None = Query(None, description="YYYY-MM-DD"),
    end_date: str | None = Query(None, description="YYYY-MM-DD"),
    session: AsyncSession = Depends(get_session),
) -> SpendingFlow:
    return await spending_flow(session, start_date, end_date)


@router.get("/dashboard/payments", response_model=list[TransactionOut])
async def payments(
    category: str = Query(...),
    start_date: str | None = Query(None, description="YYYY-MM-DD"),
    end_date: str | None = Query(None, description="YYYY-MM-DD"),
    session: AsyncSession = Depends(get_session),
) -> list[TransactionOut]:
    """A cell of Categories by month: up to 50 payments, biggest first."""
    page = await web_transactions.list_transactions(
        page=1, page_size=50, category=category, source=None,
        start_date=start_date, end_date=end_date, search=None,
        sort_by="amount", sort_order="desc", session=session,
    )
    return page["items"]


@router.patch("/dashboard/payments", response_model=list[TransactionOut])
async def set_categories(
    items: list[BulkUpdateItem],
    session: AsyncSession = Depends(get_session),
) -> list[TransactionOut]:
    return await web_transactions.bulk_update_transactions(items, session)


@router.post("/dashboard/recategorise", response_model=dict)
async def recategorise(session: AsyncSession = Depends(get_session)) -> dict:
    return await web_transactions.recategorise_transactions(session)


@router.get("/merchant-notes", response_model=dict[str, str])
async def notes(session: AsyncSession = Depends(get_session)) -> dict[str, str]:
    return await web_notes.get_merchant_notes(session)


@router.post("/merchant-notes", response_model=list[web_notes.MerchantNoteItem])
async def save_notes(
    items: list[web_notes.MerchantNoteItem],
    session: AsyncSession = Depends(get_session),
) -> list[web_notes.MerchantNoteItem]:
    return await web_notes.bulk_upsert_merchant_notes(items, session)
