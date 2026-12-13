"""Works out how much is left in each pot for a calendar month.

remaining = monthly budget
            - spending (bank transactions, booked and pending)
            - Apple Pay taps not yet replaced by a bank transaction
            + incoming money allocated to the pot

Where each payment's money goes comes from its label (rules v2, design §3.6):
a split, then a pot you chose, then a rule's pot, then the category's pot.
Money between your own accounts never counts, and salary is income for the
month rather than money for one pot. Spending that isn't confirmed counts in
the default pot and is shown there as unconfirmed.
"""

from __future__ import annotations

import calendar
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.labelling.categories import CategoryIndex, load_category_index
from app.labelling.engine import CONFIRMED, UNKNOWN, Label, PotChoice, choose_pot
from app.models.pot import Pot
from app.models.pot_budget import PotBudget
from app.models.rule import Rule
from app.models.tap_event import TapEvent
from app.models.transaction import Transaction
from app.models.transaction_split import TransactionSplit
from app.services.sources import countable_taps, countable_transactions

ZERO = Decimal(0)

# A payment this big a share of its pot's budget is paid upfront (rent, a
# trip): it isn't spending running ahead of the month.
UPFRONT_SHARE = Decimal("0.25")


@dataclass
class PotMap:
    pots: list[Pot]
    by_category: dict[int, int]  # category id -> pot id
    default_pot_id: int | None
    cats: CategoryIndex
    rules: dict[int, Rule] = field(default_factory=dict)

    def label(self, txn: Transaction) -> Label:
        """The stored label, as stage 5 needs it."""
        return Label(
            txn.label_state or UNKNOWN,
            txn.label_source,
            category_id=txn.category_id,
            suggested_category_id=txn.suggested_category_id,
            rule=self.rules.get(txn.label_rule_id) if txn.label_rule_id else None,
        )

    def choose(self, txn: Transaction, splits: list[TransactionSplit] | None = None) -> PotChoice:
        return choose_pot(
            amount=Decimal(txn.amount),
            is_credit=bool(txn.is_credit),
            label=self.label(txn),
            cats=self.cats,
            pot_by_category=self.by_category,
            default_pot_id=self.default_pot_id,
            splits=[(s.pot_id, Decimal(s.amount)) for s in splits or []],
            manual_pot_id=txn.pot_id if txn.pot_source == "manual" else None,
        )

    def choose_tap(self, tap: TapEvent) -> PotChoice:
        confirmed = tap.label_state == CONFIRMED
        label = Label(
            tap.label_state or UNKNOWN,
            None,
            category_id=tap.category_id if confirmed else None,
            suggested_category_id=None if confirmed else tap.category_id,
        )
        return choose_pot(
            amount=Decimal(tap.amount),
            is_credit=False,
            label=label,
            cats=self.cats,
            pot_by_category=self.by_category,
            default_pot_id=self.default_pot_id,
            manual_pot_id=tap.pot_id,
        )

    def category_name(self, category_id: int | None) -> str | None:
        cat = self.cats.by_id.get(category_id) if category_id is not None else None
        return cat.name if cat else None


async def load_pot_map(session: AsyncSession) -> PotMap:
    """Pots, with the categories in each (pots list them by category name)."""
    pots = list(
        (await session.execute(select(Pot).order_by(Pot.sort_order, Pot.id)))
        .scalars()
        .all()
    )
    cats = await load_category_index(session)
    by_category: dict[int, int] = {}
    for p in pots:
        for pc in p.categories:
            cat = cats.by_name.get(pc.category)
            if cat is not None:
                by_category.setdefault(cat.id, p.id)
    default = next((p.id for p in pots if p.is_default), None)
    rules = {r.id: r for r in (await session.execute(select(Rule))).scalars()}
    return PotMap(pots=pots, by_category=by_category, default_pot_id=default,
                  cats=cats, rules=rules)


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


def month_key(year: int, month: int) -> str:
    return f"{year:04d}-{month:02d}"


async def budgets_for_month(
    session: AsyncSession, pots: list[Pot], month: str
) -> dict[int, Decimal]:
    """Each pot's budget for a month ("2027-01"): the one saved for the latest
    month up to it, or the pot's own budget if none was saved that early."""
    out = {p.id: Decimal(p.monthly_budget) for p in pots}
    rows = (
        await session.execute(
            select(PotBudget).where(PotBudget.month <= month).order_by(PotBudget.month)
        )
    ).scalars()
    for row in rows:
        if row.pot_id in out:
            out[row.pot_id] = Decimal(row.amount)  # later months overwrite earlier
    return out


