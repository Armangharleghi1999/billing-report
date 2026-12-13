"""Managing pots: add, rename, reorder, remove, choose each pot's categories
and which pot is the default (catches spending whose category has no pot).

Same device-token API as the rest of /api/app. Every route answers with the
current month's pots, like Edit pots' budget save.
"""

from __future__ import annotations

from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.models.category import Category
from app.models.income_rule import IncomeRule
from app.models.pot import Pot, PotCategory
from app.models.pot_budget import PotBudget
from app.models.rule import Rule
from app.models.tap_event import TapEvent
from app.models.transaction import Transaction
from app.models.transaction_split import TransactionSplit
from app.routers.phone import _editable_month, build_pots
from app.schemas.phone import PotsOut
from app.services.device_auth import require_device
from app.services.pots import save_budgets

router = APIRouter(prefix="/api/app", tags=["pots"], dependencies=[Depends(require_device)])

# Categories a pot can hold: spending and money in, not salary or transfers.
_POTTABLE = ("spend", "income")


def _clean_name(name: str) -> str:
    name = " ".join(name.split())
    if not name:
        raise ValueError("Give the pot a name")
    return name


class PotCreateIn(BaseModel):
    name: str = Field(max_length=40)
    monthly_budget: Decimal = Field(Decimal(0), ge=0, decimal_places=2)
    categories: list[str] = Field(default_factory=list)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        return _clean_name(v)


class PotEditIn(BaseModel):
    name: str | None = Field(None, max_length=40)
    # The pot's categories, exactly; ones taken from another pot move here.
    categories: list[str] | None = None
    # Make this the default pot. If another pot is the default, also send
    # replace_default (the web app asks first).
    make_default: bool = False
    replace_default: bool = False

    @field_validator("name")
    @classmethod
    def _name(cls, v: str | None) -> str | None:
        return None if v is None else _clean_name(v)


class PotOrderIn(BaseModel):
    pot_ids: list[int] = Field(min_length=1)


async def _pot(session: AsyncSession, pot_id: int) -> Pot:
    pot = await session.get(Pot, pot_id)
    if pot is None:
        raise HTTPException(404, "Pot not found")
    return pot


async def _check_name_free(session: AsyncSession, name: str, pot_id: int | None = None) -> None:
    taken = (
        await session.execute(select(Pot).where(func.lower(Pot.name) == name.lower()))
    ).scalar_one_or_none()
    if taken is not None and taken.id != pot_id:
        raise HTTPException(409, f"There's already a pot called {taken.name}")


async def _check_categories(session: AsyncSession, names: list[str]) -> list[str]:
    """The category names, once each, if they're all ones a pot can hold."""
    wanted = list(dict.fromkeys(names))
    known = {
        c.name: c
        for c in (await session.execute(select(Category).where(Category.name.in_(wanted)))).scalars()
    }
    unknown = [n for n in wanted if n not in known]
    if unknown:
        raise HTTPException(422, f"Unknown category: {', '.join(unknown)}")
    wrong = [n for n in wanted if known[n].kind not in _POTTABLE]
    if wrong:
        raise HTTPException(422, f"{', '.join(wrong)} can't go in a pot")
    return wanted


async def _set_categories(session: AsyncSession, pot: Pot, wanted: list[str]) -> None:
    """Give the pot exactly these (checked) categories. Taken from another pot,
    they move; dropped from this one, they belong to no pot (the default pot
    catches them)."""
    await session.execute(delete(PotCategory).where(PotCategory.pot_id == pot.id))
    if wanted:
        await session.execute(delete(PotCategory).where(PotCategory.category.in_(wanted)))
    for name in wanted:
        session.add(PotCategory(pot_id=pot.id, category=name))
    await session.flush()
    session.expire(pot, ["categories"])


@router.post("/pots", response_model=PotsOut, status_code=201)
async def create_pot(body: PotCreateIn, session: AsyncSession = Depends(get_session)) -> PotsOut:
    """A new pot. Its budget starts this month; earlier months show it at £0."""
    await _check_name_free(session, body.name)
    categories = await _check_categories(session, body.categories)
    last = (await session.execute(select(func.max(Pot.sort_order)))).scalar() or 0
    pot = Pot(name=body.name, monthly_budget=Decimal(0), sort_order=last + 1, is_default=False)
    session.add(pot)
    await session.flush()
    await _set_categories(session, pot, categories)
    await save_budgets(session, _editable_month(None), {pot.id: body.monthly_budget})
    await session.commit()
    return await build_pots(session, None)


