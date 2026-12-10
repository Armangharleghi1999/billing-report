"""Customise allocation: split one payment across several pots."""

from __future__ import annotations

from decimal import Decimal

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.device_auth import create_device
from app.services.pots import compute_month
from app.services.seed import apply_seed
from app.services.sync import sync_all
from tests.test_live_pots import (
    SEED,
    TODAY,
    FakeProvider,
    _pot,
    frozen_clock,  # noqa: F401  (autouse fixture)
)


@pytest.fixture
async def seeded(db_session: AsyncSession) -> AsyncSession:
    await apply_seed(db_session, SEED)
    return db_session


async def _setup(client, session: AsyncSession, *txns: tuple) -> tuple[dict, dict]:
    """Sync the given (id, amount, description, credit) rows; return headers, pot ids."""
    _, token = await create_device(session, "iPhone")
    await session.commit()
    p = FakeProvider()
    for tid, amount, desc, credit in txns:
        p.add(tid, TODAY, amount, desc, credit=credit)
    await sync_all(session, provider=p, trigger="test")
    headers = {"Authorization": f"Bearer {token}"}
    pots = (await client.get("/api/app/pots", headers=headers)).json()["pots"]
    return headers, {x["name"]: x["id"] for x in pots}


async def _txn_id(client, headers: dict, description: str) -> int:
    items = (await client.get("/api/app/to-sort", headers=headers)).json()
    return next(i["id"] for i in items if i["description"] == description)


@pytest.mark.asyncio
async def test_money_in_split_across_two_pots(client, seeded: AsyncSession) -> None:
    # Arrange: a £100 Splitwise settle-up from a friend, waiting to be sorted
    headers, pots = await _setup(client, seeded, ("s1", "100.00", "From Sam - Splitwise", True))
    txn_id = await _txn_id(client, headers, "From Sam - Splitwise")

    # Act: £75 was for a meal out, £25 for groceries
    resp = await client.put(
        f"/api/app/transactions/{txn_id}/splits",
        json={"splits": [
            {"pot_id": pots["Eating out"], "amount": "75.00"},
            {"pot_id": pots["Groceries"], "amount": "25.00"},
        ]},
        headers=headers,
    )

    # Assert: each pot gets its part, and nothing is left to sort
    assert resp.status_code == 200, resp.text
    summary = await compute_month(seeded, TODAY.year, TODAY.month, TODAY)
    assert _pot(summary, "Eating out").income == Decimal("75.00")
    assert _pot(summary, "Groceries").income == Decimal("25.00")
    assert summary.unallocated_income == 0
    assert (await client.get("/api/app/to-sort", headers=headers)).json() == []


@pytest.mark.asyncio
async def test_spending_split_shows_its_part_in_each_pot(client, seeded: AsyncSession) -> None:
    # Arrange: £90 paid to a friend for a shared shop and a meal out
    headers, pots = await _setup(client, seeded, ("s2", "90.00", "To Sam - Splitwise", False))
    txn_id = await _txn_id(client, headers, "To Sam - Splitwise")
    await client.put(
        f"/api/app/transactions/{txn_id}/splits",
        json={"splits": [
            {"pot_id": pots["Groceries"], "amount": "60.00"},
            {"pot_id": pots["Eating out"], "amount": "30.00"},
        ]},
        headers=headers,
    )

    # Act
    eating = (await client.get(f"/api/app/pots/{pots['Eating out']}/items", headers=headers)).json()
    summary = await compute_month(seeded, TODAY.year, TODAY.month, TODAY)

    # Assert: the payment is listed in Eating out with that pot's part of it
    assert [(i["id"], Decimal(i["pot_amount"])) for i in eating] == [(txn_id, Decimal("30.00"))]
    assert _pot(summary, "Groceries").spent == Decimal("60.00")
    assert _pot(summary, "Eating out").spent == Decimal("30.00")
    assert _pot(summary, "Everything else").spent == 0


