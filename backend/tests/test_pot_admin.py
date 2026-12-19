"""Managing pots: add, rename, reorder, remove, categories and the default pot.
Made-up pots and merchants only (Food, Home, Everything else)."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.rule import Rule
from app.models.transaction_split import TransactionSplit
from tests.test_labelling_editor import _add, _cat, live  # noqa: F401  (fixture)
from tests.test_live_pots import frozen_clock  # noqa: F401  (autouse: today is 15 Dec 2026)
from tests.test_pot_items import _headers

DEC = "2026-12"


async def _pots(client, headers: dict, month: str = DEC) -> dict[str, dict]:
    body = (await client.get(f"/api/app/pots?month={month}", headers=headers)).json()
    return {p["name"]: p for p in body["pots"]}


async def _cafe(live: AsyncSession) -> None:
    """£40 of coffee (Food pot) in December."""
    await _add(live, [(date(2026, 12, 3), "CORNER CAFE LONDON", "40.00")])


@pytest.mark.asyncio
async def test_a_new_pot_takes_its_categories_and_budget_from_this_month(
    client, live: AsyncSession
) -> None:
    # Arrange
    await _cafe(live)
    headers = await _headers(live)

    # Act
    resp = await client.post("/api/app/pots", json={
        "name": " Coffee ", "monthly_budget": "60", "categories": ["Coffee & snacks"],
    }, headers=headers)

    # Assert
    assert resp.status_code == 201, resp.text
    pots = await _pots(client, headers)
    assert list(pots)[-1] == "Coffee"
    assert Decimal(pots["Coffee"]["budget"]) == Decimal("60")
    assert Decimal(pots["Coffee"]["spent"]) == Decimal("40.00")
    assert Decimal(pots["Food"]["spent"]) == Decimal("0")
    assert Decimal((await _pots(client, headers, "2026-11"))["Coffee"]["budget"]) == Decimal("0")


@pytest.mark.asyncio
@pytest.mark.parametrize("body", [
    {"name": "food"},
    {"name": "   "},
    {"name": "Fun", "categories": ["Salary"]},
    {"name": "Fun", "categories": ["Not a category"]},
], ids=["name taken", "blank name", "salary", "unknown category"])
async def test_a_pot_that_cant_be_made_is_refused(client, live: AsyncSession, body) -> None:
    # Arrange
    headers = await _headers(live)

    # Act
    resp = await client.post("/api/app/pots", json=body, headers=headers)

    # Assert
    assert resp.status_code in (409, 422)
    assert list(await _pots(client, headers)) == ["Food", "Home", "Everything else"]


@pytest.mark.asyncio
async def test_renaming_and_dropping_a_category_sends_its_spending_to_the_default_pot(
    client, live: AsyncSession
) -> None:
    # Arrange
    await _cafe(live)
    headers = await _headers(live)
    food = (await _pots(client, headers))["Food"]["id"]

    # Act: Food keeps Groceries only
    resp = await client.patch(f"/api/app/pots/{food}", json={
        "name": "Groceries", "categories": ["Groceries"],
    }, headers=headers)

    # Assert
    assert resp.status_code == 200, resp.text
    pots = await _pots(client, headers)
    assert Decimal(pots["Groceries"]["spent"]) == Decimal("0")
    assert Decimal(pots["Everything else"]["spent"]) == Decimal("40.00")


@pytest.mark.asyncio
async def test_making_a_pot_the_default_asks_before_replacing_the_current_one(
    client, live: AsyncSession
) -> None:
    # Arrange
    headers = await _headers(live)
    home = (await _pots(client, headers))["Home"]["id"]

    # Act
    asked = await client.patch(f"/api/app/pots/{home}", json={"make_default": True},
                               headers=headers)
    replaced = await client.patch(f"/api/app/pots/{home}",
                                  json={"make_default": True, "replace_default": True},
                                  headers=headers)

    # Assert
    assert asked.status_code == 409
    assert "Everything else is the default pot" in asked.json()["detail"]
    assert replaced.status_code == 200, replaced.text
    defaults = [n for n, p in (await _pots(client, headers)).items() if p["is_default"]]
    assert defaults == ["Home"]


@pytest.mark.asyncio
async def test_pots_can_be_put_in_a_new_order(client, live: AsyncSession) -> None:
    # Arrange
    headers = await _headers(live)
    ids = {n: p["id"] for n, p in (await _pots(client, headers)).items()}

    # Act
    resp = await client.put("/api/app/pot-order", json={"pot_ids": [
        ids["Everything else"], ids["Food"], ids["Home"],
    ]}, headers=headers)
    partial = await client.put("/api/app/pot-order", json={"pot_ids": [ids["Food"]]},
                               headers=headers)

    # Assert
    assert resp.status_code == 200, resp.text
    assert list(await _pots(client, headers)) == ["Everything else", "Food", "Home"]
    assert partial.status_code == 422


@pytest.mark.asyncio
async def test_the_default_pot_cant_be_removed(client, live: AsyncSession) -> None:
    # Arrange
    headers = await _headers(live)
    default = (await _pots(client, headers))["Everything else"]["id"]

    # Act
    resp = await client.delete(f"/api/app/pots/{default}", headers=headers)

    # Assert
    assert resp.status_code == 422
    assert "Everything else" in await _pots(client, headers)


@pytest.mark.asyncio
async def test_removing_a_pot_moves_everything_in_it_to_the_default_pot(
    client, live: AsyncSession
) -> None:
    # Arrange: Home holds a category, a payment put there by hand, half of a
    # split and a rule's pot
    headers = await _headers(live)
    ids = {n: p["id"] for n, p in (await _pots(client, headers)).items()}
    home, default = ids["Home"], ids["Everything else"]
    live.add(Rule(conditions={"text": {"op": "contains", "value": "DIY STORE"}},
                  actions={"pot_id": home}, specificity=1))
    await live.commit()
    moved, split, diy = await _add(live, [
        (date(2026, 12, 4), "CORNER CAFE LONDON", "10.00"),
        (date(2026, 12, 5), "CORNER CAFE LONDON", "30.00"),
        (date(2026, 12, 6), "DIY STORE LONDON", "25.00"),
    ])
    await client.put(f"/api/app/transactions/{moved.id}/pot", json={"pot_id": home},
                     headers=headers)
    await client.put(f"/api/app/transactions/{split.id}/splits", json={"splits": [
        {"pot_id": home, "amount": "20.00"}, {"pot_id": default, "amount": "10.00"},
    ]}, headers=headers)
    total_before = sum(Decimal(p["spent"]) for p in (await _pots(client, headers)).values())

    # Act
    resp = await client.delete(f"/api/app/pots/{home}", headers=headers)

    # Assert
    assert resp.status_code == 200, resp.text
    pots = await _pots(client, headers)
    assert "Home" not in pots
    assert sum(Decimal(p["spent"]) for p in pots.values()) == total_before
    parts = (await live.execute(
        select(TransactionSplit).where(TransactionSplit.transaction_id == split.id)
    )).scalars().all()
    assert [(p.pot_id, Decimal(p.amount)) for p in parts] == [(default, Decimal("30.00"))]
    rule = (await live.execute(select(Rule))).scalars().one()
    await live.refresh(rule)
    assert rule.actions == {"pot_id": default}
    await live.refresh(moved)
    assert moved.pot_id is None


@pytest.mark.asyncio
async def test_the_phone_can_save_a_rule_that_always_splits_a_merchant(
    client, live: AsyncSession
) -> None:
    # Arrange
    headers = await _headers(live)
    cafe, = await _add(live, [(date(2026, 12, 3), "CORNER CAFE LONDON", "40.00")])
    pots = await _pots(client, headers)
    food, home = pots["Food"]["id"], pots["Home"]["id"]
    body = {"conditions": {"merchant_id": cafe.merchant_id, "direction": "out"},
            "actions": {"split": [{"pot_id": food, "percent": 70},
                                  {"pot_id": home, "percent": 30}]}}

    # Act
    resp = await client.post("/api/app/rules", json=body, headers=headers)
    client.cookies.clear()  # only the token lets a phone in
    refused = await client.post("/api/app/rules", json=body)

    # Assert
    assert resp.status_code == 201, resp.text
    rule = (await live.execute(select(Rule))).scalars().one()
    assert rule.actions["split"] == [{"pot_id": food, "percent": 70},
                                     {"pot_id": home, "percent": 30}]
    assert refused.status_code == 401
