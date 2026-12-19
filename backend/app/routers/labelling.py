"""To review, corrections and "Check what we learned" (rules v2, design §5.3, §6).

GET  /api/labelling/status              what's waiting, for the nav badge
GET  /api/labelling/review              every payment waiting, grouped by merchant
POST /api/labelling/review/confirm      confirm a merchant's group (its usual category)
POST /api/labelling/payments/{id}/confirm   confirm one payment's suggestion
POST /api/labelling/payments/{id}/preview   what a correction would change
POST /api/labelling/payments/{id}/label     apply a correction (scope)
POST /api/labelling/merchants/{id}/always-review   "ask me every time"
GET  /api/labelling/learned             usual categories to check: learned from your old
                                        rules, or recognised from the UK merchant list
POST /api/labelling/learned             check them: ok, change, ask every time, forget
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.labelling.categories import CategoryIndex
from app.labelling.corrections import (
    Change,
    CorrectionError,
    accept_suggestion,
    checked_every_time,
    confirm_merchant,
    correct,
    label_one,
    merchant_payments,
    repeated_one_offs,
    set_usual,
)
from app.accounts.state import state_of
from app.labelling.live import live_since, relabel
from app.labelling.merchant_list import bundled_list
from app.labelling.pipeline import rescan
from app.labelling.present import name_of, why
from app.models.merchant import Merchant
from app.models.tap_event import TapEvent
from app.models.transaction import Transaction
from app.services.clock import local_now
from app.services.pots import PotMap, load_pot_map, load_splits
from app.services.sources import countable_taps, countable_transactions, statement_source_by_id

router = APIRouter(prefix="/api/labelling", tags=["labelling"])

_ALL = (date(1900, 1, 1), date(2999, 12, 31))
_ORIGIN = {"lunchflow": "bank", "amex": "Amex statement", "chase": "Chase statement",
           "barclaycard": "Barclaycard statement"}
LEARNED_SOURCES = (None, "rule", "history")


# --- shapes ------------------------------------------------------------------


class ReviewItem(BaseModel):
    kind: str  # transaction | tap
    id: int
    date: date
    description: str
    amount: Decimal
    is_credit: bool
    status: str
    origin: str | None
    merchant_id: int | None
    merchant: str | None
    suggested_category_id: int | None
    suggested_category: str | None
    why: str
    pot_id: int | None = None  # where it counts now (unconfirmed spending: the default pot)


class ReviewGroup(BaseModel):
    merchant_id: int
    name: str
    is_payee: bool
    count: int
    total: Decimal
    latest: date
    suggested_category_id: int | None
    suggested_category: str | None
    why: str
    items: list[ReviewItem]


class ReviewOut(BaseModel):
    live: bool
    count: int
    unconfirmed_spend: Decimal
    groups: list[ReviewGroup]  # spending, one Confirm per merchant
    each: list[ReviewItem]  # always-reviewed merchants: one payment at a time
    money_in: list[ReviewItem]
    dismissed: int = 0  # hidden with "dismiss older"; can be brought back


class DismissIn(BaseModel):
    before: date  # payments dated before this day


class DismissOut(BaseModel):
    confirmed: int  # had a suggestion: now confirmed with it
    dismissed: int  # no suggestion: hidden from To review


class StatusOut(BaseModel):
    live: bool
    switched_at: str | None
    to_review: int
    unconfirmed_spend: Decimal
    learned_to_check: int


class ConfirmGroupIn(BaseModel):
    merchant_id: int
    category_id: int


class LabelIn(BaseModel):
    category_id: int
    scope: str = "one"  # one | future | past_and_future | payer_amount
    keep_ids: list[int] = []  # past_and_future: payments you unticked in the preview


class ChangeOut(BaseModel):
    id: int
    date: date
    description: str
    amount: Decimal
    is_credit: bool
    old_category: str | None
    old_confirmed: bool
    new_category: str | None
    new_confirmed: bool


class PreviewOut(BaseModel):
    count: int
    total: Decimal
    changes: list[ChangeOut]


class LabelOut(BaseModel):
    changed: int
    suggest_always_review: bool = False  # 3+ different one-off answers for this merchant


class LearnedItem(BaseModel):
    merchant_id: int
    name: str
    is_payee: bool
    direction: str  # out | in
    category_id: int
    category: str
    source: str  # rule (an old rule) | history (past payments) | list | list_review
    payments: int
    total: Decimal
    latest: date | None
    examples: list[str]


class LearnedAction(BaseModel):
    merchant_id: int
    direction: str = "out"
    action: str  # ok | change | ask | forget
    category_id: int | None = None


class LearnedIn(BaseModel):
    actions: list[LearnedAction]


# --- helpers -----------------------------------------------------------------


async def _merchants(session: AsyncSession) -> dict[int, Merchant]:
    return {m.id: m for m in (await session.execute(select(Merchant))).scalars()}


def _txn_item(t: Transaction, pot_map: PotMap, merchants: dict[int, Merchant],
              sources: dict[int, str], pot_id: int | None) -> ReviewItem:
    m = merchants.get(t.merchant_id) if t.merchant_id else None
    src = sources.get(t.statement_id or 0)
    return ReviewItem(
        kind="transaction", id=t.id, date=t.date, description=t.description,
        amount=Decimal(t.amount), is_credit=bool(t.is_credit), status=t.status or "booked",
        origin="bank" if t.account_id is not None else _ORIGIN.get(src or "", src),
        merchant_id=t.merchant_id, merchant=m.display_name if m else t.merchant,
        suggested_category_id=t.suggested_category_id,
        suggested_category=name_of(pot_map.cats, t.suggested_category_id),
        why=why(t, m, None, pot_map.cats), pot_id=pot_id,
    )


def _tap_item(t: TapEvent, pot_map: PotMap, merchants: dict[int, Merchant],
              pot_id: int | None) -> ReviewItem:
    m = merchants.get(t.merchant_id) if t.merchant_id else None
    return ReviewItem(
        kind="tap", id=t.id, date=t.date, description=t.merchant, amount=Decimal(t.amount),
        is_credit=False, status="tap", origin="apple pay", merchant_id=t.merchant_id,
        merchant=m.display_name if m else t.merchant, suggested_category_id=t.category_id,
        suggested_category=name_of(pot_map.cats, t.category_id),
        why="An Apple Pay tap" + (", checked every time" if m and m.always_review else ""),
        pot_id=pot_id,
    )


async def _waiting(session: AsyncSession) -> tuple[list[ReviewItem], PotMap, dict[int, Merchant]]:
    """Every countable payment and tap waiting in To review, newest first."""
    pot_map = await load_pot_map(session)
    merchants = await _merchants(session)
    sources = await statement_source_by_id(session)
    txns = await countable_transactions(session, *_ALL)
    splits = await load_splits(session, [t.id for t in txns])
    items = []
    for t in txns:
        if t.review_dismissed_at is not None:
            continue
        choice = pot_map.choose(t, splits.get(t.id))
        if choice.unconfirmed:
            items.append(_txn_item(t, pot_map, merchants, sources, choice.parts[0][0]))
    for tap in await countable_taps(session, *_ALL):
        choice = pot_map.choose_tap(tap)
        if choice.unconfirmed:
            items.append(_tap_item(tap, pot_map, merchants, choice.parts[0][0]))
    items.sort(key=lambda i: (i.date, i.id), reverse=True)
    return items, pot_map, merchants


def _category(cats: CategoryIndex, category_id: int, is_credit: bool | None = None) -> int:
    cat = cats.by_id.get(category_id)
    if cat is None or cat.hidden:
        raise HTTPException(422, "Choose a category you can use")
    if is_credit is False and cat.kind in ("income", "salary"):
        raise HTTPException(422, f"{cat.name} is for money coming in")
    return cat.id


async def _require_live(session: AsyncSession) -> None:
    if not await live_since(session):
        raise HTTPException(409, "Rules v2 isn't switched on for this database yet")


def _change_out(c: Change, cats: CategoryIndex) -> ChangeOut:
    return ChangeOut(
        id=c.txn_id, date=c.date, description=c.description, amount=c.amount,
        is_credit=c.is_credit, old_category=name_of(cats, c.old_category_id),
        old_confirmed=c.old_state == "confirmed", new_category=name_of(cats, c.new_category_id),
        new_confirmed=c.new_state == "confirmed",
    )


# --- status and To review ----------------------------------------------------


@router.get("/status", response_model=StatusOut)
async def status(session: AsyncSession = Depends(get_session)) -> StatusOut:
    since = await live_since(session)
    items, _, _ = await _waiting(session) if since else ([], None, None)
    return StatusOut(
        live=bool(since), switched_at=since, to_review=len(items),
        unconfirmed_spend=sum((i.amount for i in items if not i.is_credit), Decimal(0)),
        learned_to_check=len(await _learned(session)) if since else 0,
    )


@router.get("/review", response_model=ReviewOut)
async def review(session: AsyncSession = Depends(get_session)) -> ReviewOut:
    since = await live_since(session)
    if not since:
        return ReviewOut(live=False, count=0, unconfirmed_spend=Decimal(0), groups=[],
                         each=[], money_in=[])
    items, pot_map, merchants = await _waiting(session)
    groups: dict[int, list[ReviewItem]] = {}
    each: list[ReviewItem] = []
    money_in: list[ReviewItem] = []
    for item in items:
        m = merchants.get(item.merchant_id) if item.merchant_id else None
        if item.is_credit:
            money_in.append(item)
        elif m is None or checked_every_time(m):
            each.append(item)
        else:
            groups.setdefault(m.id, []).append(item)
    out_groups = []
    for mid, members in groups.items():
        m = merchants[mid]
        # The newest payment's suggestion stands for the group.
        sid = next((i.suggested_category_id for i in members if i.suggested_category_id), None)
        out_groups.append(ReviewGroup(
            merchant_id=mid, name=m.display_name, is_payee=bool(m.is_payee),
            count=len(members), total=sum((i.amount for i in members), Decimal(0)),
            latest=members[0].date, suggested_category_id=sid,
            suggested_category=name_of(pot_map.cats, sid),
            why=next((i.why for i in members if i.suggested_category_id == sid), members[0].why),
            items=members,
        ))
    out_groups.sort(key=lambda g: (g.latest, g.total), reverse=True)
    return ReviewOut(
        live=True, count=len(items),
        unconfirmed_spend=sum((i.amount for i in items if not i.is_credit), Decimal(0)),
        groups=out_groups, each=each, money_in=money_in,
        dismissed=await _dismissed_count(session),
    )


async def _dismissed_count(session: AsyncSession) -> int:
    return (await session.execute(
        select(func.count()).select_from(Transaction)
        .where(Transaction.review_dismissed_at.is_not(None))
    )).scalar_one()


@router.post("/review/dismiss", response_model=DismissOut)
async def dismiss_older(body: DismissIn,
                        session: AsyncSession = Depends(get_session)) -> DismissOut:
    """Clear To review before a date: payments with a suggestion are confirmed
    with it, the rest are hidden (Bring back undoes that). Apple Pay taps are
    left: the bank's payment replaces them."""
    await _require_live(session)
    confirmed = dismissed = 0
    async with state_of(session).relabel_lock:
        items, _, _ = await _waiting(session)
        ids = [i.id for i in items if i.kind == "transaction" and i.date < body.before]
        txns = (await session.execute(
            select(Transaction).where(Transaction.id.in_(ids)))).scalars().all() if ids else []
        now = local_now()
        for txn in txns:
            if txn.suggested_category_id is not None:
                accept_suggestion(txn)
                confirmed += 1
            else:
                txn.review_dismissed_at = now
                dismissed += 1
        await session.commit()
    return DismissOut(confirmed=confirmed, dismissed=dismissed)