@router.patch("/pots/{pot_id}", response_model=PotsOut)
async def edit_pot(
    pot_id: int, body: PotEditIn, session: AsyncSession = Depends(get_session)
) -> PotsOut:
    pot = await _pot(session, pot_id)
    # Check everything first, so a refusal changes nothing.
    if body.name is not None and body.name != pot.name:
        await _check_name_free(session, body.name, pot.id)
    categories = (
        await _check_categories(session, body.categories) if body.categories is not None else None
    )
    replace = body.make_default and not pot.is_default
    if replace:
        current = (
            await session.execute(select(Pot).where(Pot.is_default.is_(True)))
        ).scalars().first()
        if current is not None and not body.replace_default:
            raise HTTPException(
                409, f"{current.name} is the default pot. Replace it with {body.name or pot.name}?"
            )

    if body.name is not None:
        pot.name = body.name
    if categories is not None:
        await _set_categories(session, pot, categories)
    if replace:
        await session.execute(update(Pot).values(is_default=False))
        pot.is_default = True
    await session.commit()
    return await build_pots(session, None)


@router.put("/pot-order", response_model=PotsOut)
async def reorder_pots(body: PotOrderIn, session: AsyncSession = Depends(get_session)) -> PotsOut:
    """The order pots are shown in: every pot, once."""
    pots = {p.id: p for p in (await session.execute(select(Pot))).scalars()}
    if sorted(body.pot_ids) != sorted(pots):
        raise HTTPException(422, "List every pot exactly once")
    for i, pot_id in enumerate(body.pot_ids):
        pots[pot_id].sort_order = i
    await session.commit()
    return await build_pots(session, None)


@router.delete("/pots/{pot_id}", response_model=PotsOut)
async def remove_pot(pot_id: int, session: AsyncSession = Depends(get_session)) -> PotsOut:
    """Remove a pot. What pointed at it goes to the default pot: its categories,
    payments you put in it, split parts and rules. The default pot itself
    can't be removed (make another pot the default first)."""
    pot = await _pot(session, pot_id)
    if pot.is_default:
        raise HTTPException(422, "Make another pot the default before removing this one")
    default = (
        await session.execute(select(Pot).where(Pot.is_default.is_(True)))
    ).scalars().first()
    to = default.id if default else None

    # Its categories go with it (so they fall to the default pot by having no
    # pot): the Pot.categories relationship deletes them with the pot.
    await session.execute(delete(PotBudget).where(PotBudget.pot_id == pot.id))
    await session.execute(delete(IncomeRule).where(IncomeRule.pot_id == pot.id))
    # Payments you put in this pot go back to their category's pot.
    await session.execute(
        update(Transaction).where(Transaction.pot_id == pot.id)
        .values(pot_id=None, pot_source=None)
    )
    await session.execute(update(TapEvent).where(TapEvent.pot_id == pot.id).values(pot_id=None))
    await _move_split_parts(session, pot.id, to)
    await _move_rule_pots(session, pot.id, to)
    await session.delete(pot)
    await session.commit()
    return await build_pots(session, None)


async def _move_split_parts(session: AsyncSession, old: int, new: int | None) -> None:
    """Split parts in the removed pot join the default pot's part (or become it),
    so every split still adds up to its payment."""
    parts = list(
        (await session.execute(select(TransactionSplit).where(TransactionSplit.pot_id == old)))
        .scalars()
    )
    for part in parts:
        if new is None:
            await session.delete(part)
            continue
        existing = (
            await session.execute(
                select(TransactionSplit).where(
                    TransactionSplit.transaction_id == part.transaction_id,
                    TransactionSplit.pot_id == new,
                )
            )
        ).scalar_one_or_none()
        if existing is not None:
            existing.amount = Decimal(existing.amount) + Decimal(part.amount)
            await session.delete(part)
        else:
            part.pot_id = new


async def _move_rule_pots(session: AsyncSession, old: int, new: int | None) -> None:
    """Rules that put payments in the removed pot use the default pot instead."""
    for rule in (await session.execute(select(Rule))).scalars():
        actions = dict(rule.actions or {})
        changed = False
        if actions.get("pot_id") == old:
            actions["pot_id"] = new
            changed = True
        if actions.get("split"):
            split = []
            for part in actions["split"]:
                if part.get("pot_id") == old:
                    part = {**part, "pot_id": new}
                    changed = True
                split.append(part)
            actions["split"] = split
        if changed:
            rule.actions = actions  # a new dict, so the JSON column saves
