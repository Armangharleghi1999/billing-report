"""The data version open web pages watch to reload (GET /api/changes)."""

from __future__ import annotations

from datetime import date

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.sync import sync_all
from tests.test_edit_pots import _headers_and_pots, seeded  # noqa: F401  (fixture)
from tests.test_live_pots import FakeProvider, frozen_clock  # noqa: F401  (autouse fixture)


async def _version(client) -> str:
    return (await client.get("/api/changes")).json()["version"]


@pytest.mark.asyncio
async def test_a_change_from_another_device_moves_the_version(
    client, seeded: AsyncSession
) -> None:
    # Arrange
    headers, pots = await _headers_and_pots(client, seeded)
    before = await _version(client)

    # Act: the phone changes a budget
    await client.put(
        "/api/app/pots",
        json={"budgets": [{"pot_id": pots["Groceries"]["id"], "monthly_budget": "123"}]},
        headers=headers,
    )

    # Assert
    assert await _version(client) != before


@pytest.mark.asyncio
async def test_reading_or_a_refused_write_leaves_the_version(
    client, seeded: AsyncSession
) -> None:
    # Arrange
    headers, _ = await _headers_and_pots(client, seeded)
    before = await _version(client)

    # Act
    await client.get("/api/app/pots", headers=headers)
    refused = await client.put(
        "/api/app/pots", json={"budgets": [{"pot_id": 99999, "monthly_budget": "1"}]},
        headers=headers,
    )

    # Assert
    assert refused.status_code == 404
    assert await _version(client) == before


@pytest.mark.asyncio
async def test_a_bank_sync_with_new_payments_moves_the_version(
    client, seeded: AsyncSession
) -> None:
    # Arrange
    provider = FakeProvider()
    provider.add("t1", date(2026, 12, 14), "12.00", "CORNER CAFE")
    before = await _version(client)

    # Act
    await sync_all(seeded, provider=provider, trigger="test")
    after_new = await _version(client)
    await sync_all(seeded, provider=provider, trigger="test")  # nothing new

    # Assert
    assert after_new != before
    assert await _version(client) == after_new
