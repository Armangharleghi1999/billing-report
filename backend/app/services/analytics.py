from decimal import Decimal

from sqlalchemy import case, extract, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bank_account import BankAccount
from app.models.statement import Statement
from app.models.transaction import Transaction
from app.services.sources import not_replaced_by_live_sync
from app.schemas.analytics import (
    CategoryDrilldownItem,
    IncomeVsExpenses,
    MerchantBreakdownItem,
    MonthlySpendByCategory,
    SpendingFlow,
    SpendingFlowCategory,
    SpendingFlowMerchant,
    SummaryKPIs,
)

from app.labelling.sql import (
    CATEGORY_NAME,
    IS_FROM_PEOPLE,
    IS_INTERNAL,
    IS_SPENDING,
    with_category,
)

# Payments are grouped by their rules v2 label (app/labelling/sql.py).
# Money moving between your own accounts (card repayments, savings,
# investments) is never spending: the card purchases are already counted.
# Spending that isn't confirmed yet is shown as its own "To review" category.

# Money in to the Chase account that counts as income: not your own money
# coming back, and not money from people (counted separately).
_CHASE_INCOME = ~IS_INTERNAL & ~IS_FROM_PEOPLE

# Money in to the Chase current account: from uploaded Chase statements, and
# from live bank sync (Lunch Flow) of a Chase account, which takes over from
# the statements on the day it starts.
_FROM_CHASE = or_(
    Statement.source == "chase",
    Transaction.account_id.in_(
        select(BankAccount.id).where(BankAccount.institution.ilike("%chase%"))
    ),
)


async def monthly_spend_by_category(
    session: AsyncSession,
    start_date: str | None = None,
    end_date: str | None = None,
    include_money_from_friends: bool = False,
) -> list[MonthlySpendByCategory]:
    """Group transactions by (year-month, category), excluding income/savings/credits.

    With include_money_from_friends, money received from friends is added as
    its own "Money From Friends" category (the 3-month breakdown table).
    """
    year_col = extract("year", Transaction.date)
    month_col = extract("month", Transaction.date)
    month_label = func.printf("%04d-%02d", year_col, month_col)

    category_filter = or_(IS_SPENDING, IS_FROM_PEOPLE) if include_money_from_friends else IS_SPENDING
    # The breakdown table names money from people as it always has.
    name = case((IS_FROM_PEOPLE, "Money From Friends"), else_=CATEGORY_NAME)

    query = with_category(
        select(
            month_label.label("month"),
            name.label("category"),
            func.sum(Transaction.amount).label("total"),
        )
    ).where(category_filter, await not_replaced_by_live_sync(session)).group_by(month_label, name).order_by(month_label)

    if start_date:
        query = query.where(Transaction.date >= start_date)
    if end_date:
        query = query.where(Transaction.date <= end_date)

    result = await session.execute(query)
    return [
        MonthlySpendByCategory(
            month=row.month, category=row.category, total=Decimal(str(row.total))
        )
        for row in result.all()
    ]


def _in_range(query, start_date: str | None, end_date: str | None):
    if start_date:
        query = query.where(Transaction.date >= start_date)
    if end_date:
        query = query.where(Transaction.date <= end_date)
    return query


async def income_vs_expenses(
    session: AsyncSession,
    start_date: str | None = None,
    end_date: str | None = None,
) -> list[IncomeVsExpenses]:
    """Calculate income vs expenses per month, optionally between two dates."""
    counted = await not_replaced_by_live_sync(session)
    year_col = extract("year", Transaction.date)
    month_col = extract("month", Transaction.date)
    month_label = func.printf("%04d-%02d", year_col, month_col)

    # Expenses: debit transactions excluding savings/investments transfers
    expenses_q = with_category(
        select(
            month_label.label("month"),
            func.sum(Transaction.amount).label("expenses"),
        )
    ).where(IS_SPENDING, counted).group_by(month_label)
    expenses_result = await session.execute(_in_range(expenses_q, start_date, end_date))
    expenses_map = {
        row.month: Decimal(str(row.expenses)) for row in expenses_result.all()
    }

    # Income: Chase account credits, excluding savings/investments/friends
    chase_income_q = (
        with_category(
            select(
                month_label.label("month"),
                func.sum(Transaction.amount).label("income"),
            ).join(Statement, Transaction.statement_id == Statement.id)
        )
        .where(Transaction.is_credit == True)  # noqa: E712
        .where(_FROM_CHASE)
        .where(_CHASE_INCOME, counted)
        .group_by(month_label)
    )
    chase_income_result = await session.execute(_in_range(chase_income_q, start_date, end_date))
    income_map = {
        row.month: Decimal(str(row.income)) for row in chase_income_result.all()
    }

    # Money From Friends credits — always tracked separately per month
    friends_q = with_category(
        select(
            month_label.label("month"),
            func.sum(Transaction.amount).label("amount"),
        )
    ).where(IS_FROM_PEOPLE, counted).group_by(month_label)
    friends_result = await session.execute(_in_range(friends_q, start_date, end_date))
    friends_map = {row.month: Decimal(str(row.amount)) for row in friends_result.all()}

    all_months = sorted(
        set(expenses_map.keys()) | set(income_map.keys()) | set(friends_map.keys())
    )
    results = []
    for m in all_months:
        inc = income_map.get(m, Decimal("0"))
        exp = expenses_map.get(m, Decimal("0"))
        friends = friends_map.get(m, Decimal("0"))
        results.append(
            IncomeVsExpenses(
                month=m,
                income=inc,
                expenses=exp,
                money_from_friends=friends,
                savings=inc + friends - exp,
            )
        )
    return results


