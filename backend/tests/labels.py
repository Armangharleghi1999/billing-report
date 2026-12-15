"""Test helper: give rows written with an old category name the rules v2 label."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.labelling.categories import ensure_categories, load_category_index
from app.models.transaction import Transaction


async def confirm_old_names(session: AsyncSession) -> None:
    """Each row with `category` set is confirmed in the category that name now means."""
    await ensure_categories(session)
    cats = await load_category_index(session)
    for txn in (await session.execute(select(Transaction))).scalars():
        cat = cats.for_legacy(txn.category)
        if cat is not None:
            txn.category_id, txn.label_state, txn.label_source = cat.id, "confirmed", "manual"
    await session.commit()
