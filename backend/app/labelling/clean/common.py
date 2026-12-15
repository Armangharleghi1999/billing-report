"""Shared types and helpers for the per-source cleaners (stage 1)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal

# What kind of movement a payment is. Set by the cleaner from the shape of
# the line, so later stages don't have to guess from category names.
TXN_TYPES = (
    "card",
    "direct_debit",
    "standing_order",
    "transfer_in",
    "transfer_out",
    "round_up",
    "savings_move",
    "card_repayment",
    "interest",
    "cashback",
    "fee",
    "cash",
    "refund",
    "unknown",
)

# Types whose counterparty is a person or account (a payee), not a business.
PAYEE_TYPES = frozenset({"transfer_in", "transfer_out", "standing_order"})


@dataclass(frozen=True)
class IncomingTxn:
    """A payment as a source gave it, before any cleaning."""

    source: str  # lunchflow | amex | chase | tap | ...
    raw_description: str
    is_credit: bool
    raw_merchant: str | None = None
    institution: str | None = None  # the bank behind an aggregator account
    amount: Decimal | None = None


@dataclass(frozen=True)
class Cleaned:
    txn_type: str
    counterparty: str
    reference: str | None = None
    processor: str | None = None
    # The provider's own merchant name when it differs; used only as a second
    # key for the merchant list (Amex via Lunch Flow sends tidy names).
    hint_name: str | None = None

    @property
    def is_payee(self) -> bool:
        return self.txn_type in PAYEE_TYPES


_WS = re.compile(r"\s+")


def norm(text: str | None) -> str:
    """Uppercase, straight apostrophes, single spaces."""
    if not text:
        return ""
    text = text.replace("’", "'").replace("‘", "'").replace("�", "'")
    return _WS.sub(" ", text).strip().upper()


# Payment processors wrapped around the real merchant. Each is stripped at
# most once, in this order, so "CKO*SUNDAY*SOMA" becomes "SOMA".
_PROCESSORS: tuple[tuple[str, re.Pattern[str]], ...] = tuple(
    (name, re.compile(pattern))
    for name, pattern in (
        ("sumup", r"^SUMUP\s*(?:A/C\s*)?\*\s*"),
        ("paypal", r"^PAYPAL\s*\*\s*"),
        ("dojo", r"^DOJO\s*\*\s*"),
        ("zettle", r"^(?:ZETTLE|IZ)\s*_?\s*\*\s*"),
        ("square", r"^SQ\s*\*\s*"),
        ("checkout", r"^CKO\s*\*\s*"),
        ("sunday", r"^SUNDAY\s*\*\s*"),
        ("dines", r"^DINES\s*\*\s*"),
        ("revolut", r"^REVOLUT\s*\*\s*"),
        ("stripe", r"^STRIPE\s*\*\s*"),
        ("worldpay", r"^WPY\s*\*\s*"),
        ("nayax", r"^(?:NAYAX(?:AU)?|NYA)\s*\*+\s*"),
        ("viva", r"^VIVA\s*\*\s*"),
        # Google's own products stay Google: GOOGLE*ONE is Google One.
        ("google", r"^GOOGLE\s*\*\s*(?!(?:ONE|PLAY|STORAGE|CLOUD|WORKSPACE|FI)\b)"),
        ("shopify", r"^SP\s+(?=[A-Z]{3,})"),
    )
)


# A line that is only the processor's name says nothing about the business.
PROCESSOR_NAMES = frozenset(
    {"SUMUP", "PAYPAL", "DOJO", "ZETTLE", "IZETTLE", "SQUARE", "SQ", "CHECKOUT", "CKO",
     "SUNDAY", "DINES", "REVOLUT", "STRIPE", "WORLDPAY", "WPY", "NAYAX", "VIVA", "GOOGLE",
     "SHOPIFY", "KLARNA", "CLEARPAY", "LAYBUY"}
)


def is_processor_only(name: str | None) -> bool:
    return norm(name) in PROCESSOR_NAMES


def strip_processor(name: str) -> tuple[str, str | None]:
    """Remove processor prefixes. Returns (name, first processor found)."""
    found: str | None = None
    for proc, rx in _PROCESSORS:
        stripped = rx.sub("", name, count=1)
        if stripped != name and stripped.strip():
            name = stripped.strip()
            found = found or proc
    return name, found


_ORDER_REF = re.compile(r"\*\S*\d\S*")  # AMZNMKTPLACE*B29BF3FI4
_UNDERSCORE_ID = re.compile(r"_\d+\b")  # HOUSEKEEP_5495457
_HAS_DIGIT = re.compile(r"\d")
# Account and reference numbers: any word with 6 or more digits in a row
_LONG_NUMBER = re.compile(r"(?<!\S)\S*\d{6,}\S*(?!\S)")
# Store or venue numbers in front: "1396 - CORNER CAFE", "DINES* 2742 BAR"
# (3+ digits, so names like "3 MOBILE" are left alone)
_STORE_PREFIX = re.compile(r"^(?:\d+\s*-\s*|\d{3,}\s+)(?=\S)")


def tidy_name(name: str) -> str:
    """Drop order references, store numbers and stray punctuation."""
    name = _ORDER_REF.sub("", name)
    name = _UNDERSCORE_ID.sub("", name)
    name = _LONG_NUMBER.sub("", name)
    name = _STORE_PREFIX.sub("", name.strip())
    name = name.replace("*", " ")
    tokens = name.split()
    # Trailing store numbers and codes: "TESCO STORE 6077 6077TE", "BOOTS 5614"
    while len(tokens) > 1 and _HAS_DIGIT.search(tokens[-1]):
        tokens.pop()
    while tokens and tokens[-1] in {"-", ",", "/", "&"}:
        tokens.pop()
    return " ".join(tokens).strip(" -,")


_HONORIFIC = re.compile(r"^(?:MR|MRS|MS|MISS|DR|MX)\.?\s+")


def strip_honorific(name: str) -> str:
    return _HONORIFIC.sub("", name)


# Card issuers: a transfer or direct debit to one of these is a card repayment.
_CARD_ISSUERS = re.compile(
    r"^(?:AMERICAN EXP(?:RESS)?|AMEX|BARCLAYCARD|B/CARD|CAPITAL ONE|MBNA|VANQUIS|AQUA CARD)\b"
)


def is_card_issuer(name: str) -> bool:
    return bool(_CARD_ISSUERS.match(name))


_CARD_PAYMENT_IN = re.compile(
    r"^(?:PAYMENT RECEIVED|PAYMENT,? THANK YOU|PAYMENT - THANK YOU|PAYMENT BY DIRECT DEBIT"
    r"|DIRECT DEBIT PAYMENT|PAYMENT THANK YOU)\b"
)


def is_card_payment_in(text: str) -> bool:
    """A card account's line for the repayment it received."""
    return bool(_CARD_PAYMENT_IN.match(text))


