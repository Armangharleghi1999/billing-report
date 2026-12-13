"""Stage 3: transfers between your own accounts (design §3.4)."""

from datetime import date
from decimal import Decimal

from app.labelling.transfers import PairCandidate, find_pairs, is_own_name


def _c(id, day, is_credit, bank, txn_type, name, amount="250.00"):
    return PairCandidate(id, date(2026, 3, day), Decimal(amount), is_credit, bank, txn_type, name)


def test_own_transfer_between_banks_pairs_within_three_days() -> None:
    out = _c(1, 1, False, "chase", "transfer_out", "SAM TAYLOR")
    into = _c(2, 3, True, "barclays", "transfer_in", "SAM TAYLOR")
    assert find_pairs([out, into]) == {1: 2, 2: 1}


def test_card_repayment_pairs_whatever_the_names() -> None:
    out = _c(1, 1, False, "chase", "card_repayment", "AMERICAN EXP 1234")
    into = _c(2, 2, True, "amex", "card_repayment", "CARD REPAYMENT")
    assert find_pairs([out, into]) == {1: 2, 2: 1}


def test_money_passed_on_to_someone_else_does_not_pair() -> None:
    # A friend pays you £250 and you pay a different person £250 from another bank.
    out = _c(1, 1, False, "chase", "transfer_out", "J SMITH")
    into = _c(2, 1, True, "barclays", "transfer_in", "A N OTHER")
    assert find_pairs([out, into]) == {}


def test_same_bank_four_days_apart_or_card_purchase_does_not_pair() -> None:
    same_bank = [_c(1, 1, False, "chase", "transfer_out", "SAM TAYLOR"),
                 _c(2, 1, True, "chase", "transfer_in", "SAM TAYLOR")]
    too_late = [_c(1, 1, False, "chase", "transfer_out", "SAM TAYLOR"),
                _c(2, 5, True, "barclays", "transfer_in", "SAM TAYLOR")]
    purchase = [_c(1, 1, False, "chase", "card", "SAM TAYLOR"),
                _c(2, 1, True, "barclays", "transfer_in", "SAM TAYLOR")]
    assert find_pairs(same_bank) == find_pairs(too_late) == find_pairs(purchase) == {}


def test_each_payment_pairs_once_with_the_closest_date() -> None:
    out = _c(1, 5, False, "chase", "transfer_out", "SAM TAYLOR")
    far = _c(2, 2, True, "barclays", "transfer_in", "SAM TAYLOR")
    near = _c(3, 5, True, "barclays", "transfer_in", "SAM TAYLOR")
    assert find_pairs([out, far, near]) == {1: 3, 3: 1}


def test_own_name_matches_initials_order_and_titles() -> None:
    owners = ["Sam Taylor"]
    for payee in ("SAM TAYLOR", "S TAYLOR", "TAYLOR S", "MR SAM TAYLOR", "SAM J TAYLOR"):
        assert is_own_name(payee, owners), payee
    for payee in ("SAM SMITH", "J TAYLOR", "TAYLOR WIMPEY"):
        assert not is_own_name(payee, owners), payee


def test_linked_accounts_at_the_same_bank_pair_by_account_id() -> None:
    # Arrange: a current account paying the card at the same bank
    out = PairCandidate(1, date(2026, 3, 1), Decimal("500.00"), False, "barclays",
                        "transfer_out", "SAM TAYLOR", account_id=3)
    into = PairCandidate(2, date(2026, 3, 2), Decimal("500.00"), True, "barclays",
                         "card_repayment", "CARD REPAYMENT", account_id=4)
    same = PairCandidate(3, date(2026, 3, 2), Decimal("500.00"), True, "barclays",
                         "card_repayment", "CARD REPAYMENT", account_id=3)

    # Act
    pairs = find_pairs([out, into])
    within_one_account = find_pairs([out, same])

    # Assert
    assert pairs == {1: 2, 2: 1}
    assert within_one_account == {}
