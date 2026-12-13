"""Rules: validation, specificity order and matching (design §5)."""

from decimal import Decimal

import pytest

from app.labelling.engine import _split_by_percent
from app.labelling.rules import RuleContext, RuleError, RuleSet, make_rule, specificity


def _ctx(merchant_id=1, amount="8.99", is_credit=False, text="AMAZON PRIME", account="account:1"):
    return RuleContext(merchant_id, text, Decimal(amount), is_credit, account)


def _rule(rule_id: int, conditions: dict, actions: dict | None = None):
    rule = make_rule(conditions, actions or {"category_id": rule_id}, "editor")
    rule.id = rule_id
    return rule


def test_specificity_adds_points_for_each_condition() -> None:
    assert specificity({"merchant_id": 1}) == 10
    assert specificity({"merchant_id": 1, "amount": {"op": "eq", "value": "8.99"}}) == 18
    assert specificity({"merchant_id": 1, "amount": {"op": "gt", "value": "50"}}) == 14
    assert specificity({"text": {"op": "contains", "value": "X"}, "direction": "in",
                        "accounts": ["account:1"]}) == 6


def test_more_specific_rule_wins_over_newer_general_one() -> None:
    # Arrange: "Amazon, exactly £8.99 -> Subscriptions" is older than "Amazon -> Shopping"
    prime = _rule(1, {"merchant_id": 1, "amount": {"op": "eq", "value": "8.99"}})
    general = _rule(2, {"merchant_id": 1})
    rules = RuleSet([general, prime])

    # Act / Assert
    assert rules.first_match(_ctx(amount="8.99")) is prime
    assert rules.first_match(_ctx(amount="20.00")) is general


def test_newer_rule_wins_a_tie() -> None:
    older = _rule(1, {"merchant_id": 1})
    newer = _rule(2, {"merchant_id": 1})
    assert RuleSet([older, newer]).first_match(_ctx()) is newer


def test_amount_between_is_inclusive() -> None:
    rule = _rule(1, {"merchant_id": 1, "amount": {"op": "between", "value": "10", "value2": "20"}})
    rules = RuleSet([rule])
    assert rules.first_match(_ctx(amount="10.00")) is rule
    assert rules.first_match(_ctx(amount="20.00")) is rule
    assert rules.first_match(_ctx(amount="20.01")) is None


def test_direction_and_account_conditions_filter() -> None:
    rule = _rule(1, {"merchant_id": 1, "direction": "in", "accounts": ["account:2"]})
    rules = RuleSet([rule])
    assert rules.first_match(_ctx(is_credit=True, account="account:2")) is rule
    assert rules.first_match(_ctx(is_credit=False, account="account:2")) is None
    assert rules.first_match(_ctx(is_credit=True, account="account:1")) is None


def test_text_contains_is_literal_not_regex() -> None:
    rule = _rule(1, {"text": {"op": "contains", "value": "A.B"}})
    rules = RuleSet([rule])
    assert rules.first_match(_ctx(text="PAID A.B LTD")) is rule
    assert rules.first_match(_ctx(text="PAID AXB LTD")) is None


@pytest.mark.parametrize(
    "conditions,actions,message",
    [
        ({"amount": {"op": "eq", "value": "5"}}, {"category_id": 1}, "needs a merchant"),
        ({"merchant_id": 1}, {}, "must set"),
        ({"merchant_id": 1}, {"split": [{"pot_id": 1, "percent": 60}, {"pot_id": 2, "percent": 30}]},
         "add up to 90%"),
        ({"merchant_id": 1, "amount": {"op": "between", "value": "20", "value2": "10"}},
         {"category_id": 1}, "bigger"),
        ({"text": {"op": "regex", "value": "("}}, {"category_id": 1}, "doesn't work"),
    ],
)
def test_invalid_rule_is_refused_with_a_reason(conditions, actions, message) -> None:
    with pytest.raises(RuleError, match=message):
        make_rule(conditions, actions, "editor")


def test_split_by_percent_gives_rounding_to_last_part() -> None:
    parts = _split_by_percent(Decimal("10.00"), [
        {"pot_id": 1, "percent": 33}, {"pot_id": 2, "percent": 33}, {"pot_id": 3, "percent": 34},
    ])
    assert parts == [(1, Decimal("3.30")), (2, Decimal("3.30")), (3, Decimal("3.40"))]
    assert sum(a for _, a in parts) == Decimal("10.00")
