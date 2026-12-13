"""Reports count a payment once when an Amex statement and live sync both have it.

Live sync is the record for a bank from its first day of data; statement lines
from that day on were imported before the card was linked and repeat it.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bank_account import BankAccount
from app.models.budget import Budget
from app.models.statement import Statement
from app.models.transaction import Transaction
from app.routers.budgets import compare_budget
from app.services.analytics import (
    income_vs_expenses,
    merchant_breakdown,
    monthly_spend_by_category,
    spending_flow,
    summary_kpis,
)
from tests.labels import confirm_old_names


async def _amex_statement_and_live_sync(session: AsyncSession) -> None:
    """Statement: £10 on 10 Sep, £20 on 12 Sep. Live sync from 12 Sep: the same £20, then £5."""
    pdf = Statement(source="amex", filename="a.pdf", file_hash="a")
    live = Statement(source="lunchflow", filename="Live sync", file_hash="l")
    session.add_all([pdf, live])
    await session.flush()
    card = BankAccount(
        provider="lunchflow", provider_account_id="7", name="Gold",
        institution="American Express", statement_id=live.id,
    )
    session.add(card)
    await session.flush()

    def spend(stmt, day, desc, amount, account_id=None, txn_id=None):
        return Transaction(
            statement_id=stmt.id, account_id=account_id, provider_txn_id=txn_id,
            date=date(2026, 9, day), description=desc, merchant=desc,
            amount=Decimal(amount), category="Groceries", is_credit=False,
        )

    session.add_all([
        spend(pdf, 10, "CORNER SHOP", "10.00"),
        spend(pdf, 12, "CORNER SHOP", "20.00"),
        spend(live, 12, "CORNER SHOP", "20.00", card.id, "x1"),
        spend(live, 14, "CORNER SHOP", "5.00", card.id, "x2"),
    ])
    await session.commit()
    await confirm_old_names(session)


@pytest.mark.asyncio
async def test_dashboard_counts_overlapping_amex_payments_once(db_session: AsyncSession) -> None:
    # Arrange
    await _amex_statement_and_live_sync(db_session)

    # Act
    by_cat = await monthly_spend_by_category(db_session)
    months = await income_vs_expenses(db_session)
    flow = await spending_flow(db_session)
    merchants = await merchant_breakdown(db_session)
    kpis = await summary_kpis(db_session)

    # Assert: £10 + £5 + £20, not the statement's £20 again
    assert [(r.month, r.total) for r in by_cat] == [("2026-09", Decimal("35.00"))]
    assert months[0].expenses == Decimal("35.00")
    assert flow.categories[0].total == Decimal("35.00")
    assert (merchants[0].total, merchants[0].count) == (Decimal("35.00"), 3)
    assert kpis.avg_monthly_spend == Decimal("35.00")
    assert kpis.total_transactions == 3


@pytest.mark.asyncio
async def test_budget_comparison_counts_overlapping_amex_payments_once(
    db_session: AsyncSession,
) -> None:
    # Arrange
    await _amex_statement_and_live_sync(db_session)
    budget = Budget(name="Sep")
    db_session.add(budget)
    await db_session.commit()

    # Act
    result = await compare_budget(budget.id, "2026-09", session=db_session)

    # Assert
    assert result.total_actual_spend == Decimal("35.00")


@pytest.mark.asyncio
async def test_transaction_list_leaves_out_statement_lines_live_sync_replaced(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    # Arrange
    await _amex_statement_and_live_sync(db_session)

    # Act
    response = await client.get("/api/transactions")

    # Assert
    body = response.json()
    assert body["total"] == 3
    assert sorted(t["amount"] for t in body["items"]) == ["10.00", "20.00", "5.00"]
