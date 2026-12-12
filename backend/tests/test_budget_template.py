"""Auto-generated budget from recurring spending (Budgeting > Create > Auto)."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from tests.labels import confirm_old_names

from app.models.statement import Statement
from app.models.transaction import Transaction
from app.services import budget_template

TODAY = date(2026, 12, 8)  # December is still running


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(budget_template, "local_today", lambda: TODAY, raising=False)


async def _add(session: AsyncSession, rows: list[tuple]) -> None:
    """rows: (date, merchant, amount, category)"""
    stmt = Statement(source="amex", filename="a.pdf", file_hash="a")
    session.add(stmt)
    await session.flush()
    for day, merchant, amount, category in rows:
        session.add(
            Transaction(
                statement_id=stmt.id, date=day, description=merchant, merchant=merchant,
                amount=Decimal(amount), category=category, is_credit=False,
            )
        )
    await session.commit()
    await confirm_old_names(session)


def _lines(template) -> dict[str, Decimal]:
    return {
        li.merchant: li.median_amount for c in template.categories for li in c.line_items
    }


@pytest.mark.asyncio
async def test_recurring_merchant_gets_its_median(db_session: AsyncSession) -> None:
    # Arrange: Netflix every month, a one-off elsewhere
    await _add(db_session, [
        (date(2026, 9, 3), "NETFLIX", "10.99", "Subscriptions"),
        (date(2026, 10, 3), "NETFLIX", "12.99", "Subscriptions"),
        (date(2026, 11, 3), "NETFLIX", "12.99", "Subscriptions"),
        (date(2026, 10, 9), "IKEA", "80.00", "Shopping"),
    ])

    # Act
    template = await budget_template.generate_budget_template(db_session)

    # Assert
    assert template.months_analyzed == 3
    assert _lines(template) == {"NETFLIX": Decimal("12.99")}


@pytest.mark.asyncio
async def test_card_repayment_is_not_a_budget_line(db_session: AsyncSession) -> None:
    # Arrange: the monthly Amex repayment recurs, but it is not spending
    await _add(db_session, [
        (date(2026, m, 27), "TO AMERICAN EXP 1001", "2000.00", "Transfers") for m in (9, 10, 11)
    ] + [(date(2026, m, 3), "NETFLIX", "12.99", "Subscriptions") for m in (9, 10, 11)])

    # Act
    template = await budget_template.generate_budget_template(db_session)

    # Assert
    assert "TO AMERICAN EXP 1001" not in _lines(template)


@pytest.mark.asyncio
async def test_unfinished_month_is_left_out(db_session: AsyncSession) -> None:
    # Arrange: Netflix Sep-Nov; gym only Oct, Nov and (so far) December
    await _add(db_session, [
        (date(2026, m, 3), "NETFLIX", "12.99", "Subscriptions") for m in (9, 10, 11)
    ] + [(date(2026, m, 1), "PURE GYM", "30.00", "Health & Wellness") for m in (10, 11, 12)])

    # Act
    template = await budget_template.generate_budget_template(db_session)

    # Assert: Sep-Nov are analysed; December's partial data doesn't count
    assert template.months_analyzed == 3
    assert _lines(template) == {"NETFLIX": Decimal("12.99")}
