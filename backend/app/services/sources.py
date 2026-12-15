"""Which transactions count, when both statements and live bank sync exist.

Uploaded PDF statements (Amex, Chase, Barclaycard) and live bank sync (Lunch Flow) can
describe the same payments. For each bank, live sync is the record from the
first day it has data; before that, and for banks with no live link, the
statements are. Apple Pay taps count until the bank's own record
of the payment arrives: a matched bank row, or a statement covering the day.
"""

from __future__ import annotations

from datetime import date

from sqlalchemy import and_, func, not_, or_, select, true
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bank_account import BankAccount
from app.models.statement import Statement
from app.models.tap_event import TapEvent
from app.models.transaction import Transaction

# Statement sources that are uploaded PDFs (not live sync).
PDF_SOURCES = ("amex", "chase", "barclaycard")

# Names each statement bank goes by, in Apple Pay card names and in the
# institution Lunch Flow reports ("American Express", "Chase Bank").
BANK_NAMES = {
    "amex": ("amex", "american express"),
    "chase": ("chase",),
    "barclaycard": ("barclaycard",),
}


def bank_of_card(card_name: str | None) -> str | None:
    name = (card_name or "").lower()
    for bank, words in BANK_NAMES.items():
        if any(w in name for w in words):
            return bank
    return None


def is_bank_institution(bank: str):
    """SQL condition: this linked account belongs to the given statement bank."""
    return or_(*(BankAccount.institution.ilike(f"%{w}%") for w in BANK_NAMES[bank]))


async def first_live_day(session: AsyncSession, bank: str) -> date | None:
    """First day live sync has data for this bank, or None if not linked."""
    return (
        await session.execute(
            select(func.min(Transaction.date))
            .join(BankAccount, Transaction.account_id == BankAccount.id)
            .where(is_bank_institution(bank))
        )
    ).scalar()


async def not_replaced_by_live_sync(session: AsyncSession):
    """SQL condition for any query on transactions: leaves out statement lines
    from days a linked bank account already covers (they repeat its rows)."""
    replaced = []
    for bank in PDF_SOURCES:
        cutoff = await first_live_day(session, bank)
        if cutoff is not None:
            replaced.append(
                and_(
                    Transaction.statement_id.in_(
                        select(Statement.id).where(Statement.source == bank)
                    ),
                    Transaction.date >= cutoff,
                )
            )
    return not_(or_(*replaced)) if replaced else true()


def _in_dates(start: date, end: date):
    return and_(Transaction.date >= start, Transaction.date <= end)


async def countable_transactions(
    session: AsyncSession, start: date, end: date, pot_month: str | None = None
) -> list[Transaction]:
    """Live-synced rows, plus statement rows on days live sync doesn't cover.

    With `pot_month` ("2026-04", for a month's pots), payments moved to that
    month count wherever they were paid, and payments moved to another month
    don't count here.
    """
    pdf_rows = and_(Statement.source.in_(PDF_SOURCES), await not_replaced_by_live_sync(session))
    query = (
        select(Transaction)
        .join(Statement, Transaction.statement_id == Statement.id)
        .where(
            _in_dates(start, end) if pot_month is None else or_(
                Transaction.pot_month == pot_month,
                and_(_in_dates(start, end), Transaction.pot_month.is_(None)),
            ),
            or_(Transaction.account_id.is_not(None), pdf_rows),
        )
        .order_by(Transaction.date.desc(), Transaction.id.desc())
    )
    return list((await session.execute(query)).scalars().all())


async def statement_source_by_id(session: AsyncSession) -> dict[int, str]:
    return dict((await session.execute(select(Statement.id, Statement.source))).all())


async def countable_taps(session: AsyncSession, start: date, end: date) -> list[TapEvent]:
    """Live taps, minus those an uploaded statement now covers.

    Taps on a bank-linked card are matched to the bank's rows elsewhere
    (services/taps.py). A tap on an unlinked card (Amex) stops counting once a
    statement from that bank covers its date, since the statement holds the
    real payment.
    """
    taps = (
        (
            await session.execute(
                select(TapEvent)
                .where(
                    TapEvent.status == "live",
                    TapEvent.date >= start,
                    TapEvent.date <= end,
                )
                .order_by(TapEvent.occurred_at.desc())
            )
        )
        .scalars()
        .all()
    )
    periods = (
        await session.execute(
            select(Statement.source, Statement.period_start, Statement.period_end).where(
                Statement.source.in_(PDF_SOURCES),
                Statement.period_start.is_not(None),
                Statement.period_end.is_not(None),
            )
        )
    ).all()

    def covered(tap: TapEvent) -> bool:
        bank = bank_of_card(tap.card_name)
        return tap.account_id is None and any(
            src == bank and p_start <= tap.date <= p_end for src, p_start, p_end in periods
        )

    return [t for t in taps if not covered(t)]