@pytest.mark.asyncio
async def test_split_must_add_up_to_the_payment(client, seeded: AsyncSession) -> None:
    # Arrange
    headers, pots = await _setup(client, seeded, ("s3", "100.00", "From Sam - Splitwise", True))
    txn_id = await _txn_id(client, headers, "From Sam - Splitwise")

    # Act: £70 + £20 leaves £10 unaccounted for
    resp = await client.put(
        f"/api/app/transactions/{txn_id}/splits",
        json={"splits": [
            {"pot_id": pots["Eating out"], "amount": "70.00"},
            {"pot_id": pots["Groceries"], "amount": "20.00"},
        ]},
        headers=headers,
    )

    # Assert
    assert resp.status_code == 422
    assert "90.00" in resp.json()["detail"] and "100.00" in resp.json()["detail"]


@pytest.mark.asyncio
async def test_moving_a_split_payment_to_one_pot_removes_the_split(
    client, seeded: AsyncSession
) -> None:
    # Arrange: a split payment
    headers, pots = await _setup(client, seeded, ("s4", "100.00", "From Sam - Splitwise", True))
    txn_id = await _txn_id(client, headers, "From Sam - Splitwise")
    await client.put(
        f"/api/app/transactions/{txn_id}/splits",
        json={"splits": [
            {"pot_id": pots["Eating out"], "amount": "50.00"},
            {"pot_id": pots["Groceries"], "amount": "50.00"},
        ]},
        headers=headers,
    )

    # Act: move the whole payment to Groceries instead
    resp = await client.put(
        f"/api/app/transactions/{txn_id}/pot", json={"pot_id": pots["Groceries"]}, headers=headers
    )

    # Assert
    assert resp.status_code == 200 and resp.json()["splits"] == []
    summary = await compute_month(seeded, TODAY.year, TODAY.month, TODAY)
    assert _pot(summary, "Groceries").income == Decimal("100.00")
    assert _pot(summary, "Eating out").income == 0


@pytest.mark.asyncio
async def test_removing_a_split_sends_the_payment_back_to_sort(
    client, seeded: AsyncSession
) -> None:
    # Arrange
    headers, pots = await _setup(client, seeded, ("s5", "100.00", "From Sam - Splitwise", True))
    txn_id = await _txn_id(client, headers, "From Sam - Splitwise")
    await client.put(
        f"/api/app/transactions/{txn_id}/splits",
        json={"splits": [
            {"pot_id": pots["Eating out"], "amount": "40.00"},
            {"pot_id": pots["Groceries"], "amount": "60.00"},
        ]},
        headers=headers,
    )

    # Act
    resp = await client.delete(f"/api/app/transactions/{txn_id}/splits", headers=headers)

    # Assert
    assert resp.status_code == 204
    to_sort = (await client.get("/api/app/to-sort", headers=headers)).json()
    assert [i["id"] for i in to_sort] == [txn_id]


@pytest.mark.asyncio
async def test_split_follows_a_pending_payment_once_it_is_booked(
    client, seeded: AsyncSession
) -> None:
    # Arrange: a pending £90 payment, split before the bank books it
    headers, pots = await _setup(client, seeded)
    p = FakeProvider()
    p.add("pend", TODAY, "90.00", "To Sam - Splitwise", pending=True)
    await sync_all(seeded, provider=p, trigger="test")
    txn_id = await _txn_id(client, headers, "To Sam - Splitwise")
    await client.put(
        f"/api/app/transactions/{txn_id}/splits",
        json={"splits": [
            {"pot_id": pots["Groceries"], "amount": "60.00"},
            {"pot_id": pots["Eating out"], "amount": "30.00"},
        ]},
        headers=headers,
    )

    # Act: the bank replaces the pending row with a booked one
    p.txns.clear()
    p.add("booked", TODAY, "90.00", "To Sam - Splitwise")
    await sync_all(seeded, provider=p, trigger="test")

    # Assert: the booked payment keeps the split
    summary = await compute_month(seeded, TODAY.year, TODAY.month, TODAY)
    assert _pot(summary, "Groceries").spent == Decimal("60.00")
    assert _pot(summary, "Eating out").spent == Decimal("30.00")
    assert _pot(summary, "Everything else").spent == 0
