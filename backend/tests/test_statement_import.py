"""Statement upload: duplicates, overlap with live bank sync, clearing."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bank_account import BankAccount
from app.models.statement import Statement
from app.models.transaction import Transaction
from app.routers import ingest
from app.services.deduplication import check_duplicates, compute_dedup_hash
from app.services.pdf_parser.base import ParsedTransaction


def _fare(day: int) -> ParsedTransaction:
    return ParsedTransaction(date(2026, 4, day), "TFL TRAVEL CH", Decimal("3.10"))


async def _add_pdf_row(session: AsyncSession, stmt: Statement, t: ParsedTransaction) -> None:
    session.add(
        Transaction(
            statement_id=stmt.id,
            date=t.date,
            description=t.description,
            amount=t.amount,
            is_credit=t.is_credit,
            category="Transport",
            category_source="rule",
            dedup_hash=compute_dedup_hash(t.date, t.description, t.amount),
        )
    )


async def _statement(session: AsyncSession, source: str = "chase", name: str = "s.pdf") -> Statement:
    stmt = Statement(source=source, filename=name, file_hash=name)
    session.add(stmt)
    await session.flush()
    return stmt


@pytest.mark.asyncio
async def test_identical_payments_in_one_statement_are_all_new(db_session: AsyncSession) -> None:
    # Arrange: two fares, same day, same amount, same text
    parsed = [_fare(6), _fare(6), _fare(7)]

    # Act
    result = await check_duplicates(db_session, parsed)

    # Assert: nothing is lost
    assert len(result.new) == 3 and result.duplicates == []


@pytest.mark.asyncio
async def test_reimport_flags_each_copy_once(db_session: AsyncSession) -> None:
    # Arrange: one of the two identical fares is already stored
    stmt = await _statement(db_session)
    await _add_pdf_row(db_session, stmt, _fare(6))
    await db_session.commit()

    # Act
    result = await check_duplicates(db_session, [_fare(6), _fare(6)])

    # Assert: one matches the stored row, the other is new
    assert len(result.duplicates) == 1 and len(result.new) == 1


@pytest.mark.asyncio
async def test_chase_lines_covered_by_live_sync_are_skipped(db_session: AsyncSession) -> None:
    # Arrange: Lunch Flow has the Chase account from 8 Sep
    live = await _statement(db_session, "lunchflow", "live")
    account = BankAccount(
        provider="lunchflow", provider_account_id="1", name="Current",
        institution="Chase Bank", statement_id=live.id,
    )
    db_session.add(account)
    await db_session.flush()
    db_session.add(
        Transaction(
            statement_id=live.id, account_id=account.id, provider_txn_id="x",
            date=date(2026, 9, 8), description="TFL", amount=Decimal("3.10"),
            is_credit=False, status="booked",
        )
    )
    await db_session.commit()
    parsed = [
        ParsedTransaction(date(2026, 9, 7), "BEFORE", Decimal("1")),
        ParsedTransaction(date(2026, 9, 8), "AFTER", Decimal("2")),
    ]

    # Act
    kept, skipped = await ingest.drop_lines_covered_by_live_sync(db_session, "chase", parsed)

    # Assert
    assert [t.description for t in kept] == ["BEFORE"] and skipped == 1
    # Amex has no live link, so nothing is skipped
    kept, skipped = await ingest.drop_lines_covered_by_live_sync(db_session, "amex", parsed)
    assert len(kept) == 2 and skipped == 0


@pytest.mark.asyncio
async def test_amex_lines_covered_by_live_sync_are_skipped(db_session: AsyncSession) -> None:
    # Arrange: Lunch Flow has the Amex card from 12 Sep, named "American Express"
    live = await _statement(db_session, "lunchflow", "live")
    account = BankAccount(
        provider="lunchflow", provider_account_id="2", name="Platinum Cashback",
        institution="American Express", statement_id=live.id,
    )
    db_session.add(account)
    await db_session.flush()
    db_session.add(
        Transaction(
            statement_id=live.id, account_id=account.id, provider_txn_id="y",
            date=date(2026, 9, 12), description="TESCO", amount=Decimal("4.00"),
            is_credit=False, status="booked",
        )
    )
    await db_session.commit()
    parsed = [
        ParsedTransaction(date(2026, 9, 11), "BEFORE", Decimal("1")),
        ParsedTransaction(date(2026, 9, 12), "AFTER", Decimal("2")),
    ]

    # Act
    kept, skipped = await ingest.drop_lines_covered_by_live_sync(db_session, "amex", parsed)

    # Assert
    assert [t.description for t in kept] == ["BEFORE"] and skipped == 1


def test_barclaycard_statement_is_detected_and_not_taken_for_chase(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Arrange: Barclaycard text contains "PURCHASE", which contains "CHASE"
    monkeypatch.setattr(
        ingest, "_first_pages_text", lambda _b: "BARCLAYCARD STATEMENT CARD PURCHASE TESCO"
    )

    # Act / Assert
    assert ingest._detect_source(b"") == "barclaycard"


def test_barclays_current_account_statement_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    # Arrange: a current account statement, with a "Chase" payee on it
    monkeypatch.setattr(
        ingest, "_first_pages_text", lambda _b: "BARCLAYS BANK UK PLC TO A SAMPLE CHASE FT"
    )

    # Act / Assert
    with pytest.raises(HTTPException) as exc:
        ingest._detect_source(b"")
    assert "Barclays current account" in exc.value.detail


@pytest.mark.asyncio
async def test_barclaycard_upload_is_read_and_labelled(client, db_session: AsyncSession) -> None:
    # Arrange: a made-up Barclaycard statement
    from tests.test_barclaycard_parser import _statement

    # Act
    resp = await client.post("/api/ingest/statement", files={"file": ("bc.pdf", _statement())})

    # Assert
    assert resp.status_code == 200, resp.text
    assert resp.json()["detected_source"] == "barclaycard"
    assert resp.json()["new_count"] == 5
    rows = (await db_session.execute(select(Transaction).order_by(Transaction.date))).scalars().all()
    repayment = next(t for t in rows if t.is_credit)
    assert repayment.description == "Payment, Thank You"
    stmt = (await db_session.execute(select(Statement))).scalars().one()
    assert (stmt.source, stmt.period_start, stmt.period_end) == (
        "barclaycard", date(2026, 12, 19), date(2027, 1, 20))


@pytest.mark.asyncio
async def test_barclaycard_lines_covered_by_live_sync_are_skipped(db_session: AsyncSession) -> None:
    # Arrange: Lunch Flow has the card from 12 Sep, named "Barclaycard UK"
    live = await _statement(db_session, "lunchflow", "live")
    account = BankAccount(
        provider="lunchflow", provider_account_id="3", name="Account 1",
        institution="Barclaycard UK", statement_id=live.id,
    )
    db_session.add(account)
    await db_session.flush()
    db_session.add(
        Transaction(
            statement_id=live.id, account_id=account.id, provider_txn_id="z",
            date=date(2026, 9, 12), description="Corner Cafe, London", amount=Decimal("4.00"),
            is_credit=False, status="booked",
        )
    )
    await db_session.commit()
    parsed = [
        ParsedTransaction(date(2026, 9, 11), "BEFORE", Decimal("1")),
        ParsedTransaction(date(2026, 9, 12), "AFTER", Decimal("2")),
    ]

    # Act
    kept, skipped = await ingest.drop_lines_covered_by_live_sync(
        db_session, "barclaycard", parsed)

    # Assert
    assert [t.description for t in kept] == ["BEFORE"] and skipped == 1


@pytest.mark.asyncio
async def test_clear_all_keeps_live_bank_data(db_session: AsyncSession) -> None:
    # Arrange: one uploaded PDF and one live-sync pseudo statement, a row each
    pdf = await _statement(db_session, "chase", "pdf")
    live = await _statement(db_session, "lunchflow", "live")
    await _add_pdf_row(db_session, pdf, _fare(6))
    await _add_pdf_row(db_session, live, _fare(7))
    await db_session.commit()

    # Act
    result = await ingest.clear_all_data(session=db_session)

    # Assert: only the uploaded statement and its rows are gone
    assert result == {"deleted_statements": 1}
    sources = (await db_session.execute(select(Statement.source))).scalars().all()
    assert sources == ["lunchflow"]
    assert (await db_session.execute(select(func.count()).select_from(Transaction))).scalar() == 1


@pytest.mark.asyncio
async def test_upload_stores_identical_payments_and_recognises_reupload(
    client, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Arrange: a statement with two identical fares on one day
    lines = [_fare(6), _fare(6), _fare(7)]
    monkeypatch.setattr(ingest, "_detect_source", lambda _b: "chase")
    monkeypatch.setattr(ingest.ChaseParser, "parse", lambda self, _b: list(lines))
    monkeypatch.setattr(ingest.ChaseParser, "detect_period", lambda self, _b: (None, None))

    # Act: upload it, then upload a different file holding the same lines
    first = await client.post("/api/ingest/statement", files={"file": ("a.pdf", b"one")})
    again = await client.post("/api/ingest/statement", files={"file": ("b.pdf", b"two")})

    # Assert: all three stored once; on re-upload every copy is a duplicate
    assert first.status_code == 200, first.text
    assert first.json()["new_count"] == 3
    stored = (await db_session.execute(select(func.count()).select_from(Transaction))).scalar()
    assert stored == 3
    assert again.json()["new_count"] == 0 and again.json()["duplicate_count"] == 3
