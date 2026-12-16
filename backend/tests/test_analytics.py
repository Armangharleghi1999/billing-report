import pytest
import pytest_asyncio
from datetime import date
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.statement import Statement
from app.models.transaction import Transaction
from app.services.analytics import monthly_spend_by_category, summary_kpis
from tests.labels import confirm_old_names


@pytest.mark.asyncio
async def test_monthly_spend_empty(db_session: AsyncSession) -> None:
    result = await monthly_spend_by_category(db_session)
    assert result == []


@pytest.mark.asyncio
async def test_summary_kpis_empty(db_session: AsyncSession) -> None:
    result = await summary_kpis(db_session)
    assert result.total_transactions == 0
    assert result.avg_monthly_spend == Decimal("0")


@pytest.mark.asyncio
async def test_monthly_spend_with_data(db_session: AsyncSession) -> None:
    stmt = Statement(source="amex", filename="test.pdf", file_hash="abc123")
    db_session.add(stmt)
    await db_session.flush()

    txn1 = Transaction(
        statement_id=stmt.id,
        date=date(2025, 1, 15),
        description="TESCO",
        amount=Decimal("50.00"),
        category="Groceries",
        is_credit=False,
    )
    txn2 = Transaction(
        statement_id=stmt.id,
        date=date(2025, 1, 20),
        description="NETFLIX",
        amount=Decimal("12.99"),
        category="Subscriptions",
        is_credit=False,
    )
    db_session.add_all([txn1, txn2])
    await db_session.commit()
    await confirm_old_names(db_session)

    result = await monthly_spend_by_category(db_session)
    assert len(result) == 2
    categories = {r.category for r in result}
    assert "Groceries" in categories
    assert "Subscriptions" in categories


# --- Card repayments and live-synced Chase ---------------------------------

from app.models.bank_account import BankAccount  # noqa: E402
from app.routers.budgets import compare_budget  # noqa: E402
from app.services.analytics import income_vs_expenses, spending_flow  # noqa: E402


async def _month_with_card_repayment(session: AsyncSession) -> None:
    """Jan: £100 spent on Amex, repaid from Chase; salary £3,000 (PDF).
    Feb: salary £3,000 arrives through Lunch Flow, not a PDF."""
    amex = Statement(source="amex", filename="a.pdf", file_hash="a")
    chase = Statement(source="chase", filename="c.pdf", file_hash="c")
    live = Statement(source="lunchflow", filename="Live sync", file_hash="l")
    session.add_all([amex, chase, live])
    await session.flush()
    account = BankAccount(
        provider="lunchflow", provider_account_id="1", name="Current",
        institution="Chase Bank", statement_id=live.id,
    )
    session.add(account)
    await session.flush()

    def txn(stmt, day, desc, amount, category, credit=False, account_id=None):
        return Transaction(
            statement_id=stmt.id, account_id=account_id, date=day, description=desc,
            amount=Decimal(amount), category=category, is_credit=credit,
        )

    session.add_all([
        txn(amex, date(2026, 1, 10), "TESCO", "100.00", "Groceries"),
        txn(amex, date(2026, 1, 28), "PAYMENT RECEIVED - THANK YOU", "100.00", "Payment", True),
        txn(chase, date(2026, 1, 27), "To AMERICAN EXP 1001", "100.00", "Transfers"),
        txn(chase, date(2026, 1, 26), "From 9999 ACMEPAY", "3000.00", "Income", True),
        txn(live, date(2026, 2, 26), "Credit", "3000.00", "Income", True, account.id),
    ])
    await session.commit()
    await confirm_old_names(session)


@pytest.mark.asyncio
async def test_card_repayment_is_not_counted_as_spending(db_session: AsyncSession) -> None:
    # Arrange
    await _month_with_card_repayment(db_session)

    # Act
    months = {m.month: m for m in await income_vs_expenses(db_session)}
    by_cat = await monthly_spend_by_category(db_session)
    flow = await spending_flow(db_session)

    # Assert: the £100 purchase counts once, not again as the repayment
    assert months["2026-01"].expenses == Decimal("100.00")
    assert {r.category for r in by_cat} == {"Groceries"}
    assert [c.name for c in flow.categories] == ["Groceries"]


@pytest.mark.asyncio
async def test_income_vs_expenses_keeps_to_the_date_range(db_session: AsyncSession) -> None:
    # Arrange: January and February both have salary; January also has spending
    await _month_with_card_repayment(db_session)

    # Act
    months = await income_vs_expenses(db_session, "2026-02-01", "2026-02-28")

    # Assert
    assert [m.month for m in months] == ["2026-02"]