@router.post("/review/restore", response_model=LabelOut)
async def restore_dismissed(session: AsyncSession = Depends(get_session)) -> LabelOut:
    """Bring every dismissed payment back into To review."""
    result = await session.execute(
        update(Transaction).where(Transaction.review_dismissed_at.is_not(None))
        .values(review_dismissed_at=None)
    )
    await session.commit()
    return LabelOut(changed=result.rowcount or 0)


@router.post("/review/confirm", response_model=LabelOut)
async def confirm_group(body: ConfirmGroupIn,
                        session: AsyncSession = Depends(get_session)) -> LabelOut:
    """Confirm a merchant: its usual category from now on, for its waiting payments too."""
    await _require_live(session)
    merchant = await session.get(Merchant, body.merchant_id)
    if merchant is None:
        raise HTTPException(404, "Merchant not found")
    cats = (await load_pot_map(session)).cats
    cid = _category(cats, body.category_id, is_credit=False)
    try:
        changes = await confirm_merchant(session, merchant, False, cid)
    except CorrectionError as exc:
        raise HTTPException(422, str(exc)) from exc
    return LabelOut(changed=len(changes))


@router.post("/payments/{txn_id}/confirm", response_model=LabelOut)
async def confirm_payment(txn_id: int, session: AsyncSession = Depends(get_session)) -> LabelOut:
    """Confirm this payment's suggestion, for this payment only."""
    await _require_live(session)
    txn = await session.get(Transaction, txn_id)
    if txn is None:
        raise HTTPException(404, "Transaction not found")
    if txn.suggested_category_id is None:
        raise HTTPException(422, "This payment has no suggestion: choose a category")
    async with state_of(session).relabel_lock:
        await label_one(session, txn, txn.suggested_category_id)
        await session.commit()
    return LabelOut(changed=1)


