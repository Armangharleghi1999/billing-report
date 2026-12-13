"""Rules with conditions (design §5), ordered by specificity, never by priority.

conditions = {
    "merchant_id": 12,                                   # merchant or payee
    "text": {"op": "contains" | "regex", "value": "..."},  # Advanced
    "amount": {"op": "eq" | "gt" | "lt" | "between", "value": "8.99", "value2": "20"},
    "accounts": ["account:3", "pdf:amex"],
    "direction": "out" | "in" | "either",
    "pin": True,        # Advanced: pinned above the others (when specificity gets it wrong)
}
actions = {
    "category_id": 7,
    "pot_id": 2,
    "split": [{"pot_id": 2, "percent": 50}, {"pot_id": 3, "percent": 50}],
    # or by category, each part going to its category's pot:
    # "split": [{"category_id": 15, "percent": 85}, {"category_id": 16, "percent": 15}],
}

Every rule needs a "who" (merchant/payee or text): no catch-alls by amount.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.rule import Rule

POINTS = {
    "merchant": 10,
    "amount_exact": 8,
    "amount_range": 4,
    "accounts": 3,
    "text": 2,
    "direction": 1,
    "pin": 100,  # a pinned rule beats any unpinned one
}


class RuleError(ValueError):
    pass


def _dec(value: object, what: str) -> Decimal:
    try:
        return Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise RuleError(f"{what} must be a number") from exc


def validate(conditions: dict, actions: dict) -> None:
    if not conditions.get("merchant_id") and not (conditions.get("text") or {}).get("value"):
        raise RuleError("A rule needs a merchant, payee or description condition")
    text = conditions.get("text")
    if text:
        if text.get("op") not in {"contains", "regex"}:
            raise RuleError("Description condition must be 'contains' or 'regex'")
        if text["op"] == "regex":
            try:
                re.compile(text["value"])
            except re.error as exc:
                raise RuleError(f"Pattern doesn't work: {exc}") from exc
    amount = conditions.get("amount")
    if amount:
        op = amount.get("op")
        if op not in {"eq", "gt", "lt", "between"}:
            raise RuleError("Amount must be exactly, over, under or between")
        low = _dec(amount.get("value"), "Amount")
        if op == "between" and _dec(amount.get("value2"), "Second amount") < low:
            raise RuleError("The second amount must be bigger than the first")
    if conditions.get("direction", "either") not in {"out", "in", "either"}:
        raise RuleError("Direction must be out, in or either")
    accounts = conditions.get("accounts")
    if accounts is not None and (not isinstance(accounts, list)
                                 or not all(isinstance(a, str) for a in accounts)):
        raise RuleError("Accounts must be a list")
    if "pin" in conditions and not isinstance(conditions["pin"], bool):
        raise RuleError("Pin must be true or false")
    if not any(actions.get(k) for k in ("category_id", "pot_id", "split")):
        raise RuleError("A rule must set a category, a pot or a split")
    split = actions.get("split")
    if split:
        if actions.get("pot_id"):
            raise RuleError("A rule sets a pot or a split, not both")
        for part in split:
            if bool(part.get("pot_id")) == bool(part.get("category_id")):
                raise RuleError("Each part of a split names a pot or a category")
        total = sum(_dec(part.get("percent"), "Percentage") for part in split)
        if total != 100:
            raise RuleError(f"Split percentages add up to {total}%, not 100%")


def specificity(conditions: dict) -> int:
    score = 0
    if conditions.get("merchant_id"):
        score += POINTS["merchant"]
    amount = conditions.get("amount")
    if amount:
        score += POINTS["amount_exact"] if amount.get("op") == "eq" else POINTS["amount_range"]
    if conditions.get("accounts"):
        score += POINTS["accounts"]
    if (conditions.get("text") or {}).get("value"):
        score += POINTS["text"]
    if conditions.get("direction") in {"out", "in"}:
        score += POINTS["direction"]
    if conditions.get("pin"):
        score += POINTS["pin"]
    return score


@dataclass(frozen=True)
class RuleContext:
    """What a rule can look at for one payment."""

    merchant_id: int | None
    text: str  # the raw description (and the provider's merchant field)
    amount: Decimal
    is_credit: bool
    account: str  # "account:<id>" or "pdf:<source>"


@dataclass
class CompiledRule:
    rule: Rule
    regex: re.Pattern[str] | None

    def matches(self, ctx: RuleContext) -> bool:
        c = self.rule.conditions
        if c.get("merchant_id") and c["merchant_id"] != ctx.merchant_id:
            return False
        direction = c.get("direction", "either")
        if direction == "out" and ctx.is_credit or direction == "in" and not ctx.is_credit:
            return False
        if c.get("accounts") and ctx.account not in c["accounts"]:
            return False
        amount = c.get("amount")
        if amount:
            value = Decimal(str(amount["value"]))
            op = amount["op"]
            if op == "eq" and ctx.amount != value:
                return False
            if op == "gt" and not ctx.amount > value:
                return False
            if op == "lt" and not ctx.amount < value:
                return False
            if op == "between" and not value <= ctx.amount <= Decimal(str(amount["value2"])):
                return False
        return self.regex is None or bool(self.regex.search(ctx.text))


def _compile_text(conditions: dict) -> re.Pattern[str] | None:
    text = conditions.get("text")
    if not text or not text.get("value"):
        return None
    pattern = text["value"] if text["op"] == "regex" else re.escape(text["value"])
    return re.compile(pattern, re.IGNORECASE)


class RuleSet:
    """Enabled rules, most specific first; on a tie the newest wins."""

    def __init__(self, rules: list[Rule]) -> None:
        ordered = sorted(rules, key=lambda r: (-(r.specificity or 0), -(r.id or 0)))
        self.rules = [CompiledRule(r, _compile_text(r.conditions)) for r in ordered]

    def first_match(self, ctx: RuleContext) -> Rule | None:
        for compiled in self.rules:
            if compiled.matches(ctx):
                return compiled.rule
        return None

    def overlaps(self, new: Rule, contexts: list[RuleContext]) -> dict[int, int]:
        """For the editor's warning: {other rule id: payments where `new` wins over it}."""
        new_compiled = CompiledRule(new, _compile_text(new.conditions))
        out: dict[int, int] = {}
        for ctx in contexts:
            if not new_compiled.matches(ctx):
                continue
            for other in self.rules:
                if other.rule.id != new.id and other.matches(ctx):
                    out[other.rule.id] = out.get(other.rule.id, 0) + 1
                    break
        return out

    @classmethod
    async def load(cls, session: AsyncSession) -> RuleSet:
        rules = (await session.execute(select(Rule).where(Rule.enabled.is_(True)))).scalars()
        return cls(list(rules))


def make_rule(conditions: dict, actions: dict, created_from: str, note: str | None = None) -> Rule:
    validate(conditions, actions)
    return Rule(
        conditions=conditions,
        actions=actions,
        specificity=specificity(conditions),
        created_from=created_from,
        note=note,
        enabled=True,
        match_count=0,
    )
