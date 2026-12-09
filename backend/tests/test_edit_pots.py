"""Edit pots: change every pot's monthly budget in one save."""

from __future__ import annotations

from decimal import Decimal

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.device_auth import create_device
from app.services.seed import apply_seed
from tests.test_live_pots import SEED, frozen_clock  # noqa: F401  (autouse fixture)


@pytest.fixture
async def seeded(db_session: AsyncSession) -> AsyncSession:
    await apply_seed(db_session, SEED)
    return db_session


async def _headers_and_pots(client, session: AsyncSession) -> tuple[dict, dict]:
    _, token = await create_device(session, "iPhone")
    await session.commit()
    headers = {"Authorization": f"Bearer {token}"}
    pots = (await client.get("/api/app/pots", headers=headers)).json()["pots"]
    return headers, {p["name"]: p for p in pots}


@pytest.mark.asyncio
async def test_edit_pots_saves_every_budget_and_the_total_follows(
    client, seeded: AsyncSession
) -> None:
    # Arrange
    headers, pots = await _headers_and_pots(client, seeded)
    new = {name: Decimal("100.00") + i for i, name in enumerate(pots)}

    # Act
    resp = await client.put(
        "/api/app/pots",
        json={"budgets": [
            {"pot_id": pots[name]["id"], "monthly_budget": str(value)}
            for name, value in new.items()
        ]},
        headers=headers,
    )

    # Assert
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert {p["name"]: Decimal(p["budget"]) for p in body["pots"]} == new
    assert Decimal(body["total_budget"]) == sum(new.values())
    again = (await client.get("/api/app/pots", headers=headers)).json()
    assert Decimal(again["total_budget"]) == sum(new.values())


@pytest.mark.asyncio
async def test_edit_pots_returns_the_month_being_viewed(client, seeded: AsyncSession) -> None:
    # Arrange
    headers, pots = await _headers_and_pots(client, seeded)
    first = next(iter(pots.values()))

    # Act
    resp = await client.put(
        "/api/app/pots?month=2026-01",
        json={"budgets": [{"pot_id": first["id"], "monthly_budget": "50"}]},
        headers=headers,
    )

    # Assert
    assert resp.status_code == 200, resp.text
    assert resp.json()["month"] == "2026-01"


@pytest.mark.asyncio
async def test_edit_pots_with_an_unknown_pot_changes_nothing(
    client, seeded: AsyncSession
) -> None:
    # Arrange
    headers, pots = await _headers_and_pots(client, seeded)
    first = next(iter(pots.values()))

    # Act
    resp = await client.put(
        "/api/app/pots",
        json={"budgets": [
            {"pot_id": first["id"], "monthly_budget": "1.00"},
            {"pot_id": 99999, "monthly_budget": "1.00"},
        ]},
        headers=headers,
    )

    # Assert
    assert resp.status_code == 404
    again = (await client.get("/api/app/pots", headers=headers)).json()["pots"]
    assert next(p for p in again if p["id"] == first["id"])["budget"] == first["budget"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "budgets",
    [
        [{"pot_id": 1, "monthly_budget": "-5"}],
        [{"pot_id": 1, "monthly_budget": "10"}, {"pot_id": 1, "monthly_budget": "20"}],
        [],
    ],
    ids=["negative", "duplicate pot", "empty"],
)
async def test_edit_pots_rejects_bad_input(client, seeded: AsyncSession, budgets) -> None:
    # Arrange
    headers, _ = await _headers_and_pots(client, seeded)

    # Act
    resp = await client.put("/api/app/pots", json={"budgets": budgets}, headers=headers)

    # Assert
    assert resp.status_code == 422
