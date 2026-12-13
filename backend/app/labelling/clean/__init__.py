"""Stage 1: one cleaner per source.

Adding a bank or aggregator means adding one module and one fixture file
(tests/fixtures/cleaning/<name>.json) and a line in `_pick` below.
"""

from __future__ import annotations

from collections.abc import Callable

from app.labelling.clean import amex, barclays, chase, generic
from app.labelling.clean.common import (
    PAYEE_TYPES,
    TXN_TYPES,
    Cleaned,
    IncomingTxn,
)

__all__ = ["PAYEE_TYPES", "TXN_TYPES", "Cleaned", "IncomingTxn", "bank_key", "clean"]


def bank_key(source: str, institution: str | None) -> str:
    """Which bank a payment came from, whatever the route (PDF or aggregator).

    'amex' for both Amex PDFs and Amex via Lunch Flow, so the two resolve to
    the same merchants and aren't mistaken for transfers between accounts.
    """
    if source in {"amex", "chase"}:
        return source
    if source == "barclaycard":
        return "barclays"  # the same lines as Barclaycard via Lunch Flow
    inst = (institution or "").lower()
    if "american express" in inst or "amex" in inst:
        return "amex"
    if "barclay" in inst:
        return "barclays"
    if "chase" in inst:
        return "chase"
    if source == "tap":
        return "tap"
    return inst or source


def _pick(txn: IncomingTxn) -> Callable[[IncomingTxn], Cleaned]:
    if txn.source == "tap":
        return generic.clean_tap
    bank = bank_key(txn.source, txn.institution)
    return {"amex": amex.clean, "chase": chase.clean, "barclays": barclays.clean}.get(
        bank, generic.clean
    )


def clean(txn: IncomingTxn) -> Cleaned:
    return _pick(txn)(txn)
