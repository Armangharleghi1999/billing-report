"""Stage 1 cleaners, checked against the made-up lines in tests/fixtures/cleaning/."""

import json
from pathlib import Path

import pytest

from app.labelling.clean import IncomingTxn, bank_key, clean

FIXTURES = Path(__file__).parent / "fixtures" / "cleaning"


def _cases():
    for path in sorted(FIXTURES.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        for case in data["cases"]:
            yield pytest.param(
                data["source"], data["institution"], case,
                id=f"{path.stem}: {case['description']}",
            )


@pytest.mark.parametrize("source,institution,case", list(_cases()))
def test_fixture_line_cleans_to_expected_fields(source, institution, case) -> None:
    # Arrange
    txn = IncomingTxn(
        source=source,
        institution=institution,
        raw_description=case["description"],
        raw_merchant=case.get("merchant"),
        is_credit=case.get("is_credit", False),
    )

    # Act
    cleaned = clean(txn)

    # Assert
    got = {key: getattr(cleaned, key) for key in case["expect"]}
    assert got == case["expect"]


def test_amex_pdf_and_lunchflow_lines_give_the_same_name() -> None:
    # Arrange
    pdf = IncomingTxn("amex", "WM MORRISON STORE LONDON", is_credit=False)
    live = IncomingTxn("lunchflow", "WM MORRISON STORE       LONDON", is_credit=False,
                       institution="American Express")

    # Act / Assert
    assert clean(pdf).counterparty == clean(live).counterparty == "WM MORRISON STORE"


def test_bank_key_treats_pdf_and_aggregator_routes_as_one_bank() -> None:
    assert bank_key("amex", None) == bank_key("lunchflow", "American Express") == "amex"
    assert bank_key("chase", None) == bank_key("lunchflow", "Chase Bank") == "chase"
    assert bank_key("lunchflow", "Barclaycard UK") == "barclays"
