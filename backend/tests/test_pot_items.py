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
