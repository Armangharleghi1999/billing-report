"""The rule editor (rules v2 phase 4, design §5).

GET    /api/labelling/options          accounts and pots a rule can name
GET    /api/labelling/rules            every rule, in words and as data
POST   /api/labelling/rules/preview    what a rule would match and decide (saves nothing)
POST   /api/labelling/rules            add a rule
PUT    /api/labelling/rules/{id}       change a rule
PATCH  /api/labelling/rules/{id}       switch a rule on or off
DELETE /api/labelling/rules/{id}       delete a rule
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.labelling.categories import CategoryIndex, load_category_index
from app.labelling.editor import (
    delete_rule,
    preview_rule,
    rule_usage,
    save_rule,
    set_enabled,
    tap_accounts,
)
from app.labelling.engine import _main_split_category
from app.labelling.present import describe_rule, name_of
from app.labelling.rules import RuleError
from app.models.bank_account import BankAccount
from app.models.merchant import Merchant
from app.models.pot import Pot
from app.models.rule import Rule
from app.models.statement import Statement
from app.services.sources import PDF_SOURCES

router = APIRouter(prefix="/api/labelling", tags=["labelling"])

_PDF_NAMES = {"amex": "Amex statements", "chase": "Chase statements",
              "barclaycard": "Barclaycard statements"}
MAX_ITEMS = 100


class Option(BaseModel):
    key: str
    name: str


class PotOption(BaseModel):
    id: int
    name: str


class OptionsOut(BaseModel):
    accounts: list[Option]
    pots: list[PotOption]


class RuleOut(BaseModel):
    id: int
    text: str
    enabled: bool
    created_from: str
    created_at: datetime | None
    note: str | None
    conditions: dict
    actions: dict
    specificity: int
    payments: int  # payments it decides now
    latest: date | None


class RuleIn(BaseModel):
    conditions: dict
    actions: dict
    note: str | None = None
    enabled: bool | None = None


class PreviewIn(BaseModel):
    conditions: dict
    actions: dict
    rule_id: int | None = None  # when editing a saved rule


class EnabledIn(BaseModel):
    enabled: bool


class MatchOut(BaseModel):
    id: int
    date: date
    description: str
    amount: Decimal
    is_credit: bool
    merchant: str | None
    category: str | None  # shown now: confirmed, or the suggestion
    confirmed: bool
    decided_by: str  # rule | manual | transfer | other_rule
    other_rule_id: int | None


class OverlapOut(BaseModel):
    rule_id: int
    text: str
    payments: int
    this_wins: bool


class PreviewOut(BaseModel):
    text: str
    specificity: int
    matches: int  # payments its conditions match
    follows: int  # of those, payments it would decide
    total: Decimal  # money in the payments it would decide
    stops: int  # editing: payments it decides now that it no longer would
    category: str | None  # the category it gives (a split's biggest part)
    overlaps: list[OverlapOut]
    items: list[MatchOut]  # newest first, at most 100


# --- helpers -----------------------------------------------------------------


async def account_names(session: AsyncSession) -> dict[str, str]:
    names = {}
    for a in (await session.execute(select(BankAccount))).scalars():
        names[f"account:{a.id}"] = f"{a.institution} {a.name}" if a.institution else a.name
    sources = (await session.execute(select(Statement.source).distinct())).scalars()
    for s in sources:
        if s in PDF_SOURCES:
            names[f"pdf:{s}"] = _PDF_NAMES.get(s, f"{s.title()} statements")
    for key in await tap_accounts(session):
        names[key] = f"Apple Pay on {key.removeprefix('tap:')}"
    return names


async def _lookups(session: AsyncSession):
    cats = await load_category_index(session)
    merchants = {m.id: m for m in (await session.execute(select(Merchant))).scalars()}
    pots = {p.id: p.name for p in (await session.execute(select(Pot))).scalars()}
    return cats, merchants, pots, await account_names(session)


def _describe(rule: Rule, cats, merchants, pots, accounts) -> str:
    names = {mid: m.display_name for mid, m in merchants.items()}
    return describe_rule(rule, cats, names, pots, accounts)


def _check_refs(conditions: dict, actions: dict, cats: CategoryIndex,
                merchants: dict[int, Merchant], pots: dict[int, str]) -> None:
    """The merchant, categories and pots a rule names must exist."""
    mid = conditions.get("merchant_id")
    if mid is not None:
        m = merchants.get(mid)
        if m is None or m.merged_into_id is not None:
            raise HTTPException(422, "Choose a merchant or payee that exists")

    def check_category(cid: int) -> None:
        cat = cats.by_id.get(cid)
        if cat is None or cat.hidden:
            raise HTTPException(422, "Choose a category you can use")
        if cat.kind in ("income", "salary") and conditions.get("direction") == "out":
            raise HTTPException(422, f"{cat.name} is for money coming in")

    def check_pot(pid: int) -> None:
        if pid not in pots:
            raise HTTPException(422, "Choose a pot that exists")

    if actions.get("category_id"):
        check_category(actions["category_id"])
    if actions.get("pot_id"):
        check_pot(actions["pot_id"])
    for part in actions.get("split") or []:
        if part.get("category_id"):
            check_category(part["category_id"])
        if part.get("pot_id"):
            check_pot(part["pot_id"])


def _clean(conditions: dict, actions: dict) -> tuple[dict, dict]:
    """Drop empty parts the editor sends, so they don't count as conditions."""
    c = {k: v for k, v in conditions.items() if v not in (None, "", [], {}, False)}
    if "text" in c and not (c["text"] or {}).get("value"):
        del c["text"]
    if "amount" in c and not (c["amount"] or {}).get("op"):
        del c["amount"]
    if c.get("direction") == "either":
        del c["direction"]
    a = {k: v for k, v in actions.items() if v not in (None, "", [], {})}
    return c, a


