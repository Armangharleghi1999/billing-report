"""The shipped category list and the mapping from the old free-text names."""

from __future__ import annotations

import uuid
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.category import Category
from app.models.category_name import CategoryName


@dataclass(frozen=True)
class ShippedCategory:
    key: str
    name: str
    kind: str


SHIPPED: tuple[ShippedCategory, ...] = (
    ShippedCategory("groceries", "Groceries", "spend"),
    ShippedCategory("eating_out", "Eating out", "spend"),
    ShippedCategory("takeaway", "Takeaway", "spend"),
    ShippedCategory("coffee_snacks", "Coffee & snacks", "spend"),
    ShippedCategory("pubs_bars", "Pubs & bars", "spend"),
    ShippedCategory("transport", "Transport", "spend"),
    ShippedCategory("car_fuel", "Car & fuel", "spend"),
    ShippedCategory("travel", "Travel", "spend"),
    ShippedCategory("shopping", "Shopping", "spend"),
    ShippedCategory("household", "Household", "spend"),
    ShippedCategory("entertainment", "Entertainment", "spend"),
    ShippedCategory("subscriptions", "Subscriptions", "spend"),
    ShippedCategory("health", "Health & fitness", "spend"),
    ShippedCategory("personal_care", "Personal care", "spend"),
    ShippedCategory("housing", "Rent & mortgage", "spend"),
    ShippedCategory("bills", "Bills & utilities", "spend"),
    ShippedCategory("phone_internet", "Phone & internet", "spend"),
    ShippedCategory("education", "Education", "spend"),
    ShippedCategory("gifts", "Gifts & charity", "spend"),
    ShippedCategory("to_people", "Paid to people", "spend"),
    ShippedCategory("fees", "Fees & charges", "spend"),
    ShippedCategory("cash", "Cash", "spend"),
    ShippedCategory("other", "Other", "spend"),
    ShippedCategory("salary", "Salary", "salary"),
    ShippedCategory("from_people", "Money from people", "income"),
    ShippedCategory("other_income", "Other income", "income"),
    ShippedCategory("cashback", "Cashback & rewards", "income"),
    ShippedCategory("transfers", "Between my accounts", "internal"),
    ShippedCategory("savings", "Savings", "internal"),
    ShippedCategory("investments", "Investments", "internal"),
    ShippedCategory("card_repayment", "Card repayment", "internal"),
)

SHIPPED_BY_KEY = {c.key: c for c in SHIPPED}

# Old free-text category name -> shipped key (design §4.1). Names not here
# become custom categories with the same name.
LEGACY_TO_KEY: dict[str, str] = {
    "Groceries": "groceries",
    "Dining Out": "eating_out",
    "Takeaway": "takeaway",
    "Coffee & Snacks": "coffee_snacks",
    "Pubs & Bars": "pubs_bars",
    "Transport": "transport",
    "Travel": "travel",
    "Shopping": "shopping",
    "Entertainment": "entertainment",
    "Subscriptions": "subscriptions",
    "Health & Wellness": "health",
    "Personal Care": "personal_care",
    "Housing": "housing",
    "Utilities": "bills",
    "Rent and Bills": "bills",
    "Telecoms": "phone_internet",
    "Books & Education": "education",
    "Gifts": "gifts",
    "To Friends & Family": "to_people",
    "Other": "other",
    "Income": "salary",
    "Money From Friends": "from_people",
    "Transfers": "transfers",
    "Savings": "savings",
    "Investments": "investments",
    "Payment": "card_repayment",
}


@dataclass
class CategoryIndex:
    """Categories loaded once, looked up by id, key, name or old name."""

    by_id: dict[int, Category]
    by_key: dict[str, Category]
    by_name: dict[str, Category]

    def for_legacy(self, name: str | None) -> Category | None:
        """The category an old free-text name now means."""
        if not name:
            return None
        key = LEGACY_TO_KEY.get(name)
        if key is not None:
            return self.by_key.get(key)
        return self.by_name.get(name)

    def kind(self, category_id: int | None) -> str | None:
        cat = self.by_id.get(category_id) if category_id is not None else None
        return cat.kind if cat else None

    def key(self, category_id: int | None) -> str | None:
        cat = self.by_id.get(category_id) if category_id is not None else None
        return cat.key if cat else None


async def ensure_categories(session: AsyncSession) -> int:
    """Create missing shipped categories, and custom ones for old names.

    Idempotent; never renames or removes anything. Returns the number created.
    """
    existing = {c.key: c for c in (await session.execute(select(Category))).scalars()}
    names = {c.name for c in existing.values()}
    created = 0
    for order, cat in enumerate(SHIPPED):
        if cat.key in existing:
            continue
        name = cat.name if cat.name not in names else f"{cat.name} (shipped)"
        session.add(
            Category(key=cat.key, name=name, kind=cat.kind, shipped=True, sort_order=order)
        )
        names.add(name)
        created += 1

    legacy_names = set(
        (await session.execute(select(CategoryName.name))).scalars().all()
    )
    for old in sorted(legacy_names):
        if old in LEGACY_TO_KEY or old in names:
            continue
        session.add(
            Category(
                key=f"custom-{uuid.uuid4()}",
                name=old,
                kind="spend",
                shipped=False,
                sort_order=1000,
            )
        )
        names.add(old)
        created += 1
    if created:
        await session.flush()
    return created


async def load_category_index(session: AsyncSession) -> CategoryIndex:
    cats = list((await session.execute(select(Category))).scalars())
    return CategoryIndex(
        by_id={c.id: c for c in cats},
        by_key={c.key: c for c in cats},
        by_name={c.name: c for c in cats},
    )
