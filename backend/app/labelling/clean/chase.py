"""Chase UK: PDF statements and Lunch Flow.

Transfers read "To NAME - reference" / "From NAME - reference" (Lunch Flow's
two fields are joined into that shape when synced). Direct debits read
"NAME - reference" where the reference has digits. Card payments are the bare
merchant name, with no town.
"""

from __future__ import annotations

import re

from app.labelling.clean.common import (
    Cleaned,
    IncomingTxn,
    card,
    is_card_issuer,
    norm,
    savings_move,
    special_line,
    split_transfer,
    tidy_name,
    transfer,
)

_DD = re.compile(r"^(.+?)\s+-\s+(\S*\d.*)$")


def clean(txn: IncomingTxn) -> Cleaned:
    text = norm(txn.raw_description)
    merchant = norm(txn.raw_merchant)

    special = special_line(text, txn.is_credit)
    if special:
        return special
    saving = savings_move(text)
    if saving:
        return saving

    # Lunch Flow sends payroll and other bank credits as "Credit" with the
    # payer's reference in the merchant field.
    if text == "CREDIT" and txn.is_credit:
        return Cleaned("transfer_in", "CREDIT", reference=merchant or None)

    t = split_transfer(text)
    if t:
        return transfer(t[0], t[1], t[2], txn.is_credit)

    m = _DD.match(text)
    if m:
        name, ref = m.group(1).strip(), m.group(2).strip()
        if name == "STRIPE":
            # Stripe collects for many businesses; the reference says which,
            # so it names the merchant. "STRIPE" alone would merge your
            # landlord with every other business that uses Stripe.
            return Cleaned("direct_debit", tidy_name(ref) or ref, reference=ref, processor="stripe")
        name = tidy_name(name) or name
        if not txn.is_credit and is_card_issuer(name):
            return Cleaned("card_repayment", name, reference=ref)
        return Cleaned("refund" if txn.is_credit else "direct_debit", name, reference=ref)

    hint = merchant if merchant and merchant != text else None
    return card(text, txn.is_credit, hint=hint)
