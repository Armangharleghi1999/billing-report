"""Works out how much is left in each pot for a calendar month.

remaining = monthly budget
            - spending (bank transactions, booked and pending)
            - Apple Pay taps not yet replaced by a bank transaction
            + incoming money allocated to the pot

Transfers between your own accounts (card repayments, savings) never count,
and salary is income for the month rather than money for one pot.
"""

from __future__ import annotations

import calendar
import re
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.income_rule import IncomeRule
from app.models.pot import Pot
from app.models.transaction import Transaction
from app.models.transaction_split import TransactionSplit
from app.services.categoriser import DEFAULT_CATEGORY
from app.services.sources import countable_taps, countable_transactions

# Categories that move money between your own accounts. Never spending.
INTERNAL_CATEGORIES = {"Transfers", "Savings", "Investments", "Payment"}
# Categories that are general income rather than money for a pot.
SALARY_CATEGORIES = {"Income"}

ZERO = Decimal(0)


@dataclass
class PotMap:
    pots: list[Pot]
    by_category: dict[str, int]
    default_pot_id: int | None

    def pot_for_spend(self, category: str | None, override: int | None) -> int | None:
        if override is not None:
            return override
        if category and category in self.by_category:
            return self.by_category[category]
        return self.default_pot_id

    def pot_for_income(self, category: str | None, override: int | None) -> int | None:
        """Incoming money only lands in a pot when something says which one.

        A refund categorised like the original purchase goes back to that pot;
        anything else waits in the 'to sort' list.
        """
        if override is not None:
            return override
        if category and category != DEFAULT_CATEGORY and category in self.by_category:
            return self.by_category[category]
        return None


async def load_pot_map(session: AsyncSession) -> PotMap:
    pots = list(
        (await session.execute(select(Pot).order_by(Pot.sort_order, Pot.id)))
        .scalars()
        .all()
    )
    by_category = {pc.category: p.id for p in pots for pc in p.categories}
    default = next((p.id for p in pots if p.is_default), None)
    return PotMap(pots=pots, by_category=by_category, default_pot_id=default)


async def load_splits(
    session: AsyncSession, txn_ids: list[int]
) -> dict[int, list[TransactionSplit]]:
    """The pot splits of these transactions, by transaction id."""
    if not txn_ids:
        return {}
    rows = (
        await session.execute(
            select(TransactionSplit)
            .where(TransactionSplit.transaction_id.in_(txn_ids))
            .order_by(TransactionSplit.id)
        )
    ).scalars()
    out: dict[int, list[TransactionSplit]] = {}
    for row in rows:
        out.setdefault(row.transaction_id, []).append(row)
    return out


def allocate(
    txn: Transaction,
    kind: str,
    pot_map: PotMap,
    splits: list[TransactionSplit] | None,
) -> list[tuple[int | None, Decimal]]:
    """Where a spend or income transaction's money goes: (pot id, amount) parts.

    A split payment goes to its parts; anything else to one pot (or None).
    """
    if splits:
        return [(s.pot_id, Decimal(s.amount)) for s in splits]
    if kind == "income":
        return [(pot_map.pot_for_income(txn.category, txn.pot_id), Decimal(txn.amount))]
    return [(pot_map.pot_for_spend(txn.category, txn.pot_id), Decimal(txn.amount))]


def classify(txn: Transaction) -> str:
    """'internal', 'salary', 'income' or 'spend'."""
    if txn.category in INTERNAL_CATEGORIES:
        return "internal"
    if txn.is_credit:
        return "salary" if txn.category in SALARY_CATEGORIES else "income"
    return "spend"


