"""A pot's list of payments (GET /api/app/pots/{id}/items). Made-up data only."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.labelling.live import relabel
from app.models.rule import Rule
from app.services.device_auth import create_device
from tests.test_labelling_editor import _add, _cat, live  # noqa: F401  (fixture)


async def _headers(session: AsyncSession) -> dict:
    _, token = await create_device(session, "Browser")
    await session.commit()
    return {"Authorization": f"Bearer {token}"}


async def _pot_id(client, headers: dict, name: str) -> int:
    pots = (await client.get("/api/app/pots?month=2026-11", headers=headers)).json()["pots"]
    return next(p["id"] for p in pots if p["name"] == name)


@pytest.mark.asyncio
async def test_a_payment_split_between_two_categories_of_one_pot_is_listed_once(
    client, live: AsyncSession
) -> None:
    # Arrange: a rule splits "SHARED SHOP" 85/15 between two categories that
    # are both in the Food pot.
    live.add(Rule(
        conditions={"text": {"op": "contains", "value": "SHARED SHOP"}},
        actions={"split": [
            {"category_id": await _cat(live, "groceries"), "percent": 85},
            {"category_id": await _cat(live, "coffee_snacks"), "percent": 15},
        ]},
        specificity=1,
    ))
    await live.commit()
    await _add(live, [(date(2026, 11, 5), "SHARED SHOP LONDON", "100.00")])
    await relabel(live)
    headers = await _headers(live)
    food = await _pot_id(client, headers, "Food")

    # Act
    items = (await client.get(f"/api/app/pots/{food}/items?month=2026-11", headers=headers)).json()

    # Assert
    shop = [i for i in items if i["description"] == "SHARED SHOP LONDON"]
    assert len(shop) == 1
    assert Decimal(shop[0]["pot_amount"]) == Decimal("100.00")


# -- Counting a payment in another month's pots ---------------------------------


async def _food(client, headers: dict, month: str) -> tuple[Decimal, list[str]]:
    """Food's net spending that month, and the payments it lists."""
    pots = (await client.get(f"/api/app/pots?month={month}", headers=headers)).json()["pots"]
    food = next(p for p in pots if p["name"] == "Food")
    items = (await client.get(f"/api/app/pots/{food['id']}/items?month={month}",
                              headers=headers)).json()
    return Decimal(food["net_spent"]), [i["description"] for i in items]


@pytest.mark.asyncio
async def test_a_payment_moved_to_another_month_counts_there_instead(
    client, live: AsyncSession
) -> None:
    # Arrange: a June payment for coffee for a friend, paid back and reconciled in April
    [dinner] = await _add(live, [(date(2026, 6, 10), "CORNER CAFE LONDON", "30.00")])
    headers = await _headers(live)

    # Act
    resp = await client.put(f"/api/app/transactions/{dinner.id}/month",
                            json={"month": "2026-04"}, headers=headers)

    # Assert
    assert resp.status_code == 200, resp.text
    assert resp.json()["pot_month"] == "2026-04"
    assert await _food(client, headers, "2026-04") == (Decimal("30.00"), ["CORNER CAFE LONDON"])
    assert await _food(client, headers, "2026-06") == (Decimal("0"), [])


@pytest.mark.asyncio
@pytest.mark.parametrize("back_to", [None, "2026-06"], ids=["null", "the paid month"])
async def test_moving_a_payment_back_to_its_own_month(
    client, live: AsyncSession, back_to: str | None
) -> None:
    # Arrange
    [dinner] = await _add(live, [(date(2026, 6, 10), "CORNER CAFE LONDON", "30.00")])
    headers = await _headers(live)
    await client.put(f"/api/app/transactions/{dinner.id}/month",
                     json={"month": "2026-04"}, headers=headers)

    # Act
    resp = await client.put(f"/api/app/transactions/{dinner.id}/month",
                            json={"month": back_to}, headers=headers)

    # Assert
    assert resp.status_code == 200, resp.text
    assert resp.json()["pot_month"] is None
    assert await _food(client, headers, "2026-06") == (Decimal("30.00"), ["CORNER CAFE LONDON"])
    assert await _food(client, headers, "2026-04") == (Decimal("0"), [])


@pytest.mark.asyncio
@pytest.mark.parametrize("month", ["2026-13", "April", "2026-4"])
async def test_moving_a_payment_to_a_month_that_isnt_one_is_refused(
    client, live: AsyncSession, month: str
) -> None:
    # Arrange
    [dinner] = await _add(live, [(date(2026, 6, 10), "CORNER CAFE LONDON", "30.00")])
    headers = await _headers(live)

    # Act
    resp = await client.put(f"/api/app/transactions/{dinner.id}/month",
                            json={"month": month}, headers=headers)

    # Assert
    assert resp.status_code == 422