@router.post("/payments/{txn_id}/preview", response_model=PreviewOut)
async def preview(txn_id: int, body: LabelIn,
                  session: AsyncSession = Depends(get_session)) -> PreviewOut:
    """What a correction would change, without changing anything."""
    await _require_live(session)
    txn = await session.get(Transaction, txn_id)
    if txn is None:
        raise HTTPException(404, "Transaction not found")
    cats = (await load_pot_map(session)).cats
    cid = _category(cats, body.category_id, bool(txn.is_credit))
    try:
        changes = await correct(session, txn, cid, body.scope, set(body.keep_ids), preview=True)
    except CorrectionError as exc:
        raise HTTPException(422, str(exc)) from exc
    cats = (await load_pot_map(session)).cats  # the preview's rollback expired the old ones
    return PreviewOut(
        count=len(changes), total=sum((c.amount for c in changes), Decimal(0)),
        changes=[_change_out(c, cats) for c in changes],
    )


@router.post("/payments/{txn_id}/label", response_model=LabelOut)
async def label(txn_id: int, body: LabelIn,
                session: AsyncSession = Depends(get_session)) -> LabelOut:
    await _require_live(session)
    txn = await session.get(Transaction, txn_id)
    if txn is None:
        raise HTTPException(404, "Transaction not found")
    cats = (await load_pot_map(session)).cats
    cid = _category(cats, body.category_id, bool(txn.is_credit))
    merchant_id = txn.merchant_id
    try:
        changes = await correct(session, txn, cid, body.scope, set(body.keep_ids))
    except CorrectionError as exc:
        raise HTTPException(422, str(exc)) from exc
    hint = False
    if body.scope == "one" and merchant_id:
        merchant = await session.get(Merchant, merchant_id)
        if merchant is not None and not checked_every_time(merchant):
            hint = repeated_one_offs(await merchant_payments(session, merchant_id))
    return LabelOut(changed=len(changes), suggest_always_review=hint)


