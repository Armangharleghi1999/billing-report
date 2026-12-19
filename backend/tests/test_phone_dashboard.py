"""The Dashboard on the iPhone: the web Dashboard's figures behind a device token.
Made-up merchants and amounts only (Corner Cafe, a made-up salary)."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.statement import Statement
from tests.test_labelling_editor import _add, live  # noqa: F401  (fixture)
from tests.test_live_pots import frozen_clock  # noqa: F401  (autouse: today is 15 Dec 2026)
from tests.test_pot_items import _headers

RANGE = "start_date=2026-11-01&end_date=2026-12-31"


async def _coffee(live: AsyncSession) -> list:
    """Corner Cafe: £4 and £60 in November, £40 in December."""
    rows = await _add(live, [
        (date(2026, 11, 1), "CORNER CAFE LONDON", "4.00"),
        (date(2026, 11, 2), "CORNER CAFE LONDON", "60.00"),
        (date(2026, 12, 3), "CORNER CAFE LONDON", "40.00"),
    ])
    for t in rows:
        t.merchant = "Corner Cafe"  # what a statement's merchant column holds
    await live.commit()
    return rows


@pytest.mark.asyncio
async def test_the_phone_dashboard_gives_each_months_spending_in_and_out_and_top_merchants(
    client, live: AsyncSession
) -> None:
    # Arrange
    await _coffee(live)
    headers = await _headers(live)

    # Act
    resp = await client.get(f"/api/app/dashboard?{RANGE}", headers=headers)
    client.cookies.clear()  # only the token lets a phone in
    refused = await client.get(f"/api/app/dashboard?{RANGE}")

    # Assert
    assert resp.status_code == 200, resp.text
    body = resp.json()
    by_month = {(r["month"], r["category"]): Decimal(r["total"]) for r in body["monthly"]}
    assert by_month[("2026-11", "Coffee & snacks")] == Decimal("64.00")
    assert by_month[("2026-12", "Coffee & snacks")] == Decimal("40.00")
    assert [r["month"] for r in body["in_out"]] == ["2026-11", "2026-12"]
    assert body["merchants"][0]["count"] == 3
    assert Decimal(body["merchants"][0]["total"]) == Decimal("104.00")
    assert body["statements_range"] is None
    assert refused.status_code == 401


@pytest.mark.asyncio
async def test_the_phone_dashboard_offers_the_whole_months_both_cards_cover(
    client, live: AsyncSession
) -> None:
    # Arrange: Amex 10 Jan – 9 Jun, Chase 1 Feb – 20 Jul. Overlap 1 Feb – 9 Jun.
    live.add_all([
        Statement(source="amex", filename="a1.pdf", file_hash="a1",
                  period_start=date(2026, 1, 10), period_end=date(2026, 6, 9)),
        Statement(source="chase", filename="c1.pdf", file_hash="c1",
                  period_start=date(2026, 2, 1), period_end=date(2026, 7, 20)),
    ])
    await live.commit()
    headers = await _headers(live)

    # Act
    body = (await client.get("/api/app/dashboard", headers=headers)).json()

    # Assert: February is whole; June is not, so it ends with May.
    assert body["statements_range"] == {"start": "2026-02-01", "end": "2026-05-31"}


@pytest.mark.asyncio
async def test_the_phone_can_change_the_category_of_a_payment_in_a_months_cell(
    client, live: AsyncSession
) -> None:
    # Arrange
    await _coffee(live)
    headers = await _headers(live)

    # Act
    listed = (await client.get(
        "/api/app/dashboard/payments?category=Coffee%20%26%20snacks"
        "&start_date=2026-11-01&end_date=2026-11-30", headers=headers)).json()
    changed = await client.patch("/api/app/dashboard/payments", json=[
        {"id": listed[0]["id"], "category": "Eating out"},
    ], headers=headers)
    after = (await client.get(f"/api/app/dashboard?{RANGE}", headers=headers)).json()

    # Assert: biggest first, and only that one payment moved.
    assert [Decimal(p["amount"]) for p in listed] == [Decimal("60.00"), Decimal("4.00")]
    assert changed.status_code == 200, changed.text
    by_month = {(r["month"], r["category"]): Decimal(r["total"]) for r in after["monthly"]}
    assert by_month[("2026-11", "Eating out")] == Decimal("60.00")
    assert by_month[("2026-11", "Coffee & snacks")] == Decimal("4.00")


@pytest.mark.asyncio
async def test_the_phone_refuses_a_category_that_does_not_exist(
    client, live: AsyncSession
) -> None:
    # Arrange
    cafe, *_ = await _coffee(live)
    headers = await _headers(live)

    # Act
    resp = await client.patch("/api/app/dashboard/payments", json=[
        {"id": cafe.id, "category": "Not a category"},
    ], headers=headers)

    # Assert
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_the_phone_can_save_and_read_merchant_notes(
    client, live: AsyncSession
) -> None:
    # Arrange
    headers = await _headers(live)

    # Act
    saved = await client.post("/api/app/merchant-notes", json=[
        {"merchant": "Corner Cafe", "note": "Team coffee"},
    ], headers=headers)
    notes = (await client.get("/api/app/merchant-notes", headers=headers)).json()

    # Assert
    assert saved.status_code == 200, saved.text
    assert notes == {"Corner Cafe": "Team coffee"}


@pytest.mark.asyncio
async def test_the_phone_gets_a_categorys_payments_by_month_and_the_spending_flow(
    client, live: AsyncSession
) -> None:
    # Arrange
    await _coffee(live)
    headers = await _headers(live)

    # Act
    drill = (await client.get(
        f"/api/app/dashboard/drilldown?category=Coffee%20%26%20snacks&{RANGE}",
        headers=headers)).json()
    flow = (await client.get(f"/api/app/dashboard/flow?{RANGE}", headers=headers)).json()

    # Assert
    assert {(r["month"], Decimal(r["total"])) for r in drill} == {
        ("2026-11", Decimal("64.00")), ("2026-12", Decimal("40.00"))}
    coffee = next(c for c in flow["categories"] if c["name"] == "Coffee & snacks")
    assert Decimal(coffee["total"]) == Decimal("104.00")


@pytest.mark.asyncio
async def test_the_phone_can_label_every_payment_again(client, live: AsyncSession) -> None:
    # Arrange
    await _coffee(live)
    headers = await _headers(live)

    # Act
    resp = await client.post("/api/app/dashboard/recategorise", headers=headers)

    # Assert
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"updated": 0}