async def merchant_breakdown(
    session: AsyncSession,
    start_date: str | None = None,
    end_date: str | None = None,
    limit: int = 20,
) -> list[MerchantBreakdownItem]:
    """Top N merchants by total spend."""
    query = (
        with_category(
            select(
                Transaction.merchant.label("merchant"),
                func.sum(Transaction.amount).label("total"),
                func.count(Transaction.id).label("count"),
            )
        )
        .where(IS_SPENDING, await not_replaced_by_live_sync(session))
        .where(Transaction.merchant.is_not(None))
        .group_by(Transaction.merchant)
        .order_by(func.sum(Transaction.amount).desc())
        .limit(limit)
    )

    if start_date:
        query = query.where(Transaction.date >= start_date)
    if end_date:
        query = query.where(Transaction.date <= end_date)

    result = await session.execute(query)
    return [
        MerchantBreakdownItem(
            merchant=row.merchant, total=Decimal(str(row.total)), count=row.count
        )
        for row in result.all()
    ]


async def spending_flow(
    session: AsyncSession,
    start_date: str | None = None,
    end_date: str | None = None,
) -> SpendingFlow:
    """Flow of income → categories → top merchants."""
    counted = await not_replaced_by_live_sync(session)
    # --- Income ---
    # Chase account credits, excluding savings/investments/friends
    chase_income_q = (
        with_category(
            select(func.sum(Transaction.amount)).join(
                Statement, Transaction.statement_id == Statement.id
            )
        )
        .where(Transaction.is_credit == True)  # noqa: E712
        .where(_FROM_CHASE)
        .where(_CHASE_INCOME, counted)
    )
    if start_date:
        chase_income_q = chase_income_q.where(Transaction.date >= start_date)
    if end_date:
        chase_income_q = chase_income_q.where(Transaction.date <= end_date)
    total_income = Decimal(str((await session.execute(chase_income_q)).scalar() or 0))

    # Add Money From Friends to total income
    friends_flow_q = with_category(select(func.sum(Transaction.amount))).where(
        IS_FROM_PEOPLE, counted
    )
    if start_date:
        friends_flow_q = friends_flow_q.where(Transaction.date >= start_date)
    if end_date:
        friends_flow_q = friends_flow_q.where(Transaction.date <= end_date)
    total_income += Decimal(str((await session.execute(friends_flow_q)).scalar() or 0))

    # --- Spend by category (excluding savings/investments) ---
    cat_q = (
        with_category(
            select(
                CATEGORY_NAME.label("category"),
                func.sum(Transaction.amount).label("total"),
            )
        )
        .where(IS_SPENDING, counted)
        .group_by(CATEGORY_NAME)
        .order_by(func.sum(Transaction.amount).desc())
    )
    if start_date:
        cat_q = cat_q.where(Transaction.date >= start_date)
    if end_date:
        cat_q = cat_q.where(Transaction.date <= end_date)
    cat_rows = (await session.execute(cat_q)).all()

    categories: list[SpendingFlowCategory] = []
    total_expenses = Decimal("0")
    for row in cat_rows:
        cat_total = Decimal(str(row.total))
        total_expenses += cat_total

        # Top 5 merchants for this category
        merch_q = (
            with_category(
                select(
                    Transaction.merchant.label("merchant"),
                    func.sum(Transaction.amount).label("total"),
                )
            )
            .where(IS_SPENDING, counted)
            .where(CATEGORY_NAME == row.category)
            .where(Transaction.merchant.is_not(None))
            .group_by(Transaction.merchant)
            .order_by(func.sum(Transaction.amount).desc())
            .limit(5)
        )
        if start_date:
            merch_q = merch_q.where(Transaction.date >= start_date)
        if end_date:
            merch_q = merch_q.where(Transaction.date <= end_date)
        merch_rows = (await session.execute(merch_q)).all()
        merchants = [
            SpendingFlowMerchant(name=m.merchant, total=Decimal(str(m.total)))
            for m in merch_rows
        ]
        categories.append(
            SpendingFlowCategory(
                name=row.category, total=cat_total, merchants=merchants
            )
        )

    unspent = total_income - total_expenses
    return SpendingFlow(income=total_income, categories=categories, unspent=unspent)


