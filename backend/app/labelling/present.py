"""How a stored label is shown: its category name, its suggestion, and why."""

from __future__ import annotations

from app.labelling.categories import CategoryIndex
from app.models.merchant import Merchant
from app.models.rule import Rule
from app.models.transaction import Transaction

# Spending that isn't confirmed is shown under this name in charts and budgets.
TO_REVIEW = "To review"
# Sorted by hand into pots (or by a rule's pot) without a category.
NO_CATEGORY = "No category"


def name_of(cats: CategoryIndex, category_id: int | None) -> str | None:
    cat = cats.by_id.get(category_id) if category_id is not None else None
    return cat.name if cat else None


def needs_review(txn: Transaction) -> bool:
    """Not confirmed, and you haven't put it in a pot or split it yourself."""
    return txn.label_state != "confirmed" and txn.pot_source not in ("manual", "split")


def why(txn: Transaction, merchant: Merchant | None, rule: Rule | None,
        cats: CategoryIndex) -> str:
    """One line for the "Why?" view."""
    who = merchant.display_name if merchant else "this merchant"
    source = txn.label_source
    if source == "manual":
        return "You set this payment's category"
    if source == "kept":
        return f"Kept as it was when you changed {who}'s usual category"
    if source == "transfer":
        return {
            "card_repayment": "A card repayment",
            "round_up": "A round-up into savings",
            "savings_move": "A move to or from your savings",
        }.get(txn.txn_type or "", "Matched with the same amount in your other account")
    if source == "rule":
        if rule is None:
            return "One of your rules"
        names = {merchant.id: merchant.display_name} if merchant else {}
        return "Your rule: " + describe_rule(rule, cats, names, {})
    if source == "merchant":
        return f"Your usual category for {who}"
    if source == "list":
        if merchant is not None and merchant.always_review:
            return f"{who} sells many kinds of things, so each payment is checked"
        return "A suggestion from the UK merchant list"
    if source == "similar":
        if txn.txn_type in ("interest", "cashback", "fee", "cash"):
            return f"A guess: the line looks like {txn.txn_type}"
        if merchant is not None and merchant.is_payee:
            return "A guess: a payment " + ("from" if txn.is_credit else "to") + " a person"
        return "A guess from similar merchants"
    if txn.pot_source in ("manual", "split"):
        return "You chose the pot"
    return "Nothing recognised it yet"


_AMOUNT_OPS = {"eq": "is exactly", "gt": "is over", "lt": "is under"}


def describe_rule(rule: Rule, cats: CategoryIndex, merchant_names: dict[int, str],
                  pot_names: dict[int, str], account_names: dict[str, str] | None = None) -> str:
    """"When A Flatmate pays you and the description has RENT: 80% Rent & mortgage, 20% Bills"."""
    c, a = rule.conditions or {}, rule.actions or {}
    when: list[str] = []
    who = merchant_names.get(c.get("merchant_id")) if c.get("merchant_id") else None
    direction = c.get("direction", "either")
    if who:
        when.append(f"{who} pays you" if direction == "in" else
                    f"you pay {who}" if direction == "out" else f"it's {who}")
    elif direction in ("in", "out"):
        when.append("money comes in" if direction == "in" else "money goes out")
    text = c.get("text") or {}
    if text.get("value"):
        verb = "matches" if text.get("op") == "regex" else "has"
        when.append(f"the description {verb} {text['value']}")
    amount = c.get("amount") or {}
    if amount.get("op") == "between":
        when.append(f"the amount is £{amount['value']}–£{amount['value2']}")
    elif amount.get("op"):
        when.append(f"the amount {_AMOUNT_OPS[amount['op']]} £{amount['value']}")
    if c.get("accounts"):
        names = account_names or {}
        when.append("it's on " + " or ".join(names.get(a, a) for a in c["accounts"]))

    def target(part: dict) -> str:
        if part.get("category_id"):
            return name_of(cats, part["category_id"]) or "a category"
        return pot_names.get(part.get("pot_id"), "a pot") + " pot"

    then: list[str] = []
    if a.get("split"):
        then.append(", ".join(f"{p['percent']}% {target(p)}" for p in a["split"]))
    else:
        if a.get("category_id"):
            then.append(name_of(cats, a["category_id"]) or "a category")
        if a.get("pot_id"):
            then.append(target({"pot_id": a["pot_id"]}))
    pinned = " (pinned above other rules)" if c.get("pin") else ""
    return "When " + " and ".join(when or ["it matches"]) + ": " + ", ".join(then) + pinned