@router.post("/merchants/{merchant_id}/always-review", response_model=LabelOut)
async def always_review(merchant_id: int, session: AsyncSession = Depends(get_session)) -> LabelOut:
    """Ask me about every payment from this merchant (no usual category)."""
    await _require_live(session)
    merchant = await session.get(Merchant, merchant_id)
    if merchant is None:
        raise HTTPException(404, "Merchant not found")
    _ask_every_time(merchant)
    await session.commit()
    await relabel(session)
    return LabelOut(changed=0)


def _list_category(cats: CategoryIndex, m: Merchant) -> int | None:
    entry = bundled_list().entries.get(m.list_id) if m.list_id else None
    cat = cats.by_key.get(entry.category_key) if entry else None
    return cat.id if cat is not None and not cat.hidden else None


def _ask_every_time(merchant: Merchant) -> None:
    merchant.always_review = True
    merchant.default_category_id = None
    merchant.default_in_category_id = None
    merchant.default_source = "review"
    merchant.checked_at = datetime.now()


# --- check what we learned ---------------------------------------------------


async def _learned(session: AsyncSession) -> list[LearnedItem]:
    """What's waiting to be checked in one go (design §5.3, §7):
    - usual categories the switch-over learned from old rules and past
      payments ("rule", "history");
    - merchants recognised from the UK merchant list that have no usual
      category yet ("list"): ticking one makes the list's category its usual;
    - list merchants that are asked about every time ("list_review"), shown
      once so you know why their payments always wait in To review."""
    pot_map = await load_pot_map(session)
    cats = pot_map.cats
    merchant_list = bundled_list()
    merchants = await _merchants(session)
    learned: list[Merchant] = []
    listed: dict[int, tuple[str, int]] = {}  # merchant id -> (source, list category)
    for m in merchants.values():
        if m.checked_at is not None or m.merged_into_id is not None:
            continue
        if not m.always_review and m.default_source in LEARNED_SOURCES and (
                m.default_category_id is not None or m.default_in_category_id is not None):
            learned.append(m)
        elif m.list_id and not m.is_payee and m.default_category_id is None:
            entry = merchant_list.entries.get(m.list_id)
            cat = cats.by_key.get(entry.category_key) if entry else None
            if cat is not None and not cat.hidden:
                listed[m.id] = ("list_review" if m.always_review else "list", cat.id)
    ids = [m.id for m in learned] + list(listed)
    if not ids:
        return []
    payments: dict[tuple[int, bool], list[Transaction]] = {}
    for t in (await session.execute(select(Transaction).where(
            Transaction.merchant_id.in_(ids)))).scalars():
        payments.setdefault((t.merchant_id, bool(t.is_credit)), []).append(t)

    def item(m: Merchant, direction: str, cid: int, source: str) -> LearnedItem | None:
        rows = payments.get((m.id, direction == "in"), [])
        if source.startswith("list") and not rows:
            return None  # nothing to check until it has a payment
        rows.sort(key=lambda t: t.date, reverse=True)
        return LearnedItem(
            merchant_id=m.id, name=m.display_name, is_payee=bool(m.is_payee),
            direction=direction, category_id=cid, category=cats.by_id[cid].name,
            source=source, payments=len(rows),
            total=sum((Decimal(t.amount) for t in rows), Decimal(0)),
            latest=rows[0].date if rows else None,
            examples=list(dict.fromkeys(t.description for t in rows))[:3],
        )

    out: list[LearnedItem] = []
    for m in learned:
        for direction, cid in (("out", m.default_category_id), ("in", m.default_in_category_id)):
            if cid is not None and cid in cats.by_id:
                out.append(item(m, direction, cid, m.default_source or "rule"))
    for mid, (source, cid) in listed.items():
        if (row := item(merchants[mid], "out", cid, source)) is not None:
            out.append(row)
    out.sort(key=lambda i: (cats.by_id[i.category_id].sort_order, -i.payments, i.name))
    return out


