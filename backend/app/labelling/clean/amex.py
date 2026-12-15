"""American Express: PDF statements and Lunch Flow.

Amex lines are a 23-character merchant field, then the town:
"WM MORRISON STORE       LONDON". Lunch Flow keeps the padding; the PDF
parser collapses it to one space, so there the last word is taken as the town.
Lunch Flow's own merchant field is often tidier ("SAINSBURYS") and is kept
as a hint for the merchant list.
"""

from __future__ import annotations

import re

from app.labelling.clean.common import Cleaned, IncomingTxn, card, norm, special_line

_PADDING = re.compile(r"\s{2,}")


def _name_part(raw: str) -> str:
    """The merchant part of an Amex line, without the town."""
    raw = raw.strip()
    parts = _PADDING.split(raw, maxsplit=1)
    if len(parts) == 2:
        return norm(parts[0])
    tokens = norm(raw).split()
    if len(tokens) >= 2:
        tokens = tokens[:-1]
    return " ".join(tokens)


def clean(txn: IncomingTxn) -> Cleaned:
    text = norm(txn.raw_description)
    special = special_line(text, txn.is_credit)
    if special:
        return special
    return card(_name_part(txn.raw_description), txn.is_credit, hint=txn.raw_merchant)
