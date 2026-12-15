"""Stages 4-5: which category wins, and where the money goes (design §3.5-3.6)."""

from decimal import Decimal

from app.labelling.categories import SHIPPED, CategoryIndex
from app.labelling.engine import (
    CONFIRMED,
    SUGGESTED,
    UNKNOWN,
    Facts,
    Labeller,
    build_similar_index,
    choose_pot,
)
from app.labelling.merchant_list import MerchantList
from app.labelling.rules import RuleSet, make_rule
from app.models.category import Category
from app.models.merchant import Merchant

CATS = [Category(id=i, key=c.key, name=c.name, kind=c.kind) for i, c in enumerate(SHIPPED, 1)]
INDEX = CategoryIndex({c.id: c for c in CATS}, {c.key: c for c in CATS}, {c.name: c for c in CATS})
ID = {c.key: c.id for c in CATS}
LIST = MerchantList([
    {"id": "bigmart", "name": "BigMart", "category": "groceries", "aliases": ["BIGMART"]},
    {"id": "shopall", "name": "ShopAll", "category": "shopping", "aliases": ["SHOPALL"],
     "always_review": True},
])


def _merchant(id=1, name="Bread Co", **kw) -> Merchant:
    return Merchant(id=id, key=f"m:{name.upper()}", display_name=name,
                    is_payee=kw.pop("is_payee", False), always_review=kw.pop("always_review", False),
                    **kw)


def _facts(merchant: Merchant, **kw) -> Facts:
    base = {"id": 1, "is_credit": False, "amount": Decimal("8.99"), "txn_type": "card",
            "counterparty": merchant.display_name.upper(), "account": "account:1",
            "text": merchant.display_name.upper(), "merchant": merchant}
    base.update(kw)
    return Facts(**base)


def _labeller(rules=(), owner_names=(), merchants=()) -> Labeller:
    return Labeller(INDEX, RuleSet(list(rules)), LIST, list(owner_names),
                    build_similar_index(list(merchants)))


def _rule(id, conditions, actions):
    rule = make_rule(conditions, actions, "editor")
    rule.id = id
    return rule


def test_manual_label_beats_everything() -> None:
    m = _merchant(default_category_id=ID["groceries"])
    label = _labeller().label(_facts(m, manual_category_id=ID["gifts"], txn_type="card_repayment"))
    assert (label.state, label.source, label.category_id) == (CONFIRMED, "manual", ID["gifts"])


def test_structural_transfer_beats_rules_and_defaults() -> None:
    m = _merchant(default_category_id=ID["groceries"])
    rule = _rule(1, {"merchant_id": 1}, {"category_id": ID["shopping"]})
    label = _labeller([rule]).label(_facts(m, txn_type="round_up"))
    assert (label.source, label.category_id) == ("transfer", ID["savings"])
    paired = _labeller([rule]).label(_facts(m, txn_type="transfer_out", paired=True))
    assert (paired.source, paired.category_id) == ("transfer", ID["transfers"])


def test_rule_beats_merchant_default() -> None:
    m = _merchant(default_category_id=ID["groceries"])
    rule = _rule(1, {"merchant_id": 1, "amount": {"op": "eq", "value": "8.99"}},
                 {"category_id": ID["subscriptions"]})
    label = _labeller([rule]).label(_facts(m))
    assert (label.state, label.source, label.category_id) == (CONFIRMED, "rule", ID["subscriptions"])


def test_merchant_default_confirms_and_list_only_suggests() -> None:
    mine = _labeller().label(_facts(_merchant(default_category_id=ID["coffee_snacks"])))
    listed = _labeller().label(_facts(_merchant(name="BigMart", list_id="bigmart")))
    assert (mine.state, mine.category_id) == (CONFIRMED, ID["coffee_snacks"])
    assert (listed.state, listed.suggested_category_id) == (SUGGESTED, ID["groceries"])


