"""Barclays and Barclaycard via Lunch Flow.

Card payments read "Name, Town" (sometimes followed by more fields).
Bank movements read "NAME  REFERENCE CODE", with a two-space gap and a
Barclays transaction code at the end: BGC (credit), FT (faster payment),
DDR (direct debit), BBP (bill payment), SO/STO (standing order) and others.
"""

from __future__ import annotations

import re

from app.labelling.clean.common import (
    Cleaned,
    IncomingTxn,
    card,
    is_card_issuer,
    norm,
    special_line,
    strip_honorific,
    tidy_name,
    transfer,
)

_CODES = "BGC|FT|DDR|DD|BBP|BCC|SO|STO|FPI|FPO|TFR|CHG|CPT"
# The code can be followed by a cut-off "PAYMENT" ("... FIRST DDR PAYME").
_BANK_LINE = re.compile(rf"^(.+?)\s{{2,}}(.*?)\s*\b({_CODES})(?:\s+PAYM\w*)?$")
_BANK_LINE_SHORT = re.compile(rf"^(.+?)\s+({_CODES})$")


def _bank_line(raw: str) -> tuple[str, str | None, str] | None:
    raw = raw.strip().upper()
    m = _BANK_LINE.match(raw)
    if m:
        return norm(m.group(1)), norm(m.group(2)) or None, m.group(3)
    # Without the two-space gap, only trust a code on a line with no
    # "Name, Town" comma: "Fishmonger, Bishop's Sto" is a shop, not an STO.
    m = _BANK_LINE_SHORT.match(norm(raw))
    if m and ", " not in raw:
        return m.group(1), None, m.group(2)
    return None


def clean(txn: IncomingTxn) -> Cleaned:
    text = norm(txn.raw_description)
    special = special_line(text, txn.is_credit)
    if special:
        return special

    bank = _bank_line(txn.raw_description)
    if bank:
        name, ref, code = bank
        if code in {"DDR", "DD"}:
            name = tidy_name(name) or name
            if not txn.is_credit and is_card_issuer(name):
                return Cleaned("card_repayment", name, reference=ref)
            return Cleaned("refund" if txn.is_credit else "direct_debit", name, reference=ref)
        if code in {"SO", "STO"}:
            return Cleaned("standing_order", strip_honorific(name), reference=ref)
        if code == "CHG":
            return Cleaned("fee", name, reference=ref)
        if code in {"BCC", "CPT"}:
            return card(name, txn.is_credit, reference=ref)
        # BGC, FT, FPI, FPO, TFR, BBP: money moved to or from a person or account
        return transfer("FROM" if txn.is_credit else "TO", name, ref, txn.is_credit)

    # Card payment: "Name, Town[, more]"
    name = text.split(", ", 1)[0]
    return card(name, txn.is_credit, hint=txn.raw_merchant)
