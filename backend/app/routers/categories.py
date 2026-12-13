"""Categories (rules v2): list, add, rename, hide, and choose each one's pot.

`GET /api/categories` still returns plain names (the ones you can choose);
`GET /api/categories/full` returns everything the Labelling page needs.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.labelling.live import relabel
from app.models.budget_category import BudgetCategory
from app.models.category import CATEGORY_KINDS, Category
from app.models.merchant import Merchant
from app.models.pot import Pot, PotCategory
from app.models.rule import Rule
from app.models.transaction import Transaction

router = APIRouter(prefix="/api/categories", tags=["categories"])


class CategoryOut(BaseModel):
    id: int
    key: str
    name: str
    kind: str
    hidden: bool
    shipped: bool
    pot_id: int | None
    payments: int


class CategoryCreate(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    kind: str = "spend"


class CategoryChange(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    hidden: bool | None = None
    # When hiding: where its merchants' usual categories move (else they're cleared).
    move_to: int | None = None
    # The pot this category's money goes to; 0 means none (the default pot).
    pot_id: int | None = None


async def _full(session: AsyncSession) -> list[CategoryOut]:
    cats = list((await session.execute(
        select(Category).order_by(func.lower(Category.name), Category.id))).scalars())
    pot_of = dict((await session.execute(select(PotCategory.category, PotCategory.pot_id))).all())
    counts = dict((await session.execute(
        select(Transaction.category_id, func.count()).where(Transaction.category_id.is_not(None))
        .group_by(Transaction.category_id))).all())
    return [
        CategoryOut(id=c.id, key=c.key, name=c.name, kind=c.kind, hidden=bool(c.hidden),
                    shipped=bool(c.shipped), pot_id=pot_of.get(c.name),
                    payments=counts.get(c.id, 0))
        for c in cats
    ]


@router.get("", response_model=list[str])
async def list_categories(session: AsyncSession = Depends(get_session)) -> list[str]:
    """Names you can choose (hidden categories left out)."""
    result = await session.execute(
        select(Category.name).where(Category.hidden.is_(False))
        .order_by(func.lower(Category.name), Category.id))
    return [r[0] for r in result.all()]


@router.get("/full", response_model=list[CategoryOut])
async def list_full(session: AsyncSession = Depends(get_session)) -> list[CategoryOut]:
    return await _full(session)


@router.post("", response_model=CategoryOut, status_code=201)
async def create_category(data: CategoryCreate,
                          session: AsyncSession = Depends(get_session)) -> CategoryOut:
    name = data.name.strip()
    if not name:
        raise HTTPException(422, "Category name cannot be empty")
    if data.kind not in CATEGORY_KINDS:
        raise HTTPException(422, f"Kind must be one of {', '.join(CATEGORY_KINDS)}")
    if (await session.execute(select(Category).where(Category.name == name))).scalar():
        raise HTTPException(409, "Category already exists")
    session.add(Category(key=f"custom-{uuid.uuid4()}", name=name, kind=data.kind,
                         shipped=False, sort_order=1000))
    await session.commit()
    return next(c for c in await _full(session) if c.name == name)


@router.patch("/{category_id}", response_model=CategoryOut)
async def change_category(category_id: int, data: CategoryChange,
                          session: AsyncSession = Depends(get_session)) -> CategoryOut:
    cat = await session.get(Category, category_id)
    if cat is None:
        raise HTTPException(404, "Category not found")
    needs_relabel = False

    if data.name is not None and data.name.strip() != cat.name:
        new = data.name.strip()
        if (await session.execute(select(Category).where(Category.name == new))).scalar():
            raise HTTPException(409, "Category name already exists")
        # Pots and budgets refer to categories by name.
        await session.execute(update(PotCategory).where(PotCategory.category == cat.name)
                              .values(category=new))
        await session.execute(update(BudgetCategory).where(BudgetCategory.category == cat.name)
                              .values(category=new))
        cat.name = new

    if data.pot_id is not None:
        await session.execute(
            PotCategory.__table__.delete().where(PotCategory.category == cat.name))
        if data.pot_id:
            if await session.get(Pot, data.pot_id) is None:
                raise HTTPException(404, "Pot not found")
            session.add(PotCategory(pot_id=data.pot_id, category=cat.name))

    if data.hidden is not None and data.hidden != bool(cat.hidden):
        if data.hidden:
            move_to = None
            if data.move_to is not None:
                target = await session.get(Category, data.move_to)
                if target is None or target.hidden or target.id == cat.id:
                    raise HTTPException(422, "Choose a category you can still use")
                move_to = target.id
            # Payments already in it keep it; merchants' usual answers move.
            await session.execute(
                update(Transaction)
                .where(Transaction.category_id == cat.id,
                       Transaction.label_state == "confirmed",
                       Transaction.label_source.not_in(("manual", "kept")))
                .values(label_source="kept"))
            for attr in ("default_category_id", "default_in_category_id"):
                col = getattr(Merchant, attr)
                await session.execute(update(Merchant).where(col == cat.id)
                                      .values({attr: move_to}))
        cat.hidden = data.hidden
        needs_relabel = True

    await session.commit()
    if needs_relabel:
        await relabel(session)
    return next(c for c in await _full(session) if c.id == category_id)


@router.delete("/{category_id}")
async def delete_category(category_id: int,
                          session: AsyncSession = Depends(get_session)) -> dict:
    """Only your own categories, and only when nothing uses them (else hide it)."""
    cat = await session.get(Category, category_id)
    if cat is None:
        raise HTTPException(404, "Category not found")
    if cat.shipped:
        raise HTTPException(409, "Built-in categories can be hidden, not deleted")
    used = (await session.execute(select(func.count()).select_from(Transaction).where(
        (Transaction.category_id == cat.id) | (Transaction.suggested_category_id == cat.id)
    ))).scalar()
    defaults = (await session.execute(select(func.count()).select_from(Merchant).where(
        (Merchant.default_category_id == cat.id) | (Merchant.default_in_category_id == cat.id)
    ))).scalar()
    rules = [r for r in (await session.execute(select(Rule))).scalars()
             if cat.id in _rule_categories(r)]
    if used or defaults or rules:
        raise HTTPException(409, f"{cat.name} is in use: hide it instead")
    await session.execute(PotCategory.__table__.delete().where(PotCategory.category == cat.name))
    await session.delete(cat)
    await session.commit()
    return {"deleted": True}


def _rule_categories(rule: Rule) -> set[int]:
    a = rule.actions or {}
    out = {a["category_id"]} if a.get("category_id") else set()
    out |= {p["category_id"] for p in a.get("split") or [] if p.get("category_id")}
    return out
