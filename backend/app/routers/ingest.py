import hashlib
import io
from datetime import date

import pdfplumber
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.models.bank_account import BankAccount
from app.models.statement import Statement
from app.models.transaction import Transaction
from app.schemas.statement import StatementOut
from app.schemas.transaction import (
    DuplicateItem,
    IngestResult,
    ResolveRequest,
    TransactionOut,
    TransactionPreview,
)
from app.services.categoriser import categorise, update_match_stats
from app.services.deduplication import check_duplicates
from app.services.pdf_parser.amex import AmexParser
from app.services.pdf_parser.base import ParsedTransaction
from app.services.pots import apply_income_rules
from app.services.pdf_parser.chase import ChaseParser

# Statement sources that come from live bank sync rather than a PDF upload.
LIVE_SOURCES = ("lunchflow",)


def _first_pages_text(pdf_bytes: bytes) -> str:
    text = ""
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        for page in pdf.pages[:3]:
            text += (page.extract_text() or "").upper()
    return text


def _detect_source(pdf_bytes: bytes) -> str:
    """Auto-detect statement source (amex/chase) from PDF text content."""
    text = _first_pages_text(pdf_bytes)

    if "AMERICAN EXPRESS" in text or "AMEXBANK" in text:
        return "amex"
    # Check before Chase: "PURCHASE" contains "CHASE".
    if "BARCLAYCARD" in text or "BARCLAYS" in text:
        raise HTTPException(
            422, "Barclays and Barclaycard statements can't be imported yet."
        )
    if "CHASE" in text or "JPMORGAN" in text:
        return "chase"
    raise HTTPException(
        422,
        "Could not detect statement source. Ensure the PDF is an AMEX or Chase statement.",
    )


async def drop_lines_covered_by_live_sync(
    session: AsyncSession, source: str, parsed: list[ParsedTransaction]
) -> tuple[list[ParsedTransaction], int]:
    """Leave out statement lines a linked bank account already supplies.

    From the first day live sync has data for that bank, its rows are the
    record; importing the statement too would count those payments twice.
    """
    first_live_day: date | None = (
        await session.execute(
            select(func.min(Transaction.date))
            .join(BankAccount, Transaction.account_id == BankAccount.id)
            .where(BankAccount.institution.ilike(f"%{source}%"))
        )
    ).scalar()
    if first_live_day is None:
        return parsed, 0
    kept = [t for t in parsed if t.date < first_live_day]
    return kept, len(parsed) - len(kept)


router = APIRouter(prefix="/api/ingest", tags=["ingest"])


