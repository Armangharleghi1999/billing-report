"""Fallback cleaner for banks without their own module, and Apple Pay taps."""

from __future__ import annotations

import re

from app.labelling.clean.common import (
    Cleaned,
    IncomingTxn,
    card,
    norm,
    savings_move,
    special_line,
    split_transfer,
    transfer,
)

_PADDING = re.compile(r"\s{2,}")


def clean(txn: IncomingTxn) -> Cleaned:
    text = norm(txn.raw_description)
    special = special_line(text, txn.is_credit)
    if special:
        return special
    saving = savings_move(text)
    if saving:
        return saving
    t = split_transfer(text)
    if t:
        return transfer(t[0], t[1], t[2], txn.is_credit)
    name = _PADDING.split(txn.raw_description.strip(), maxsplit=1)[0]
    name = norm(name).split(", ", 1)[0]
    return card(name, txn.is_credit, hint=txn.raw_merchant)


def clean_tap(txn: IncomingTxn) -> Cleaned:
    """Apple Pay merchant names are already clean; just normalise them."""
    return card(norm(txn.raw_description), txn.is_credit)