@router.get("/learned", response_model=list[LearnedItem])
async def learned(session: AsyncSession = Depends(get_session)) -> list[LearnedItem]:
    if not await live_since(session):
        return []
    return await _learned(session)


@router.post("/learned", response_model=LabelOut)
async def check_learned(body: LearnedIn, session: AsyncSession = Depends(get_session)) -> LabelOut:
    """ok: keep it. change: a different usual category (all its payments
    follow, except ones set by hand). ask: ask me every time. forget: no usual
    category, so its payments go to To review."""
    await _require_live(session)
    cats = (await load_pot_map(session)).cats
    now = datetime.now()
    async with state_of(session).relabel_lock:
        try:
            await _check_learned(session, cats, body.actions, now)
        except CorrectionError as exc:
            await session.rollback()
            raise HTTPException(422, str(exc)) from exc
        await rescan(session, legacy_manual=False)
        await session.commit()
    return LabelOut(changed=len(body.actions))


async def _check_learned(session: AsyncSession, cats: CategoryIndex,
                         actions: list[LearnedAction], now: datetime) -> None:
    for a in actions:
        m = await session.get(Merchant, a.merchant_id)
        if m is None:
            raise HTTPException(404, f"Merchant {a.merchant_id} not found")
        is_credit = a.direction == "in"
        if a.action == "ok":
            if not is_credit and m.default_category_id is None and not m.always_review:
                # Recognised from the merchant list: its category becomes the usual
                cid = _list_category(cats, m)
                if cid is None:
                    raise HTTPException(422, f"{m.display_name} has no category to confirm")
                set_usual(m, False, cid, "list")
            m.checked_at = now
        elif a.action == "change":
            if a.category_id is None:
                raise HTTPException(422, "Choose the category")
            cid = _category(cats, a.category_id, is_credit)
            m.always_review = False  # one usual category means no longer asking each time
            for t in await merchant_payments(session, m.id):
                if t.label_source == "kept":
                    t.label_source = None
            set_usual(m, is_credit, cid, "correction")
        elif a.action == "ask":
            _ask_every_time(m)
        elif a.action == "forget":
            set_usual(m, is_credit, None, "review")
        else:
            raise HTTPException(422, f"Unknown action {a.action!r}")