async def save_budgets(session: AsyncSession, month: str, budgets: dict[int, Decimal]) -> None:
    """Save budgets from `month` on. Earlier months keep theirs, and a later
    month that has its own budget keeps it. Doesn't commit."""
    existing = {
        row.pot_id: row
        for row in (
            await session.execute(
                select(PotBudget).where(
                    PotBudget.month == month, PotBudget.pot_id.in_(list(budgets))
                )
            )
        ).scalars()
    }
    for pot_id, amount in budgets.items():
        if pot_id in existing:
            existing[pot_id].amount = amount
        else:
            session.add(PotBudget(pot_id=pot_id, month=month, amount=amount))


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
    unconfirmed: Decimal = ZERO  # part of `spent` waiting in To review
    income: Decimal = ZERO
    sort_order: int = 0
    is_default: bool = False
    upfront: Decimal = ZERO  # part of `spent` in payments paid upfront

    def add_spending(self, amount: Decimal) -> None:
        self.spent += amount
        if self.budget > 0 and amount >= self.budget * UPFRONT_SHARE:
            self.upfront += amount

    def pace(self) -> float:
        """How much of the budget left after upfront payments is used."""
        rest = self.budget - self.upfront
        if rest <= 0:
            return 0.0
        return float((self.net_spent - self.upfront) / rest)

    @property
    def net_spent(self) -> Decimal:
        """Spending less money paid back into the pot: what it has really used."""
        return self.spent - self.income

    @property
    def remaining(self) -> Decimal:
        return self.budget - self.net_spent


@dataclass
class NoPotCategory:
    """A confirmed category with money in it this month but no pot."""

    category_id: int
    name: str
    money_in: Decimal = ZERO
    payments_in: int = 0
    money_out: Decimal = ZERO
    payments_out: int = 0


@dataclass
class MonthSummary:
    month: str
    start: date
    end: date
    day_of_month: int
    days_in_month: int
    pots: list[PotLine]
    salary: Decimal = ZERO
    unallocated_income: Decimal = ZERO  # money in waiting in To review
    unallocated_count: int = 0
    unpotted_spend: Decimal = ZERO  # only when no default pot exists
    unconfirmed_spend: Decimal = ZERO
    transaction_ids_by_pot: dict[int, list[int]] = field(default_factory=dict)
    tap_ids_by_pot: dict[int, list[int]] = field(default_factory=dict)
    # Money in counts in no pot; spending counts in the default pot.
    no_pot: dict[int, NoPotCategory] = field(default_factory=dict)

    def note_no_pot(self, category_id: int, name: str, amount: Decimal, is_credit: bool) -> None:
        line = self.no_pot.setdefault(category_id, NoPotCategory(category_id, name))
        if is_credit:
            line.money_in += amount
            line.payments_in += 1
        else:
            line.money_out += amount
            line.payments_out += 1


async def compute_month(
    session: AsyncSession, year: int, month: int, today: date
) -> MonthSummary:
    start, end = month_bounds(year, month)
    pot_map = await load_pot_map(session)
    budgets = await budgets_for_month(session, pot_map.pots, month_key(year, month))
    lines = {
        p.id: PotLine(
            id=p.id,
            name=p.name,
            budget=budgets[p.id],
            sort_order=p.sort_order,
            is_default=bool(p.is_default),
        )
        for p in pot_map.pots
    }
    summary = MonthSummary(
        month=month_key(year, month),
        start=start,
        end=end,
        day_of_month=min(max((today - start).days + 1, 0), (end - start).days + 1),
        days_in_month=(end - start).days + 1,
        pots=[],
    )

    # Statements and live bank sync together, live sync winning where both
    # cover a day (see services/sources.py).
    txns = await countable_transactions(session, start, end, month_key(year, month))
    splits = await load_splits(session, [t.id for t in txns])
    for txn in txns:
        choice = pot_map.choose(txn, splits.get(txn.id))
        if choice.kind == "internal":
            continue
        if choice.kind == "salary":
            summary.salary += Decimal(txn.amount)
            continue
        no_pot = choice.no_pot_categories or [None] * len(choice.parts)
        for (pot_id, amount), no_pot_category in zip(choice.parts, no_pot):
            if no_pot_category is not None:
                summary.note_no_pot(no_pot_category, pot_map.category_name(no_pot_category) or "",
                                    amount, choice.kind == "income")
            if choice.kind == "income":
                if no_pot_category is not None:
                    continue
                if pot_id is None or pot_id not in lines:
                    summary.unallocated_income += amount
                    summary.unallocated_count += 1
                    continue
                lines[pot_id].income += amount
            else:
                if pot_id is None or pot_id not in lines:
                    summary.unpotted_spend += amount
                    continue
                lines[pot_id].add_spending(amount)
                if txn.status == "pending":
                    lines[pot_id].pending += amount
                if choice.unconfirmed:
                    lines[pot_id].unconfirmed += amount
                    summary.unconfirmed_spend += amount
            summary.transaction_ids_by_pot.setdefault(pot_id, []).append(txn.id)

    taps = await countable_taps(session, start, end)
    for tap in taps:
        choice = pot_map.choose_tap(tap)
        if choice.kind == "internal":
            continue
        for pot_id, amount in choice.parts:
            if pot_id is None or pot_id not in lines:
                summary.unpotted_spend += amount
                continue
            lines[pot_id].add_spending(amount)
            lines[pot_id].pending += amount
            if choice.unconfirmed:
                lines[pot_id].unconfirmed += amount
                summary.unconfirmed_spend += amount
            summary.tap_ids_by_pot.setdefault(pot_id, []).append(tap.id)

    summary.pots = sorted(lines.values(), key=lambda line: (line.sort_order, line.id))
    return summary