def test_always_review_merchant_ignores_its_default_but_a_rule_confirms() -> None:
    # Arrange
    m = _merchant(name="ShopAll", list_id="shopall", always_review=True,
                  default_category_id=ID["shopping"])
    prime = _rule(1, {"merchant_id": 1, "amount": {"op": "eq", "value": "8.99"}},
                  {"category_id": ID["subscriptions"]})

    # Act
    order = _labeller().label(_facts(m, amount=Decimal("64.99")))
    with_rule = _labeller([prime]).label(_facts(m, amount=Decimal("8.99")))

    # Assert
    assert (order.state, order.source, order.suggested_category_id) == (SUGGESTED, "list", ID["shopping"])
    assert (with_rule.state, with_rule.category_id) == (CONFIRMED, ID["subscriptions"])


def test_refund_from_a_business_takes_its_spending_category() -> None:
    m = _merchant(default_category_id=ID["groceries"])
    label = _labeller().label(_facts(m, is_credit=True, txn_type="refund"))
    assert (label.state, label.category_id) == (CONFIRMED, ID["groceries"])


def test_payee_uses_separate_defaults_for_money_in_and_out() -> None:
    p = _merchant(name="J Smith", is_payee=True, default_category_id=ID["to_people"],
                  default_in_category_id=ID["from_people"])
    out = _labeller().label(_facts(p, txn_type="transfer_out"))
    into = _labeller().label(_facts(p, is_credit=True, txn_type="transfer_in"))
    assert out.category_id == ID["to_people"] and into.category_id == ID["from_people"]


def test_payee_out_default_never_confirms_money_in() -> None:
    p = _merchant(name="J Smith", is_payee=True, default_category_id=ID["to_people"])
    label = _labeller().label(_facts(p, is_credit=True, txn_type="transfer_in"))
    assert (label.state, label.suggested_category_id) == (SUGGESTED, ID["from_people"])


def test_own_name_is_only_suggested_as_internal() -> None:
    p = _merchant(name="Sam Taylor", is_payee=True)
    label = _labeller(owner_names=["Sam Taylor"]).label(_facts(p, txn_type="transfer_out"))
    assert (label.state, label.suggested_category_id) == (SUGGESTED, ID["transfers"])


def test_similar_first_word_suggests_when_unambiguous() -> None:
    known = _merchant(id=2, name="Gelato Roma Soho", default_category_id=ID["coffee_snacks"])
    new = _merchant(id=3, name="Gelato Roma Camden")
    label = _labeller(merchants=[known]).label(_facts(new))
    assert (label.state, label.suggested_category_id) == (SUGGESTED, ID["coffee_snacks"])


def test_nothing_known_is_unknown() -> None:
    label = _labeller().label(_facts(_merchant(name="Zzyzx Ltd")))
    assert (label.state, label.source, label.shown_category_id) == (UNKNOWN, None, None)


def test_income_category_never_applies_to_money_out() -> None:
    m = _merchant(default_category_id=ID["salary"])
    assert _labeller().label(_facts(m)).state == UNKNOWN


def test_pot_only_rule_sorts_the_payment_and_sets_its_pot() -> None:
    # Arrange: "J Smith, reference RENT -> Rent pot", like a converted income rule
    p = _merchant(name="J Smith", is_payee=True)
    rule = _rule(1, {"merchant_id": 1, "direction": "in", "text": {"op": "regex", "value": "RENT"}},
                 {"pot_id": 7})

    # Act
    label = _labeller([rule]).label(_facts(p, is_credit=True, txn_type="transfer_in",
                                           text="FROM J SMITH - RENT"))
    choice = choose_pot(amount=Decimal(500), is_credit=True, label=label, cats=INDEX,
                        pot_by_category={}, default_pot_id=9)

    # Assert
    assert (label.state, label.source) == (CONFIRMED, "rule")
    assert choice.parts == [(7, Decimal(500))]