def _rule_out(r: Rule, text: str, usage: dict) -> RuleOut:
    n, latest = usage.get(r.id, (0, None))
    return RuleOut(id=r.id, text=text, enabled=bool(r.enabled), created_from=r.created_from,
                   created_at=r.created_at, note=r.note, conditions=r.conditions or {},
                   actions=r.actions or {}, specificity=r.specificity or 0,
                   payments=n, latest=latest)


# --- endpoints ---------------------------------------------------------------


@router.get("/options", response_model=OptionsOut)
async def options(session: AsyncSession = Depends(get_session)) -> OptionsOut:
    names = await account_names(session)
    pots = (await session.execute(select(Pot).order_by(Pot.sort_order, Pot.id))).scalars()
    return OptionsOut(
        accounts=[Option(key=k, name=v) for k, v in sorted(names.items(), key=lambda kv: kv[1])],
        pots=[PotOption(id=p.id, name=p.name) for p in pots],
    )


@router.get("/rules", response_model=list[RuleOut])
async def list_rules(session: AsyncSession = Depends(get_session)) -> list[RuleOut]:
    cats, merchants, pots, accounts = await _lookups(session)
    usage = await rule_usage(session)
    rows = (await session.execute(
        select(Rule).order_by(Rule.enabled.desc(), Rule.specificity.desc(), Rule.id.desc())
    )).scalars()
    return [_rule_out(r, _describe(r, cats, merchants, pots, accounts), usage) for r in rows]


@router.post("/rules/preview", response_model=PreviewOut)
async def preview(body: PreviewIn, session: AsyncSession = Depends(get_session)) -> PreviewOut:
    conditions, actions = _clean(body.conditions, body.actions)
    cats, merchants, pots, accounts = await _lookups(session)
    _check_refs(conditions, actions, cats, merchants, pots)
    try:
        p = await preview_rule(session, conditions, actions, body.rule_id)
    except RuleError as exc:
        raise HTTPException(422, str(exc)) from exc
    others = {r.id: r for r in (await session.execute(select(Rule))).scalars()}
    draft = Rule(id=body.rule_id, conditions=conditions, actions=actions)

    def shown(t) -> tuple[str | None, bool]:
        confirmed = t.label_state == "confirmed"
        return name_of(cats, t.category_id if confirmed else t.suggested_category_id), confirmed

    items = []
    for m in p.matches[:MAX_ITEMS]:
        t = m.txn
        merchant = merchants.get(t.merchant_id) if t.merchant_id else None
        category, confirmed = shown(t)
        items.append(MatchOut(
            id=t.id, date=t.date, description=t.description, amount=Decimal(t.amount),
            is_credit=bool(t.is_credit), merchant=merchant.display_name if merchant else None,
            category=category, confirmed=confirmed, decided_by=m.decided_by,
            other_rule_id=m.other_rule_id,
        ))
    return PreviewOut(
        text=_describe(draft, cats, merchants, pots, accounts),
        specificity=p.specificity, matches=len(p.matches), follows=len(p.follows),
        total=p.total, stops=p.stops,
        category=name_of(cats, actions.get("category_id") or _main_split_category(actions)),
        overlaps=[OverlapOut(rule_id=o.rule_id,
                             text=_describe(others[o.rule_id], cats, merchants, pots, accounts),
                             payments=o.payments, this_wins=o.this_wins)
                  for o in p.overlaps if o.rule_id in others],
        items=items,
    )


async def _save(session: AsyncSession, rule_id: int | None, body: RuleIn) -> RuleOut:
    conditions, actions = _clean(body.conditions, body.actions)
    cats, merchants, pots, accounts = await _lookups(session)
    _check_refs(conditions, actions, cats, merchants, pots)
    try:
        rule = await save_rule(session, rule_id, conditions, actions, body.note, body.enabled)
    except RuleError as exc:
        raise HTTPException(404 if str(exc) == "Rule not found" else 422, str(exc)) from exc
    return _rule_out(rule, _describe(rule, cats, merchants, pots, accounts),
                     await rule_usage(session))


@router.post("/rules", response_model=RuleOut, status_code=201)
async def create(body: RuleIn, session: AsyncSession = Depends(get_session)) -> RuleOut:
    return await _save(session, None, body)


@router.put("/rules/{rule_id}", response_model=RuleOut)
async def change(rule_id: int, body: RuleIn, session: AsyncSession = Depends(get_session)) -> RuleOut:
    return await _save(session, rule_id, body)


@router.patch("/rules/{rule_id}", response_model=RuleOut)
async def switch(rule_id: int, body: EnabledIn,
                 session: AsyncSession = Depends(get_session)) -> RuleOut:
    try:
        rule = await set_enabled(session, rule_id, body.enabled)
    except RuleError as exc:
        raise HTTPException(404, str(exc)) from exc
    cats, merchants, pots, accounts = await _lookups(session)
    return _rule_out(rule, _describe(rule, cats, merchants, pots, accounts),
                     await rule_usage(session))


@router.delete("/rules/{rule_id}")
async def remove(rule_id: int, session: AsyncSession = Depends(get_session)) -> dict:
    try:
        await delete_rule(session, rule_id)
    except RuleError as exc:
        raise HTTPException(404, str(exc)) from exc
    return {"deleted": True}