_TRANSFER = re.compile(r"^(TO|FROM)\s+(.+?)(?:\s+-\s+(.*))?$")


def split_transfer(text: str) -> tuple[str, str, str | None] | None:
    """'TO J SMITH - RENT' -> ('TO', 'J SMITH', 'RENT')."""
    m = _TRANSFER.match(text)
    if not m:
        return None
    direction, name, ref = m.group(1), m.group(2).strip(" -"), m.group(3)
    if not name:
        return None
    return direction, name, (ref.strip() or None) if ref else None


_SAVINGS = re.compile(r"\b(?:SAVER|SAVINGS POT|SAVINGS ACCOUNT|SAVINGS SPACE)\b")
_ROUND_UP = re.compile(r"^ROUND[- ]?UPS?\b")
_INTEREST = re.compile(r"^(?:INTEREST EARNED|INTEREST PAID|GROSS INTEREST|CREDIT INTEREST)\b")
_FEE = re.compile(
    r"\b(?:NON[- ]STERLING (?:TRANSACTION )?FEE|INTEREST CHARGED?|LATE PAYMENT FEE"
    r"|OVERDRAFT (?:FEE|INTEREST)|FOREIGN (?:EXCHANGE|TRANSACTION) FEE|MONTHLY FEE)\b"
)
_CASH = re.compile(r"^(?:CASH WITHDRAWAL|ATM\b|CASH MACHINE|CASHPOINT|LNK\b)")
_CASHBACK = re.compile(r"^(?:CASHBACK|CASH BACK|CASHBACK REBATE)\b")


def special_line(text: str, is_credit: bool) -> Cleaned | None:
    """Lines every source writes much the same way."""
    if _ROUND_UP.match(text):
        return Cleaned("round_up", "ROUND UP")
    if _INTEREST.match(text):
        return Cleaned("interest", "INTEREST")
    if _CASHBACK.match(text) and is_credit:
        return Cleaned("cashback", "CASHBACK")
    if _FEE.search(text) and not is_credit:
        return Cleaned("fee", text)
    if _CASH.match(text) and not is_credit:
        return Cleaned("cash", "CASH WITHDRAWAL")
    if is_credit and is_card_payment_in(text):
        return Cleaned("card_repayment", "CARD REPAYMENT")
    return None


def savings_move(text: str) -> Cleaned | None:
    """Moves to or from a savings pot at the same bank."""
    if not _SAVINGS.search(text):
        return None
    t = split_transfer(text)
    if t:
        return Cleaned("savings_move", t[1], reference=t[2])
    m = re.search(r"\bTO\s+(.+)$", text)
    return Cleaned("savings_move", m.group(1).strip() if m else text)


def transfer(direction: str, name: str, ref: str | None, is_credit: bool) -> Cleaned:
    name = strip_honorific(name)
    if not is_credit and is_card_issuer(name):
        return Cleaned("card_repayment", name, reference=ref)
    txn_type = "transfer_in" if direction == "FROM" or is_credit else "transfer_out"
    return Cleaned(txn_type, name, reference=ref)


def card(name: str, is_credit: bool, hint: str | None = None, processor: str | None = None,
         reference: str | None = None) -> Cleaned:
    """A card payment at a business (a refund when the money comes in)."""
    stripped, proc = strip_processor(name)
    counterparty = tidy_name(stripped) or tidy_name(name) or name
    hint_name = norm(hint) if hint else None
    if hint_name:
        hint_name = tidy_name(strip_processor(hint_name)[0]) or None
    if hint_name == counterparty:
        hint_name = None
    return Cleaned(
        "refund" if is_credit else "card",
        counterparty,
        reference=reference,
        processor=processor or proc,
        hint_name=hint_name,
    )