@router.post("/statement", response_model=IngestResult)
async def ingest_statement(
    file: UploadFile = File(...),
    source: str | None = Form(default=None),
    session: AsyncSession = Depends(get_session),
) -> IngestResult:
    """Upload a PDF bank statement (AMEX or Chase), parse it, check for duplicates.

    The `source` field is optional — if omitted, the source is auto-detected from the PDF.
    """
    pdf_bytes = await file.read()

    if source:
        if source not in ("amex", "chase"):
            raise HTTPException(
                400, f"Unsupported source: {source}. Use 'amex' or 'chase'."
            )
    else:
        source = _detect_source(pdf_bytes)

    file_hash = hashlib.sha256(pdf_bytes).hexdigest()

    # Check for duplicate file import
    existing = await session.execute(
        select(Statement).where(Statement.file_hash == file_hash)
    )
    if existing.scalar_one_or_none():
        raise HTTPException(409, "This PDF has already been imported.")

    # Parse
    parser = AmexParser() if source == "amex" else ChaseParser()
    parsed_txns = parser.parse(pdf_bytes)
    period_start, period_end = parser.detect_period(pdf_bytes)

    if not parsed_txns:
        raise HTTPException(422, "No transactions found in the PDF.")
    parsed_txns, skipped_live = await drop_lines_covered_by_live_sync(
        session, source, parsed_txns
    )

    # Create statement record
    stmt = Statement(
        source=source,
        filename=file.filename or "unknown.pdf",
        period_start=period_start,
        period_end=period_end,
        file_hash=file_hash,
    )
    session.add(stmt)
    await session.flush()  # get stmt.id

    # Deduplication
    dedup_result = await check_duplicates(session, parsed_txns)

    # Insert new (non-duplicate) transactions
    matched_rule_ids: list[int] = []
    new_rows: list[Transaction] = []
    for txn in dedup_result.new:
        category, rule_id = categorise(txn.description)
        if rule_id is not None:
            matched_rule_ids.append(rule_id)
        db_txn = Transaction(
            statement_id=stmt.id,
            date=txn.date,
            description=txn.description,
            merchant=txn.merchant,
            amount=txn.amount,
            is_credit=txn.is_credit,
            category=category,
            category_source="rule",
            dedup_hash=dedup_result.hash_of[id(txn)],
        )
        session.add(db_txn)
        new_rows.append(db_txn)

    # Money in goes to a pot by the same income rules as live bank data.
    await apply_income_rules(session, new_rows)

    await update_match_stats(session, matched_rule_ids)
    await session.commit()

    # Build response
    new_previews = [
        TransactionPreview(
            date=t.date,
            description=t.description,
            merchant=t.merchant,
            amount=t.amount,
            is_credit=t.is_credit,
            category=categorise(t.description)[0],
            dedup_hash=dedup_result.hash_of[id(t)],
        )
        for t in dedup_result.new
    ]

    dup_items = [
        DuplicateItem(
            existing=TransactionOut.model_validate(existing_txn),
            incoming=TransactionPreview(
                date=incoming.date,
                description=incoming.description,
                merchant=incoming.merchant,
                amount=incoming.amount,
                is_credit=incoming.is_credit,
                category=categorise(incoming.description)[0],
                dedup_hash=dedup_result.hash_of[id(incoming)],
            ),
        )
        for existing_txn, incoming in dedup_result.duplicates
    ]

    status = "pending_review" if dup_items else "ok"
    return IngestResult(
        status=status,
        new_count=len(new_previews),
        duplicate_count=len(dup_items),
        new=new_previews,
        duplicates=dup_items,
        statement_id=stmt.id,
        detected_source=source,
        skipped_live_sync=skipped_live,
    )


@router.post("/resolve-duplicates")
async def resolve_duplicates(
    body: ResolveRequest,
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Resolve pending duplicate decisions (skip or replace)."""
    replaced = 0
    skipped = 0

    for resolution in body.resolutions:
        if resolution.action == "skip":
            skipped += 1
            continue

        if resolution.action == "replace":
            # Delete the existing transaction and we'd re-insert from the statement
            result = await session.execute(
                select(Transaction).where(
                    Transaction.dedup_hash == resolution.dedup_hash
                )
            )
            # Identical payments share a hash; replace one of them.
            existing = result.scalars().first()
            if existing:
                await session.delete(existing)
                replaced += 1

    await session.commit()
    return {"replaced": replaced, "skipped": skipped}


@router.get("/history", response_model=list[StatementOut])
async def import_history(
    session: AsyncSession = Depends(get_session),
) -> list[StatementOut]:
    """List all imported statements."""
    result = await session.execute(
        select(Statement).order_by(Statement.imported_at.desc())
    )
    return [StatementOut.model_validate(s) for s in result.scalars().all()]


@router.delete("/clear-all")
async def clear_all_data(
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Delete all uploaded statements and their transactions.

    Live bank sync keeps its rows under its own statement records; those stay.
    """
    result = await session.execute(
        select(Statement).where(Statement.source.not_in(LIVE_SOURCES))
    )
    statements = result.scalars().all()
    for stmt in statements:
        await session.delete(stmt)
    await session.commit()
    return {"deleted_statements": len(statements)}