@pytest.mark.asyncio
async def test_salary_from_live_chase_sync_is_income(db_session: AsyncSession) -> None:
    # Arrange
    await _month_with_card_repayment(db_session)

    # Act
    months = {m.month: m for m in await income_vs_expenses(db_session)}
    kpis = await summary_kpis(db_session)

    # Assert: February's salary came from Lunch Flow and still counts
    assert months["2026-02"].income == Decimal("3000.00")
    assert kpis.total_income == Decimal("6000.00")
    # £6,000 in, £100 spent
    assert kpis.savings_rate == Decimal("98.33")


@pytest.mark.asyncio
async def test_budget_comparison_ignores_card_repayments(db_session: AsyncSession) -> None:
    # Arrange
    from app.models.budget import Budget

    await _month_with_card_repayment(db_session)
    budget = Budget(name="B", currency="GBP")
    db_session.add(budget)
    await db_session.commit()

    # Act
    result = await compare_budget(budget.id, "2026-01", session=db_session)

    # Assert: Amex's "payment received" is not income, the repayment not spend
    assert result.total_actual_spend == Decimal("100.00")
    assert result.total_actual_income == Decimal("3000.00")


# --- Net spend: refunds and money from people come off spending -------------

from app.services.analytics import category_drilldown, merchant_breakdown  # noqa: E402


async def _month_with_refund_and_friend(session: AsyncSession) -> None:
    """Jan: £100 at Tesco, £30 of it refunded; a friend pays back £20; salary £3,000."""
    amex = Statement(source="amex", filename="a.pdf", file_hash="a")
    chase = Statement(source="chase", filename="c.pdf", file_hash="c")
    session.add_all([amex, chase])
    await session.flush()

    def txn(stmt, day, desc, amount, category, credit=False, merchant=None):
        return Transaction(
            statement_id=stmt.id, date=day, description=desc, merchant=merchant,
            amount=Decimal(amount), category=category, is_credit=credit,
        )

    session.add_all([
        txn(amex, date(2026, 1, 10), "TESCO", "100.00", "Groceries", merchant="Tesco"),
        txn(amex, date(2026, 1, 14), "TESCO", "30.00", "Groceries", True, merchant="Tesco"),
        txn(chase, date(2026, 1, 20), "From A FRIEND", "20.00", "Money From Friends", True),
        txn(chase, date(2026, 1, 26), "From 9999 ACMEPAY", "3000.00", "Income", True),
    ])
    await session.commit()
    await confirm_old_names(session)


@pytest.mark.asyncio
async def test_spending_is_net_of_refunds_and_money_from_people(db_session: AsyncSession) -> None:
    # Arrange
    await _month_with_refund_and_friend(db_session)

    # Act
    month = (await income_vs_expenses(db_session))[0]
    by_cat = {r.category: r.total for r in await monthly_spend_by_category(db_session)}

    # Assert: £100 spent, £30 back, £20 from a friend: £50 really spent
    assert month.expenses == Decimal("50.00")
    assert month.income == Decimal("3000.00")
    assert month.savings == Decimal("2950.00")
    assert by_cat == {"Groceries": Decimal("70.00"), "Money from people": Decimal("-20.00")}


@pytest.mark.asyncio
async def test_three_month_table_keeps_money_from_friends_as_its_own_row(db_session: AsyncSession) -> None:
    # Arrange
    await _month_with_refund_and_friend(db_session)

    # Act
    rows = await monthly_spend_by_category(db_session, include_money_from_friends=True)

    # Assert: the refund still comes off Groceries; friends money is shown as money in
    assert {r.category: r.total for r in rows} == {
        "Groceries": Decimal("70.00"),
        "Money From Friends": Decimal("20.00"),
    }


@pytest.mark.asyncio
async def test_merchants_drilldown_and_flow_take_off_refunds(db_session: AsyncSession) -> None:
    # Arrange
    await _month_with_refund_and_friend(db_session)

    # Act
    merchants = await merchant_breakdown(db_session)
    drill = await category_drilldown(db_session, "Groceries")
    friends = await category_drilldown(db_session, "Money From Friends")
    flow = await spending_flow(db_session)
    kpis = await summary_kpis(db_session)

    # Assert
    assert [(m.merchant, m.total) for m in merchants] == [("Tesco", Decimal("70.00"))]
    assert [(d.description, d.total) for d in drill] == [("TESCO", Decimal("70.00"))]
    assert [d.total for d in friends] == [Decimal("20.00")]
    assert [(c.name, c.total) for c in flow.categories] == [("Groceries", Decimal("70.00"))]
    assert flow.unspent == Decimal("2950.00")
    assert kpis.avg_monthly_spend == Decimal("50.00")