def test_unconfirmed_spending_counts_in_default_pot_and_money_in_waits() -> None:
    m = _merchant(name="BigMart", list_id="bigmart")
    spend = _labeller().label(_facts(m))
    out = choose_pot(amount=Decimal(10), is_credit=False, label=spend, cats=INDEX,
                     pot_by_category={ID["groceries"]: 2}, default_pot_id=9)
    into = choose_pot(amount=Decimal(10), is_credit=True, label=spend, cats=INDEX,
                      pot_by_category={ID["groceries"]: 2}, default_pot_id=9)
    assert (out.parts, out.unconfirmed) == ([(9, Decimal(10))], True)
    assert (into.parts, into.unconfirmed) == ([(None, Decimal(10))], True)


def test_confirmed_spending_goes_to_its_category_pot_and_internal_to_none() -> None:
    groceries = _labeller().label(_facts(_merchant(default_category_id=ID["groceries"])))
    internal = _labeller().label(_facts(_merchant(), txn_type="card_repayment"))
    kw = {"amount": Decimal(10), "is_credit": False, "cats": INDEX,
          "pot_by_category": {ID["groceries"]: 2}, "default_pot_id": 9}
    assert choose_pot(label=groceries, **kw).parts == [(2, Decimal(10))]
    assert choose_pot(label=internal, **kw).kind == "internal"


def test_your_split_beats_everything_for_the_pot() -> None:
    label = _labeller().label(_facts(_merchant(default_category_id=ID["groceries"])))
    choice = choose_pot(amount=Decimal(10), is_credit=False, label=label, cats=INDEX,
                        pot_by_category={ID["groceries"]: 2}, default_pot_id=9,
                        splits=[(3, Decimal(6)), (4, Decimal(4))], manual_pot_id=5)
    assert choice.parts == [(3, Decimal(6)), (4, Decimal(4))]


def test_category_split_rule_labels_the_biggest_part_and_splits_pots() -> None:
    # Arrange: rent and bills paid back as one payment, 85% / 15%
    p = _merchant(name="J Smith", is_payee=True)
    rule = _rule(1, {"merchant_id": 1, "direction": "in"},
                 {"split": [{"category_id": ID["housing"], "percent": 85},
                            {"category_id": ID["bills"], "percent": 15}]})

    # Act
    label = _labeller([rule]).label(_facts(p, is_credit=True, txn_type="transfer_in"))
    choice = choose_pot(amount=Decimal(1000), is_credit=True, label=label, cats=INDEX,
                        pot_by_category={ID["housing"]: 1, ID["bills"]: 2}, default_pot_id=9)

    # Assert
    assert (label.state, label.category_id) == (CONFIRMED, ID["housing"])
    assert choice.parts == [(1, Decimal("850.00")), (2, Decimal("150.00"))]


def test_hidden_category_is_never_given_to_new_payments() -> None:
    # Arrange
    cats = [Category(id=c.id, key=c.key, name=c.name, kind=c.kind,
                     hidden=c.key == "education") for c in CATS]
    index = CategoryIndex({c.id: c for c in cats}, {c.key: c for c in cats},
                          {c.name: c for c in cats})
    labeller = Labeller(index, RuleSet([]), LIST, [], {})

    # Act
    label = labeller.label(_facts(_merchant(default_category_id=ID["education"])))

    # Assert
    assert label.state == UNKNOWN


def test_transfer_paired_with_a_card_repayment_is_a_card_repayment() -> None:
    # Arrange: the current account's side of paying off a card
    payee = _merchant(name="Sam Taylor", is_payee=True)

    # Act
    label = _labeller().label(_facts(payee, txn_type="transfer_out", paired=True,
                                     partner_type="card_repayment"))
    plain = _labeller().label(_facts(payee, txn_type="transfer_out", paired=True,
                                     partner_type="transfer_in"))

    # Assert
    assert label.category_id == ID["card_repayment"]
    assert plain.category_id == ID["transfers"]
