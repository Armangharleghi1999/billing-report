"""Labelling › Merchants (rules v2 phase 4, design §5.3).

GET   /api/labelling/merchants                          every merchant and payee
GET   /api/labelling/merchants/suggested-merges         ones that look like one business
POST  /api/labelling/merchants/suggested-merges/dismiss "not the same"
GET   /api/labelling/merchants/{id}                     aliases, recent payments, rules
PATCH /api/labelling/merchants/{id}                     rename, usual categories, ask every time
POST  /api/labelling/merchants/{id}/merge               merge others into this one
POST  /api/labelling/merchants/{id}/unmerge             undo merging this one into another
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.labelling.categories import load_category_index
from app.labelling.corrections import CorrectionError, checked_every_time
from app.labelling.merchants import (
    MerchantError,
    Usage,
    dismiss,
    live_merchants,
    merge,
    rules_by_merchant,
    suggested_merges,
    unmerge,
    update_merchant,
    usage_by_merchant,
)
from app.labelling.present import name_of
from app.models.merchant import Merchant
from app.models.rule import Rule
from app.models.transaction import Transaction
from app.routers.labelling_rules import _describe, _lookups

router = APIRouter(prefix="/api/labelling/merchants", tags=["labelling"])

RECENT = 30


class MerchantOut(BaseModel):
    id: int
    name: str
    is_payee: bool
    on_merchant_list: bool
    out_category_id: int | None
    out_category: str | None
    in_category_id: int | None
    in_category: str | None
    source: str | None  # where the usual category came from
    checked_every_time: bool
    payments: int
    total: Decimal
    latest: date | None
    rules: int


class AliasOut(BaseModel):
    alias: str
    source: str


class PaymentOut(BaseModel):
    id: int
    date: date
    description: str
    amount: Decimal
    is_credit: bool
    category: str | None
    confirmed: bool
    label_source: str | None


class RuleBrief(BaseModel):
    id: int
    text: str
    enabled: bool


class MergedOut(BaseModel):
    id: int
    name: str


class MerchantDetail(MerchantOut):
    aliases: list[AliasOut]
    recent: list[PaymentOut]
    rule_list: list[RuleBrief]
    merged: list[MergedOut]  # merchants merged into this one


class MerchantChange(BaseModel):
    name: str | None = None
    # Send a key to change it; null clears the usual category.
    out_category_id: int | None = None
    in_category_id: int | None = None
    always_review: bool | None = None


class MergeIn(BaseModel):
    merge_ids: list[int]


class MergeOut(BaseModel):
    moved: int


class SuggestionOut(BaseModel):
    key: str
    reason: str
    merchants: list[MerchantOut]


class DismissIn(BaseModel):
    ids: list[int]


def _out(m: Merchant, cats, usage: dict[int, Usage], rules: dict[int, list[Rule]]) -> MerchantOut:
    u = usage.get(m.id, Usage())
    return MerchantOut(
        id=m.id, name=m.display_name, is_payee=bool(m.is_payee), on_merchant_list=bool(m.list_id),
        out_category_id=m.default_category_id, out_category=name_of(cats, m.default_category_id),
        in_category_id=m.default_in_category_id,
        in_category=name_of(cats, m.default_in_category_id), source=m.default_source,
        checked_every_time=checked_every_time(m), payments=u.payments, total=u.total,
        latest=u.latest, rules=len(rules.get(m.id, [])),
    )


async def _context(session: AsyncSession):
    cats = await load_category_index(session)
    usage = await usage_by_merchant(session)
    rules = rules_by_merchant(list((await session.execute(select(Rule))).scalars()))
    return cats, usage, rules


async def _merchant(session: AsyncSession, merchant_id: int) -> Merchant:
    m = await session.get(Merchant, merchant_id)
    if m is None:
        raise HTTPException(404, "Merchant not found")
    return m


@router.get("", response_model=list[MerchantOut])
async def list_merchants(session: AsyncSession = Depends(get_session)) -> list[MerchantOut]:
    """Merchants and payees with payments or a usual category, most used first."""
    cats, usage, rules = await _context(session)
    out = [_out(m, cats, usage, rules) for m in await live_merchants(session)
           if m.id in usage or m.default_category_id or m.default_in_category_id
           or m.id in rules]
    out.sort(key=lambda m: (-m.payments, m.name.lower()))
    return out


@router.get("/suggested-merges", response_model=list[SuggestionOut])
async def suggestions(session: AsyncSession = Depends(get_session)) -> list[SuggestionOut]:
    cats, usage, rules = await _context(session)
    return [SuggestionOut(key=s.key, reason=s.reason,
                          merchants=[_out(m, cats, usage, rules) for m in s.merchants])
            for s in await suggested_merges(session)]


@router.post("/suggested-merges/dismiss")
async def dismiss_suggestion(body: DismissIn, session: AsyncSession = Depends(get_session)) -> dict:
    if len(body.ids) < 2:
        raise HTTPException(422, "Give at least two merchants")
    await dismiss(session, body.ids)
    return {"dismissed": True}


async def _detail(session: AsyncSession, m: Merchant) -> MerchantDetail:
    cats, usage, rules = await _context(session)
    lookups = await _lookups(session)
    payments = list((await session.execute(
        select(Transaction).where(Transaction.merchant_id == m.id)
        .order_by(Transaction.date.desc(), Transaction.id.desc()).limit(RECENT))).scalars())
    merged = (await session.execute(
        select(Merchant).where(Merchant.merged_into_id == m.id)
        .order_by(Merchant.display_name))).scalars()

    def payment(t: Transaction) -> PaymentOut:
        confirmed = t.label_state == "confirmed"
        return PaymentOut(
            id=t.id, date=t.date, description=t.description, amount=Decimal(t.amount),
            is_credit=bool(t.is_credit), confirmed=confirmed, label_source=t.label_source,
            category=name_of(cats, t.category_id if confirmed else t.suggested_category_id),
        )

    base = _out(m, cats, usage, rules)
    return MerchantDetail(
        **base.model_dump(),
        aliases=[AliasOut(alias=a.alias, source=a.source) for a in m.aliases],
        recent=[payment(t) for t in payments],
        rule_list=[RuleBrief(id=r.id, text=_describe(r, *lookups), enabled=bool(r.enabled))
                   for r in rules.get(m.id, [])],
        merged=[MergedOut(id=x.id, name=x.display_name) for x in merged],
    )


@router.get("/{merchant_id}", response_model=MerchantDetail)
async def detail(merchant_id: int, session: AsyncSession = Depends(get_session)) -> MerchantDetail:
    m = await _merchant(session, merchant_id)
    if m.merged_into_id is not None:
        m = await _merchant(session, m.merged_into_id)
    return await _detail(session, m)


@router.patch("/{merchant_id}", response_model=MerchantDetail)
async def change(merchant_id: int, body: MerchantChange,
                 session: AsyncSession = Depends(get_session)) -> MerchantDetail:
    m = await _merchant(session, merchant_id)
    cats = await load_category_index(session)
    sent = body.model_fields_set

    def category(field: str, is_credit: bool) -> tuple[bool, int | None]:
        if field not in sent:
            return False, None
        cid = getattr(body, field)
        if cid is not None:
            cat = cats.by_id.get(cid)
            if cat is None or cat.hidden:
                raise HTTPException(422, "Choose a category you can use")
            if not is_credit and cat.kind in ("income", "salary"):
                raise HTTPException(422, f"{cat.name} is for money coming in")
        return True, cid

    try:
        await update_merchant(
            session, m, name=body.name,
            out_category=category("out_category_id", False),
            in_category=category("in_category_id", True),
            always_review=body.always_review,
        )
    except (CorrectionError, MerchantError) as exc:
        raise HTTPException(422, str(exc)) from exc
    return await _detail(session, m)


@router.post("/{merchant_id}/merge", response_model=MergeOut)
async def merge_into(merchant_id: int, body: MergeIn,
                     session: AsyncSession = Depends(get_session)) -> MergeOut:
    keep = await _merchant(session, merchant_id)
    if keep.merged_into_id is not None:
        raise HTTPException(422, f"{keep.display_name} is merged into another merchant")
    others = [await _merchant(session, i) for i in dict.fromkeys(body.merge_ids)]
    try:
        moved = await merge(session, keep, others)
    except MerchantError as exc:
        raise HTTPException(422, str(exc)) from exc
    return MergeOut(moved=moved)


@router.post("/{merchant_id}/unmerge", response_model=MerchantDetail)
async def undo_merge(merchant_id: int, session: AsyncSession = Depends(get_session)) -> MerchantDetail:
    m = await _merchant(session, merchant_id)
    try:
        await unmerge(session, m)
    except MerchantError as exc:
        raise HTTPException(422, str(exc)) from exc
    return await _detail(session, m)
