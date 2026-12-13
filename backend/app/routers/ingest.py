import hashlib
import io

import pdfplumber
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.labelling.present import name_of
from app.routers.transactions import _lookups, txn_out
from app.models.statement import Statement
from app.models.transaction import Transaction
from app.schemas.statement import StatementOut
from app.schemas.transaction import (
    DuplicateItem,
    IngestResult,
    ResolveRequest,
    TransactionPreview,
)
from app.labelling.live import relabel
from app.services.deduplication import check_duplicates
from app.services.pdf_parser.amex import AmexParser
from app.services.pdf_parser.barclaycard import BarclaycardParser
from app.services.pdf_parser.base import ParsedTransaction
from app.services.pdf_parser.chase import ChaseParser
from app.services.sources import first_live_day

PARSERS = {"amex": AmexParser, "chase": ChaseParser, "barclaycard": BarclaycardParser}

# Statement sources that come from live bank sync rather than a PDF upload.
LIVE_SOURCES = ("lunchflow",)


def _first_pages_text(pdf_bytes: bytes) -> str:
    text = ""
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        for page in pdf.pages[:3]:
            text += (page.extract_text() or "").upper()
    return text


def _detect_source(pdf_bytes: bytes) -> str:
    """Auto-detect statement source (amex/chase/barclaycard) from PDF text content."""
    text = _first_pages_text(pdf_bytes)

    if "AMERICAN EXPRESS" in text or "AMEXBANK" in text:
        return "amex"
    # Check before Chase: "PURCHASE" contains "CHASE".
    if "BARCLAYCARD" in text:
        return "barclaycard"
    if "BARCLAYS" in text:
        raise HTTPException(
            422, "Barclays current account statements can't be imported yet."
        )
    if "CHASE" in text or "JPMORGAN" in text:
        return "chase"
    raise HTTPException(
        422,
        "Could not detect statement source. Ensure the PDF is an Amex, Chase or "
        "Barclaycard statement.",
    )


async def drop_lines_covered_by_live_sync(
    session: AsyncSession, source: str, parsed: list[ParsedTransaction]
) -> tuple[list[ParsedTransaction], int]:
    """Leave out statement lines a linked bank account already supplies.

    From the first day live sync has data for that bank, its rows are the
    record; importing the statement too would count those payments twice.
    """
    cutoff = await first_live_day(session, source)
    if cutoff is None:
        return parsed, 0
    kept = [t for t in parsed if t.date < cutoff]
    return kept, len(parsed) - len(kept)


router = APIRouter(prefix="/api/ingest", tags=["ingest"])


def _shown_name(txn: Transaction, cats) -> str | None:
    """The category, or the suggestion followed by "?"."""
    if txn.label_state == "confirmed":
        return name_of(cats, txn.category_id)
    suggestion = name_of(cats, txn.suggested_category_id)
    return f"{suggestion}?" if suggestion else None


@router.post("/statement", response_model=IngestResult)
async def ingest_statement(
    file: UploadFile = File(...),
    source: str | None = Form(default=None),
    session: AsyncSession = Depends(get_session),
) -> IngestResult:
    """Upload a PDF statement (Amex, Chase or Barclaycard), parse it, check for duplicates.

    The `source` field is optional — if omitted, the source is auto-detected from the PDF.
    """
    pdf_bytes = await file.read()

    if source:
        if source not in PARSERS:
            raise HTTPException(
                400, f"Unsupported source: {source}. Use 'amex', 'chase' or 'barclaycard'."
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
    parser = PARSERS[source]()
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
    new_rows: list[Transaction] = []
    for txn in dedup_result.new:
        db_txn = Transaction(
            statement_id=stmt.id,
            date=txn.date,
            description=txn.description,
            merchant=txn.merchant,
            amount=txn.amount,
            is_credit=txn.is_credit,
            category_source="rule",
            dedup_hash=dedup_result.hash_of[id(txn)],
        )
        session.add(db_txn)
        new_rows.append(db_txn)

    await session.commit()
    # Label the new payments (and pair them with your other accounts).
    await relabel(session)
    cats, merchants, rules = await _lookups(session)

    # Build response
    new_previews = [
        TransactionPreview(
            date=t.date,
            description=t.description,
            merchant=t.merchant,
            amount=t.amount,
            is_credit=t.is_credit,
            category=_shown_name(row, cats),
            dedup_hash=dedup_result.hash_of[id(t)],
        )
        for t, row in zip(dedup_result.new, new_rows)
    ]

    dup_items = [
        DuplicateItem(
            existing=txn_out(existing_txn, cats, merchants, rules),
            incoming=TransactionPreview(
                date=incoming.date,
                description=incoming.description,
                merchant=incoming.merchant,
                amount=incoming.amount,
                is_credit=incoming.is_credit,
                category=None,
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
