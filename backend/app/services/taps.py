"""Apple Pay taps reported by an iOS Shortcuts 'Transaction' automation.

A tap counts against its pot the moment it arrives. If the card belongs to a
bank-linked account (e.g. your Chase debit card), the tap is replaced by the
bank's own transaction once the sync brings it in. Taps on cards with no
bank link (Amex, Barclaycard for now) stay as the record of that spending.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.bank_account import BankAccount
from app.models.tap_event import TapEvent
from app.models.transaction import Transaction
from app.services.categoriser import categorise
from app.services.clock import local_now, local_today, to_local_naive

_SYMBOLS = {"£": "GBP", "$": "USD", "€": "EUR", "¥": "JPY", "₹": "INR", "CHF": "CHF"}
_CODE = re.compile(r"\b([A-Z]{3})\b")


def parse_amount(raw: str | float | Decimal) -> tuple[Decimal, str]:
    """Parse what Shortcuts sends, e.g. '£12.50', '12.50', '€1.234,56', 'GBP 3'.

    Returns (positive amount, ISO currency code). Defaults to GBP.
    """
    if isinstance(raw, (int, float, Decimal)):
        return abs(Decimal(str(raw))).quantize(Decimal("0.01")), "GBP"
    text = str(raw).strip()
    currency = "GBP"
    for symbol, code in _SYMBOLS.items():
        if symbol in text:
            currency = code
            break
    else:
        m = _CODE.search(text.upper())
        if m:
            currency = m.group(1)
    digits = re.sub(r"[^0-9.,]", "", text)
    if not digits:
        raise ValueError(f"No amount in {raw!r}")
    # Decide which of . and , is the decimal separator: the last one wins when
    # it is followed by exactly two digits.
    last_dot, last_comma = digits.rfind("."), digits.rfind(",")
    if last_comma > last_dot and len(digits) - last_comma - 1 == 2:
        digits = digits.replace(".", "").replace(",", ".")
    else:
        digits = digits.replace(",", "")
    try:
        value = Decimal(digits)
    except InvalidOperation as exc:
        raise ValueError(f"Bad amount {raw!r}") from exc
    return value.quantize(Decimal("0.01")), currency


def _card_matches(card_name: str, patterns: str | None) -> bool:
    if not patterns:
        return False
    name = card_name.lower()
    return any(p.strip() and p.strip().lower() in name for p in patterns.split(","))


async def account_for_card(session: AsyncSession, card_name: str) -> BankAccount | None:
    accounts = (await session.execute(select(BankAccount))).scalars().all()
    for account in accounts:
        if _card_matches(card_name, account.wallet_card_names):
            return account
    return None


async def record_tap(
    session: AsyncSession,
    *,
    amount: str | float | Decimal,
    merchant: str,
    card: str,
    occurred_at: datetime | None = None,
) -> TapEvent:
    value, currency = parse_amount(amount)
    when = to_local_naive(occurred_at) if occurred_at else local_now()
    tap_date = when.date()
    category, _ = categorise(merchant, is_credit=False)
    account = await account_for_card(session, card)
    tap = TapEvent(
        occurred_at=when,
        date=tap_date,
        card_name=card.strip() or "Unknown card",
        merchant=merchant.strip() or "Unknown",
        amount=value,
        currency=currency,
        raw_amount=str(amount)[:64],
        category=category,
        account_id=account.id if account else None,
        status="live",
    )
    session.add(tap)
    await session.flush()
    if account is not None:
        await match_taps(session)
    return tap


async def match_taps(session: AsyncSession) -> int:
    """Link live taps on bank-linked cards to the bank's transactions.

    A match needs the same account, the same amount (GBP only) and a bank
    date between one day before and six days after the tap. Closest date
    wins. Unmatched taps older than TAP_MATCH_EXPIRY_DAYS expire.
    """
    taps = (
        (
            await session.execute(
                select(TapEvent)
                .where(TapEvent.status == "live", TapEvent.account_id.is_not(None))
                .order_by(TapEvent.occurred_at)
            )
        )
        .scalars()
        .all()
    )
    if not taps:
        return 0
    taken = set(
        (
            await session.execute(
                select(TapEvent.matched_transaction_id).where(
                    TapEvent.matched_transaction_id.is_not(None)
                )
            )
        )
        .scalars()
        .all()
    )
    today = local_today()
    matched = 0
    for tap in taps:
        candidates = []
        if tap.currency == "GBP":
            candidates = (
                (
                    await session.execute(
                        select(Transaction).where(
                            Transaction.account_id == tap.account_id,
                            Transaction.is_credit == False,
                            Transaction.amount
                            >= Decimal(tap.amount) - Decimal("0.005"),
                            Transaction.amount
                            <= Decimal(tap.amount) + Decimal("0.005"),
                            Transaction.date >= tap.date - timedelta(days=1),
                            Transaction.date <= tap.date + timedelta(days=6),
                        )
                    )
                )
                .scalars()
                .all()
            )
        candidates = [c for c in candidates if c.id not in taken]
        if candidates:
            best = min(candidates, key=lambda c: (abs((c.date - tap.date).days), c.id))
            tap.status = "matched"
            tap.matched_transaction_id = best.id
            taken.add(best.id)
            # Carry a pot the user chose on the tap over to the bank row.
            if tap.pot_id is not None and best.pot_source is None:
                best.pot_id = tap.pot_id
                best.pot_source = "manual"
            matched += 1
        elif (today - tap.date).days > settings.TAP_MATCH_EXPIRY_DAYS:
            tap.status = "expired"
    return matched
