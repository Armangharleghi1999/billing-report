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
        "/api/app/pots?month=2027-01",
        json={"budgets": [{"pot_id": first["id"], "monthly_budget": "50"}]},
        headers=headers,
    )

    # Assert
    assert resp.status_code == 200, resp.text
    assert resp.json()["month"] == "2027-01"


# -- Budgets by month (today is 15 Dec 2026 in these tests) --------------------


async def _budget(client, headers: dict, name: str, month: str | None = None) -> Decimal:
    url = "/api/app/pots" + (f"?month={month}" if month else "")
    pots = (await client.get(url, headers=headers)).json()["pots"]
    return Decimal(next(p for p in pots if p["name"] == name)["budget"])


async def _save(client, headers: dict, pot_id: int, amount: str, month: str | None = None):
    url = "/api/app/pots" + (f"?month={month}" if month else "")
    return await client.put(
        url, json={"budgets": [{"pot_id": pot_id, "monthly_budget": amount}]}, headers=headers
    )


@pytest.mark.asyncio
async def test_next_months_budget_leaves_this_month_alone_and_carries_on(
    client, seeded: AsyncSession
) -> None:
    # Arrange
    headers, pots = await _headers_and_pots(client, seeded)
    groceries = pots["Groceries"]["id"]

    # Act
    resp = await _save(client, headers, groceries, "365", month="2027-01")

    # Assert
    assert resp.status_code == 200, resp.text
    assert await _budget(client, headers, "Groceries") == Decimal("400")
    assert await _budget(client, headers, "Groceries", "2027-01") == Decimal("365")
    assert await _budget(client, headers, "Groceries", "2027-02") == Decimal("365")


@pytest.mark.asyncio
async def test_this_months_budget_leaves_past_months_alone(client, seeded: AsyncSession) -> None:
    # Arrange
    headers, pots = await _headers_and_pots(client, seeded)
    groceries = pots["Groceries"]["id"]

    # Act
    resp = await _save(client, headers, groceries, "210")

    # Assert
    assert resp.status_code == 200, resp.text
    assert await _budget(client, headers, "Groceries", "2026-11") == Decimal("400")
    assert await _budget(client, headers, "Groceries") == Decimal("210")
    assert await _budget(client, headers, "Groceries", "2027-01") == Decimal("210")


@pytest.mark.asyncio
async def test_this_months_budget_keeps_a_next_month_already_set(
    client, seeded: AsyncSession
) -> None:
    # Arrange
    headers, pots = await _headers_and_pots(client, seeded)
    groceries = pots["Groceries"]["id"]
    await _save(client, headers, groceries, "365", month="2027-01")

    # Act
    resp = await _save(client, headers, groceries, "210")

    # Assert
    assert resp.status_code == 200, resp.text
    assert await _budget(client, headers, "Groceries") == Decimal("210")
    assert await _budget(client, headers, "Groceries", "2027-01") == Decimal("365")


@pytest.mark.asyncio
async def test_saving_a_month_again_replaces_its_budget(client, seeded: AsyncSession) -> None:
    # Arrange
    headers, pots = await _headers_and_pots(client, seeded)
    groceries = pots["Groceries"]["id"]
    await _save(client, headers, groceries, "300", month="2027-01")

    # Act
    resp = await _save(client, headers, groceries, "365", month="2027-01")

    # Assert
    assert resp.status_code == 200, resp.text
    assert await _budget(client, headers, "Groceries", "2027-01") == Decimal("365")


@pytest.mark.asyncio
@pytest.mark.parametrize("month", ["2026-11", "2027-02"], ids=["past month", "two months ahead"])
async def test_budgets_cannot_be_saved_for_other_months(
    client, seeded: AsyncSession, month: str
) -> None:
    # Arrange
    headers, pots = await _headers_and_pots(client, seeded)
    groceries = pots["Groceries"]["id"]

    # Act
    resp = await _save(client, headers, groceries, "1", month=month)

    # Assert
    assert resp.status_code == 422
    for m in (None, "2026-11", "2027-02"):
        assert await _budget(client, headers, "Groceries", m) == Decimal("400")


@pytest.mark.asyncio
async def test_one_pot_budget_change_starts_this_month(client, seeded: AsyncSession) -> None:
    # Arrange
    headers, pots = await _headers_and_pots(client, seeded)
    groceries = pots["Groceries"]["id"]

    # Act
    resp = await client.put(
        f"/api/app/pots/{groceries}", json={"monthly_budget": "250"}, headers=headers
    )

    # Assert
    assert resp.status_code == 200, resp.text
    assert await _budget(client, headers, "Groceries") == Decimal("250")
    assert await _budget(client, headers, "Groceries", "2026-11") == Decimal("400")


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
