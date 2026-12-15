"""How the old rules chose pots: kept only so a shadow run can compare.

Before switch-over this is what the app did; the shadow report's "old pot"
column comes from here. Nothing else reads it.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.pot import Pot
from app.models.transaction import Transaction
from app.models.transaction_split import TransactionSplit

INTERNAL_CATEGORIES = {"Transfers", "Savings", "Investments", "Payment"}
SALARY_CATEGORIES = {"Income"}
DEFAULT_CATEGORY = "Other"


@dataclass
class LegacyPotMap:
    pots: list[Pot]
    by_category: dict[str, int]  # old category name -> pot id
    default_pot_id: int | None

    def pot_for_spend(self, category: str | None, override: int | None) -> int | None:
        if override is not None:
            return override
        if category and category in self.by_category:
            return self.by_category[category]
        return self.default_pot_id

    def pot_for_income(self, category: str | None, override: int | None) -> int | None:
        if override is not None:
            return override
        if category and category != DEFAULT_CATEGORY and category in self.by_category:
            return self.by_category[category]
        return None


async def load_legacy_pot_map(session: AsyncSession) -> LegacyPotMap:
    pots = list((await session.execute(select(Pot).order_by(Pot.sort_order, Pot.id))).scalars())
    by_category = {pc.category: p.id for p in pots for pc in p.categories}
    default = next((p.id for p in pots if p.is_default), None)
    return LegacyPotMap(pots=pots, by_category=by_category, default_pot_id=default)


def classify(txn: Transaction) -> str:
    """'internal', 'salary', 'income' or 'spend', from the old category name."""
    if txn.category in INTERNAL_CATEGORIES:
        return "internal"
    if txn.is_credit:
        return "salary" if txn.category in SALARY_CATEGORIES else "income"
    return "spend"


def allocate(txn: Transaction, kind: str, pot_map: LegacyPotMap,
             splits: list[TransactionSplit] | None) -> list[tuple[int | None, Decimal]]:
    if splits:
        return [(s.pot_id, Decimal(s.amount)) for s in splits]
    if kind == "income":
        return [(pot_map.pot_for_income(txn.category, txn.pot_id), Decimal(txn.amount))]
    return [(pot_map.pot_for_spend(txn.category, txn.pot_id), Decimal(txn.amount))]
