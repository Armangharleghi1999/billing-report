"""The text that rules match for a stored payment."""

from __future__ import annotations

from app.models.transaction import Transaction


def categorisation_text(description: str, merchant: str | None) -> str:
    """What the rules match for a bank-synced transaction.

    The aggregator's merchant field can hold what the description lacks (a
    payroll reference for "Credit", a card merchant), so rules see both.
    """
    if merchant and merchant.upper() not in description.upper():
        return f"{merchant} | {description}"
    return description


def text_for(txn: Transaction) -> str:
    """Rule-matching text for a stored transaction.

    PDF imports match on the statement line alone, as they always have.
    """
    if txn.account_id is None:
        return txn.description
    return categorisation_text(txn.description, txn.merchant)
