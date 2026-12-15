"""Barclaycard PDF statements (rules v2 phase 6). Made-up statements only:
tests/pdf_builder.py lays the text out like the real two-column pages."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

from app.services.pdf_parser.barclaycard import BarclaycardParser, parse_lines, statement_date
from tests.pdf_builder import make_pdf

LEFT, AMOUNT, RIGHT = 52, 250, 330


def _statement() -> bytes:
    """A January statement: December lines, a repayment, a list that runs
    over into the right column, and notes in the right column."""
    first = [
        (48, 40, "Your Mastercard statement"),
        (48, 55, "barclaycard.co.uk/login"),
        (48, 200, "20 January 2027"),
        (48, 260, "Your new balance: £61.40"),
        (330, 260, "Stay safe this January"),
        (48, 800, "Page 1 of 2 // issued on 20 January 2027"),
    ]
    second = [
        (48, 45, "Your transactions"),
        (48, 80, "Your previous balance £30.00"),
        (48, 108, "Payments towards your account £30.00"),
        (LEFT, 128, "02 Jan Payment, Thank You"), (AMOUNT, 128, "£30.00"),
        (48, 150, "Transactions, interest and charges £61.40"),
        (48, 165, "How you've used your card £61.40"),
        (LEFT, 185, "19 Dec Corner Cafe, London e"), (AMOUNT, 185, "£3.20"),
        (LEFT, 200, "30 Dec Bread Co, Leeds e"), (AMOUNT, 200, "£12.00"),
        (LEFT, 215, "05 Jan Fresh Market Ltd, York"), (AMOUNT, 215, "£1,024.50"),
        (RIGHT, 40, "18 Jan Night Bus Co, London e"), (530, 40, "£2.70"),
        (RIGHT, 60, "If you do not pay off the full amount outstanding, we will"),
        (RIGHT, 75, "allocate your payment to the balance in a specific order."),
        (RIGHT, 215, "Your daily cash machine limit is £500.00"),
    ]
    return make_pdf([first, second])


def test_statement_lines_are_read_from_both_columns_in_order() -> None:
    # Arrange
    pdf = _statement()

    # Act
    txns = BarclaycardParser().parse(pdf)

    # Assert
    assert [(t.date, t.description, t.amount, t.is_credit) for t in txns] == [
        (date(2027, 1, 2), "Payment, Thank You", Decimal("30.00"), True),
        (date(2026, 12, 19), "Corner Cafe, London", Decimal("3.20"), False),
        (date(2026, 12, 30), "Bread Co, Leeds", Decimal("12.00"), False),
        (date(2027, 1, 5), "Fresh Market Ltd, York", Decimal("1024.50"), False),
        (date(2027, 1, 18), "Night Bus Co, London", Decimal("2.70"), False),
    ]
    assert txns[1].merchant == "CORNER CAFE"


def test_period_runs_from_a_month_back_or_the_earliest_line() -> None:
    # Arrange
    pdf = _statement()

    # Act
    start, end = BarclaycardParser().detect_period(pdf)

    # Assert: a month back is 21 Dec, but a line from 19 Dec is on it
    assert (start, end) == (date(2026, 12, 19), date(2027, 1, 20))


def test_minus_or_cr_marks_money_in_outside_the_payments_section() -> None:
    # Arrange
    lines = [
        "How you've used your card £10.00",
        "03 Mar Shoe Shop, Bath -£25.00",
        "04 Mar Shoe Shop, Bath £25.00 CR",
        "05 Mar Shoe Shop, Bath £25.00",
    ]

    # Act
    txns = parse_lines(lines, date(2027, 3, 18))

    # Assert
    assert [t.is_credit for t in txns] == [True, True, False]


def test_statement_date_prefers_the_issued_on_footer() -> None:
    assert statement_date("1 March 2020\nPage 1 of 4 // issued on 18 March 2027") == date(
        2027, 3, 18)
    assert statement_date("Mr A Sample\n18 March 2027\nAt a glance") == date(2027, 3, 18)
    assert statement_date("no date here") is None