async def apply_income_rules(session: AsyncSession, txns: list[Transaction]) -> int:
    """Set pot_id on incoming transactions matched by an income rule."""
    rules = (
        (
            await session.execute(
                select(IncomeRule)
                .where(IncomeRule.enabled == True)
                .order_by(IncomeRule.priority.desc(), IncomeRule.id)
            )
        )
        .scalars()
        .all()
    )
    if not rules:
        return 0
    compiled = [(r, re.compile(r.pattern, re.IGNORECASE)) for r in rules]
    count = 0
    for txn in txns:
        if txn.pot_source is not None or classify(txn) != "income":
            continue
        for rule, rx in compiled:
            if rule.amount is not None and Decimal(txn.amount) != Decimal(rule.amount):
                continue
            if rx.search(txn.description or ""):
                txn.pot_id = rule.pot_id
                txn.pot_source = "rule"
                count += 1
                break
    return count


def month_bounds(year: int, month: int) -> tuple[date, date]:
    last = calendar.monthrange(year, month)[1]
    return date(year, month, 1), date(year, month, last)


@dataclass
class PotLine:
    id: int
    name: str
    budget: Decimal
    spent: Decimal = ZERO
    pending: Decimal = ZERO  # part of `spent` that is still pending or a tap
    income: Decimal = ZERO
    sort_order: int = 0

    @property
    def net_spent(self) -> Decimal:
        """Spending less money paid back into the pot: what it has really used."""
        return self.spent - self.income

    @property
    def remaining(self) -> Decimal:
        return self.budget - self.net_spent


@dataclass
class MonthSummary:
    month: str
    start: date
    end: date
    day_of_month: int
    days_in_month: int
    pots: list[PotLine]
    salary: Decimal = ZERO
    unallocated_income: Decimal = ZERO
    unallocated_count: int = 0
    unpotted_spend: Decimal = ZERO  # only when no default pot exists
    transaction_ids_by_pot: dict[int, list[int]] = field(default_factory=dict)
    tap_ids_by_pot: dict[int, list[int]] = field(default_factory=dict)


async def compute_month(
    session: AsyncSession, year: int, month: int, today: date
) -> MonthSummary:
    start, end = month_bounds(year, month)
    pot_map = await load_pot_map(session)
    lines = {
        p.id: PotLine(
            id=p.id,
            name=p.name,
            budget=Decimal(p.monthly_budget),
            sort_order=p.sort_order,
        )
        for p in pot_map.pots
    }
    summary = MonthSummary(
        month=f"{year:04d}-{month:02d}",
        start=start,
        end=end,
        day_of_month=min(max((today - start).days + 1, 0), (end - start).days + 1),
        days_in_month=(end - start).days + 1,
        pots=[],
    )

    # Statements and live bank sync together, live sync winning where both
    # cover a day (see services/sources.py).
    txns = await countable_transactions(session, start, end)
    splits = await load_splits(session, [t.id for t in txns])
    for txn in txns:
        kind = classify(txn)
        if kind == "internal":
            continue
        if kind == "salary":
            summary.salary += Decimal(txn.amount)
            continue
        for pot_id, amount in allocate(txn, kind, pot_map, splits.get(txn.id)):
            if kind == "income":
                if pot_id is None or pot_id not in lines:
                    summary.unallocated_income += amount
                    summary.unallocated_count += 1
                    continue
                lines[pot_id].income += amount
            else:
                if pot_id is None or pot_id not in lines:
                    summary.unpotted_spend += amount
                    continue
                lines[pot_id].spent += amount
                if txn.status == "pending":
                    lines[pot_id].pending += amount
            summary.transaction_ids_by_pot.setdefault(pot_id, []).append(txn.id)

    taps = await countable_taps(session, start, end)
    for tap in taps:
        if tap.category in INTERNAL_CATEGORIES:
            continue
        pot_id = pot_map.pot_for_spend(tap.category, tap.pot_id)
        amount = Decimal(tap.amount)
        if pot_id is None or pot_id not in lines:
            summary.unpotted_spend += amount
            continue
        lines[pot_id].spent += amount
        lines[pot_id].pending += amount
        summary.tap_ids_by_pot.setdefault(pot_id, []).append(tap.id)

    summary.pots = sorted(lines.values(), key=lambda line: (line.sort_order, line.id))
    return summary
