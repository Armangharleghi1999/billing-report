from decimal import Decimal

from sqlalchemy import and_, case, extract, func, or_, select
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

from app.models.category import Category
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

# Spending is net: money back labelled with a spending category (a refund,
# cashback) comes off that category, and money from people comes off
# spending too (it is not counted as income as well). Amounts are stored
# positive, so money in is subtracted.
IS_REFUND = and_(Transaction.is_credit.is_(True), Category.kind == "spend")
NET_SPENDING = or_(IS_SPENDING, IS_REFUND)
NET_OUT = or_(NET_SPENDING, IS_FROM_PEOPLE)
SIGNED = case((Transaction.is_credit.is_(True), -Transaction.amount), else_=Transaction.amount)
NET_TOTAL = func.sum(SIGNED)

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
    """Net spending by (year-month, category): refunds come off their
    category, and money from people is its own negative "Money from people"
    category (charts add it to its pot, or the default pot).

    With include_money_from_friends, money received from friends is shown
    instead as money in, its own positive "Money From Friends" row (the
    3-month breakdown table).
    """
    year_col = extract("year", Transaction.date)
    month_col = extract("month", Transaction.date)
    month_label = func.printf("%04d-%02d", year_col, month_col)

    if include_money_from_friends:
        # The breakdown table names money from people as it always has.
        name = case((IS_FROM_PEOPLE, "Money From Friends"), else_=CATEGORY_NAME)
        total = func.sum(case((IS_FROM_PEOPLE, Transaction.amount), else_=SIGNED))
    else:
        name = CATEGORY_NAME
        total = NET_TOTAL

    query = with_category(
        select(
            month_label.label("month"),
            name.label("category"),
            total.label("total"),
        )
    ).where(NET_OUT, await not_replaced_by_live_sync(session)).group_by(month_label, name).order_by(month_label)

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
    """Income against net spending per month, optionally between two dates.

    Expenses are net of refunds and of money from people, so income is the
    salary side only: money from people is reported but not added to it.
    """
    counted = await not_replaced_by_live_sync(session)
    year_col = extract("year", Transaction.date)
    month_col = extract("month", Transaction.date)
    month_label = func.printf("%04d-%02d", year_col, month_col)

    # Expenses: net spending (refunds and money from people taken off)
    expenses_q = with_category(
        select(
            month_label.label("month"),
            NET_TOTAL.label("expenses"),
        )
    ).where(NET_OUT, counted).group_by(month_label)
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
                savings=inc - exp,
            )
        )
    return results


async def merchant_breakdown(
    session: AsyncSession,
    start_date: str | None = None,
    end_date: str | None = None,
    limit: int = 20,
) -> list[MerchantBreakdownItem]:
    """Top N merchants by net spend (refunds taken off)."""
    query = (
        with_category(
            select(
                Transaction.merchant.label("merchant"),
                NET_TOTAL.label("total"),
                func.count(Transaction.id).label("count"),
            )
        )
        .where(NET_SPENDING, await not_replaced_by_live_sync(session))
        .where(Transaction.merchant.is_not(None))
        .group_by(Transaction.merchant)
        .having(NET_TOTAL > 0)
        .order_by(NET_TOTAL.desc())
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
    """Flow of income → categories → top merchants.

    Categories and merchants are net of refunds. Money from people stays on
    the income side here, since a flow can't draw money coming back: income
    less spending still leaves the same unspent money as the other reports.
    """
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

    # --- Net spend by category (excluding savings/investments) ---
    cat_q = (
        with_category(
            select(
                CATEGORY_NAME.label("category"),
                NET_TOTAL.label("total"),
            )
        )
        .where(NET_SPENDING, counted)
        .group_by(CATEGORY_NAME)
        .having(NET_TOTAL > 0)
        .order_by(NET_TOTAL.desc())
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
                    NET_TOTAL.label("total"),
                )
            )
            .where(NET_SPENDING, counted)
            .where(CATEGORY_NAME == row.category)
            .where(Transaction.merchant.is_not(None))
            .group_by(Transaction.merchant)
            .having(NET_TOTAL > 0)
            .order_by(NET_TOTAL.desc())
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
    """Per-description per-month net totals for a given category.

    Money in comes off (a refund), except in "Money From Friends", the
    breakdown table's row of money in, where it is the amount itself.
    """
    year_col = extract("year", Transaction.date)
    month_col = extract("month", Transaction.date)
    month_label = func.printf("%04d-%02d", year_col, month_col)

    name = case((IS_FROM_PEOPLE, "Money From Friends"), else_=CATEGORY_NAME)
    total = func.sum(Transaction.amount) if category == "Money From Friends" else NET_TOTAL
    query = (
        with_category(
            select(
                month_label.label("month"),
                Transaction.description.label("description"),
                total.label("total"),
            )
        )
        .where(or_(name == category, CATEGORY_NAME == category))
        .where(await not_replaced_by_live_sync(session))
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
        with_category(select(NET_TOTAL.label("total")))
        .where(NET_OUT, counted)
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

    # Money From Friends: reported; it already comes off net spending
    friends_q = with_category(select(func.sum(Transaction.amount))).where(IS_FROM_PEOPLE, counted)
    total_friends = Decimal(str((await session.execute(friends_q)).scalar() or 0))

    total_money_in = total_income
    total_expenses = sum(monthly_vals)
    savings_rate = (
        ((total_money_in - total_expenses) / total_money_in * 100)
        if total_money_in > 0
        else Decimal("0")
    )

    # Top category by total spend (excluding savings/investments)
    top_cat_q = (
        with_category(
            select(CATEGORY_NAME.label("category"), NET_TOTAL.label("total"))
        )
        .where(NET_SPENDING, counted)
        .group_by(CATEGORY_NAME)
        .order_by(NET_TOTAL.desc())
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
