from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.labelling.categories import CategoryIndex, load_category_index
from app.labelling.corrections import label_one
from app.accounts.state import state_of
from app.labelling.live import relabel
from app.labelling.present import name_of, why
from app.labelling.sql import CATEGORY_NAME, with_category
from app.models.bank_account import BankAccount
from app.models.merchant import Merchant
from app.models.rule import Rule
from app.models.statement import Statement
from app.models.transaction import Transaction
from app.schemas.transaction import BulkUpdateItem, TransactionOut, TransactionUpdate
from app.services.sources import not_replaced_by_live_sync

router = APIRouter(prefix="/api/transactions", tags=["transactions"])

_SORT_COLUMNS = {
    "date": Transaction.date,
    "description": Transaction.description,
    "merchant": Transaction.merchant,
    "amount": Transaction.amount,
    "category": CATEGORY_NAME,
}


async def _lookups(session: AsyncSession) -> tuple[CategoryIndex, dict[int, Merchant], dict[int, Rule]]:
    cats = await load_category_index(session)
    merchants = {m.id: m for m in (await session.execute(select(Merchant))).scalars()}
    rules = {r.id: r for r in (await session.execute(select(Rule))).scalars()}
    return cats, merchants, rules


def txn_out(t: Transaction, cats: CategoryIndex, merchants: dict[int, Merchant],
            rules: dict[int, Rule], account: str | None = None) -> TransactionOut:
    """A payment with its rules v2 label."""
    confirmed = t.label_state == "confirmed"
    m = merchants.get(t.merchant_id) if t.merchant_id else None
    return TransactionOut(
        id=t.id,
        statement_id=t.statement_id,
        date=t.date,
        description=t.description,
        merchant=t.merchant,
        amount=t.amount,
        currency=t.currency or "GBP",
        category=name_of(cats, t.category_id) if confirmed else None,
        category_source=t.label_source or "none",
        is_credit=bool(t.is_credit),
        created_at=t.created_at,
        category_id=t.category_id if confirmed else None,
        label_state=t.label_state,
        suggested_category=None if confirmed else name_of(cats, t.suggested_category_id),
        merchant_id=t.merchant_id,
        merchant_name=m.display_name if m else None,
        why=why(t, m, rules.get(t.label_rule_id) if t.label_rule_id else None, cats),
        status=t.status or "booked",
        account=account,
    )


_SOURCE_NAME = {"amex": "Amex", "chase": "Chase", "barclaycard": "Barclaycard", "lunchflow": "Bank"}


async def _account_names(session: AsyncSession, rows: list[Transaction]) -> dict[int, str]:
    """Where each payment came from: its bank account's name, else its statement's bank."""
    accounts = dict((await session.execute(select(BankAccount.id, BankAccount.name))).all())
    sources = dict((await session.execute(
        select(Statement.id, Statement.source).where(Statement.id.in_({t.statement_id for t in rows}))
    )).all())
    out = {}
    for t in rows:
        name = accounts.get(t.account_id) if t.account_id is not None else None
        src = sources.get(t.statement_id)
        out[t.id] = name or _SOURCE_NAME.get(src or "", (src or "").title() or None)
    return out


@router.get("", response_model=dict)
async def list_transactions(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    category: str | None = None,
    source: str | None = None,
    start_date: str | None = None,
    end_date: str | None = None,
    search: str | None = None,
    sort_by: str = Query("date", description="Column to sort by"),
    sort_order: str = Query("desc", description="asc or desc"),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Paginated, filterable transaction list. `category` filters by the
    label's name ("To review" for spending waiting in To review)."""
    if sort_by not in _SORT_COLUMNS:
        raise HTTPException(422, f"Invalid sort_by. Allowed: {list(_SORT_COLUMNS)}")
    if sort_order not in ("asc", "desc"):
        raise HTTPException(422, "sort_order must be 'asc' or 'desc'")

    query = with_category(select(Transaction))
    count_query = with_category(select(func.count(Transaction.id)))

    filters = [await not_replaced_by_live_sync(session)]
    if category:
        filters.append(CATEGORY_NAME == category)
    if start_date:
        filters.append(Transaction.date >= start_date)
    if end_date:
        filters.append(Transaction.date <= end_date)
    if search:
        filters.append(Transaction.description.ilike(f"%{search}%"))
    if source:
        query = query.join(Statement, Transaction.statement_id == Statement.id)
        count_query = count_query.join(Statement, Transaction.statement_id == Statement.id)
        filters.append(Statement.source == source)
    for f in filters:
        query = query.where(f)
        count_query = count_query.where(f)

    total = (await session.execute(count_query)).scalar() or 0

    sort_col = _SORT_COLUMNS[sort_by]
    order_expr = sort_col.asc() if sort_order == "asc" else sort_col.desc()
    # Secondary sort by id for stable pagination
    query = (
        query.order_by(order_expr, Transaction.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )

    rows = (await session.execute(query)).scalars().all()
    cats, merchants, rules = await _lookups(session)
    names = await _account_names(session, list(rows))
    return {
        "items": [txn_out(t, cats, merchants, rules, names.get(t.id)) for t in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
        "pages": (total + page_size - 1) // page_size,
    }


async def _category_id(cats: CategoryIndex, name: str) -> int:
    cat = cats.by_name.get(name)
    if cat is None or cat.hidden:
        raise HTTPException(422, f"Unknown category {name!r}")
    return cat.id


@router.patch("/bulk", response_model=list[TransactionOut])
async def bulk_update_transactions(
    items: list[BulkUpdateItem],
    session: AsyncSession = Depends(get_session),
) -> list[TransactionOut]:
    """Set the category of several payments, each 'just this one'."""
    cats = await load_category_index(session)
    updated = []
    async with state_of(session).relabel_lock:
        for item in items:
            txn = await session.get(Transaction, item.id)
            if txn:
                await label_one(session, txn, await _category_id(cats, item.category))
                updated.append(txn)
        await session.commit()
    cats, merchants, rules = await _lookups(session)
    return [txn_out(t, cats, merchants, rules) for t in updated]


@router.patch("/{txn_id}", response_model=TransactionOut)
async def update_transaction(
    txn_id: int,
    body: TransactionUpdate,
    session: AsyncSession = Depends(get_session),
) -> TransactionOut:
    """Set one payment's category ('just this one')."""
    txn = await session.get(Transaction, txn_id)
    if not txn:
        raise HTTPException(404, "Transaction not found.")
    if body.category is not None:
        cats = await load_category_index(session)
        async with state_of(session).relabel_lock:
            await label_one(session, txn, await _category_id(cats, body.category))
            await session.commit()
    cats, merchants, rules = await _lookups(session)
    return txn_out(txn, cats, merchants, rules)


@router.post("/recategorise", response_model=dict)
async def recategorise_transactions(
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Label every payment again (rules v2)."""
    await relabel(session)
    return {"updated": 0}


@router.delete("/{txn_id}")
async def delete_transaction(
    txn_id: int,
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Delete a transaction."""
    txn = await session.get(Transaction, txn_id)
    if not txn:
        raise HTTPException(404, "Transaction not found.")
    await session.delete(txn)
    await session.commit()
    return {"deleted": txn_id}
