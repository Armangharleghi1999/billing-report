import hashlib
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.transaction import Transaction
from app.services.pdf_parser.base import ParsedTransaction


def compute_dedup_hash(
    txn_date: date, description: str, amount: Decimal, copy: int = 1
) -> str:
    """SHA-256 of date|DESCRIPTION|amount — used to detect duplicates.

    Identical lines are real (two £3.10 fares on one day), and dedup_hash is
    unique in the database, so the 2nd, 3rd... copy in a statement gets
    "#2", "#3" appended. The first copy keeps the original hash.
    """
    raw = f"{txn_date.isoformat()}|{description.strip().upper()}|{amount}"
    if copy > 1:
        raw += f"#{copy}"
    return hashlib.sha256(raw.encode()).hexdigest()


def statement_hashes(parsed: list[ParsedTransaction]) -> list[str]:
    """Dedup hash for each line, numbering identical lines in order."""
    copies: dict[tuple, int] = {}
    hashes = []
    for t in parsed:
        key = (t.date, t.description.strip().upper(), t.amount)
        copies[key] = copies.get(key, 0) + 1
        hashes.append(compute_dedup_hash(t.date, t.description, t.amount, copies[key]))
    return hashes


@dataclass
class DeduplicationResult:
    new: list[ParsedTransaction]
    duplicates: list[tuple[Transaction, ParsedTransaction]]
    # dedup hash of every parsed line, by id(line), to store with new rows
    hash_of: dict[int, str] = field(default_factory=dict)


async def check_duplicates(
    session: AsyncSession,
    parsed: list[ParsedTransaction],
) -> DeduplicationResult:
    """Check a batch of parsed transactions against existing DB records.

    Returns new (safe to insert) and duplicate (need review) lists. Each copy
    of an identical line is matched on its own numbered hash, so re-importing
    a statement finds every copy and a first import keeps them all.
    """
    hashes = statement_hashes(parsed)

    stored: dict[str, Transaction] = {}
    if hashes:
        result = await session.execute(
            select(Transaction).where(Transaction.dedup_hash.in_(set(hashes)))
        )
        for existing_txn in result.scalars().all():
            stored[existing_txn.dedup_hash or ""] = existing_txn

    new_txns: list[ParsedTransaction] = []
    dups: list[tuple[Transaction, ParsedTransaction]] = []
    for h, txn in zip(hashes, parsed):
        if h in stored:
            dups.append((stored[h], txn))
        else:
            new_txns.append(txn)

    return DeduplicationResult(
        new=new_txns,
        duplicates=dups,
        hash_of={id(t): h for t, h in zip(parsed, hashes)},
    )