async def category_drilldown(
    session: AsyncSession,
    category: str,
    start_date: str | None = None,
    end_date: str | None = None,
) -> list[CategoryDrilldownItem]:
    """Per-description per-month totals for a given category (all transaction directions)."""
    year_col = extract("year", Transaction.date)
    month_col = extract("month", Transaction.date)
    month_label = func.printf("%04d-%02d", year_col, month_col)

    name = case((IS_FROM_PEOPLE, "Money From Friends"), else_=CATEGORY_NAME)
    query = (
        with_category(
            select(
                month_label.label("month"),
                Transaction.description.label("description"),
                func.sum(Transaction.amount).label("total"),
            )
        )
        .where(name == category, await not_replaced_by_live_sync(session))
        .where(Transaction.description.is_not(None))
        .group_by(month_label, Transaction.description)
        .order_by(month_label, Transaction.description)
    )

    if start_date:
        query = query.where(Transaction.date >= start_date)
    if end_date:
        query = query.where(Transaction.date <= end_date)

    result = await session.execute(query)
    return [
        CategoryDrilldownItem(
            month=row.month,
            description=row.description,
            total=Decimal(str(row.total)),
        )
        for row in result.all()
    ]


async def summary_kpis(session: AsyncSession) -> SummaryKPIs:
    """Calculate summary KPIs: avg monthly spend, total income, savings rate, top category."""
    counted = await not_replaced_by_live_sync(session)

    # Total transactions
    count_q = select(func.count(Transaction.id)).where(counted)
    total_txn = (await session.execute(count_q)).scalar() or 0

    # Monthly spend totals (excluding savings/investments)
    year_col = extract("year", Transaction.date)
    month_col = extract("month", Transaction.date)
    month_label = func.printf("%04d-%02d", year_col, month_col)

    monthly_totals_q = (
        with_category(select(func.sum(Transaction.amount).label("total")))
        .where(IS_SPENDING, counted)
        .group_by(month_label)
    )
    monthly_result = await session.execute(monthly_totals_q)
    monthly_vals = [Decimal(str(r.total)) for r in monthly_result.all()]
    avg_monthly = (
        sum(monthly_vals) / len(monthly_vals) if monthly_vals else Decimal("0")
    )

    # Total income: Chase account credits, excluding savings/investments/friends
    chase_income_q = (
        with_category(
            select(func.sum(Transaction.amount)).join(
                Statement, Transaction.statement_id == Statement.id
            )
        )
        .where(Transaction.is_credit == True)  # noqa: E712
        .where(_FROM_CHASE)
        .where(_CHASE_INCOME, counted)
    )
    total_income = Decimal(str((await session.execute(chase_income_q)).scalar() or 0))

    # Money From Friends — counted separately, included in savings rate
    friends_q = with_category(select(func.sum(Transaction.amount))).where(IS_FROM_PEOPLE, counted)
    total_friends = Decimal(str((await session.execute(friends_q)).scalar() or 0))

    total_money_in = total_income + total_friends
    total_expenses = sum(monthly_vals)
    savings_rate = (
        ((total_money_in - total_expenses) / total_money_in * 100)
        if total_money_in > 0
        else Decimal("0")
    )

    # Top category by total spend (excluding savings/investments)
    top_cat_q = (
        with_category(
            select(CATEGORY_NAME.label("category"), func.sum(Transaction.amount).label("total"))
        )
        .where(IS_SPENDING, counted)
        .group_by(CATEGORY_NAME)
        .order_by(func.sum(Transaction.amount).desc())
        .limit(1)
    )
    top_cat_result = await session.execute(top_cat_q)
    top_row = top_cat_result.first()
    top_category = top_row.category if top_row else None

    return SummaryKPIs(
        avg_monthly_spend=round(avg_monthly, 2),
        total_income=round(total_income, 2),
        total_money_from_friends=round(total_friends, 2),
        savings_rate=round(savings_rate, 2),
        top_category=top_category,
        total_transactions=total_txn,
    )
