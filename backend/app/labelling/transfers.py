"""Stage 3: spot money moving between your own accounts (design §3.4).

Structural evidence only, never the category name:
- a matched pair: money out of one account and the same amount into another
  within 3 days, where both lines look like transfers (not card purchases).
  The two accounts can be at the same bank (a Barclays current account
  paying a Barclaycard); without account ids, the banks must differ;
- card repayments, round-ups and savings moves, flagged by the cleaners;
- a payee with one of your own names: only *suggested* as internal, since a
  namesake's payment would otherwise vanish from spending.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from app.labelling.clean.common import norm, strip_honorific

PAIR_WINDOW_DAYS = 3
# Only lines that look like money moving between accounts can pair.
PAIRABLE_TYPES = frozenset({"transfer_in", "transfer_out", "standing_order", "card_repayment"})
# Cleaner types that are internal on their own, and the category they get.
INTERNAL_TYPES = {
    "card_repayment": "card_repayment",
    "round_up": "savings",
    "savings_move": "savings",
}


@dataclass(frozen=True)
class PairCandidate:
    id: int
    date: date
    amount: Decimal
    is_credit: bool
    bank: str
    txn_type: str
    counterparty: str = ""
    account_id: int | None = None  # None for PDF statements


def find_pairs(items: list[PairCandidate]) -> dict[int, int]:
    """Match money out with money in at another account: {txn id: partner id}.

    Each payment pairs at most once, with the closest date winning, then the
    lower id so results are stable.
    """
    outs = [i for i in items if not i.is_credit and i.txn_type in PAIRABLE_TYPES]
    ins = [i for i in items if i.is_credit and i.txn_type in PAIRABLE_TYPES]
    by_amount: dict[Decimal, list[PairCandidate]] = {}
    for i in ins:
        by_amount.setdefault(i.amount, []).append(i)

    options: list[tuple[int, int, int]] = []  # (days apart, out id, in id)
    for o in outs:
        for i in by_amount.get(o.amount, []):
            if not _different_accounts(o, i):
                continue
            gap = abs((i.date - o.date).days)
            if gap <= PAIR_WINDOW_DAYS and _same_owner(o, i):
                options.append((gap, o.id, i.id))
    options.sort()
    pairs: dict[int, int] = {}
    for _, out_id, in_id in options:
        if out_id in pairs or in_id in pairs:
            continue
        pairs[out_id] = in_id
        pairs[in_id] = out_id
    return pairs


def _different_accounts(a: PairCandidate, b: PairCandidate) -> bool:
    """Two linked accounts are told apart by id, even at the same bank. A PDF
    statement has no id, so it can only pair with a different bank."""
    if a.account_id is not None and b.account_id is not None:
        return a.account_id != b.account_id
    return a.bank != b.bank


def _same_owner(out: PairCandidate, into: PairCandidate) -> bool:
    """Both lines are between your accounts, not money passed on to someone else.

    A card repayment is always yours. Otherwise you are the recipient on the
    way out and the sender on the way in, so the two names share a word
    ("TO JANE DOE" and "JANE DOE CHASE BGC"); "TO A FRIEND" paired with
    "FROM ANOTHER FRIEND" for the same amount does not.
    """
    if "card_repayment" in (out.txn_type, into.txn_type):
        return True
    a = {t for t in _name_tokens(out.counterparty) if len(t) >= 3}
    b = {t for t in _name_tokens(into.counterparty) if len(t) >= 3}
    return bool(a & b)


def _name_tokens(name: str) -> list[str]:
    return strip_honorific(norm(name)).replace(".", " ").replace(",", " ").split()


def is_own_name(payee: str, owner_names: list[str]) -> bool:
    """Does a payee look like one of your own names?

    'JANE DOE' matches 'JANE DOE', 'MS JANE DOE', 'J DOE' and 'DOE J'.
    """
    tokens = set(_name_tokens(payee))
    for owner in owner_names:
        parts = _name_tokens(owner)
        if len(parts) < 2:
            continue
        first, last = parts[0], parts[-1]
        if last in tokens and (first in tokens or first[0] in tokens):
            return True
    return False
