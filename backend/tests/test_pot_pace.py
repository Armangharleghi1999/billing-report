"""Whether a pot is ahead of the month, when part of it is paid upfront.

Rent, or a trip paid in full, lands early in the month; that isn't spending
running ahead. Made-up data only.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from tests.test_labelling_editor import _add, live  # noqa: F401  (fixture)
from tests.test_live_pots import frozen_clock  # noqa: F401  (autouse fixture: 15 Dec 2026)
from tests.test_pot_items import _headers


async def _food(client, session: AsyncSession) -> dict:
    """The Food pot (£300 a month) on 15 December."""
    headers = await _headers(session)
    pots = (await client.get("/api/app/pots?month=2026-12", headers=headers)).json()["pots"]
    return next(p for p in pots if p["name"] == "Food")


@pytest.mark.asyncio
async def test_a_big_payment_early_in_the_month_does_not_put_the_pot_ahead(
    client, live: AsyncSession
) -> None:
    # Arrange: £150 paid upfront on the 1st, then £40 of everyday spending
    await _add(live, [
        (date(2026, 12, 1), "CORNER CAFE LONDON", "150.00"),
        (date(2026, 12, 3), "CORNER CAFE LONDON", "40.00"),
    ])

    # Act
    food = await _food(client, live)

    # Assert: £40 of the other £150 is on pace halfway through the month
    assert food["status"] == "ok"
    assert Decimal(food["upfront"]) == Decimal("150.00")
    assert Decimal(food["net_spent"]) == Decimal("190.00")


@pytest.mark.asyncio
async def test_everyday_spending_that_runs_ahead_is_still_ahead(
    client, live: AsyncSession
) -> None:
    # Arrange: five £36 payments (each under a quarter of the budget) by the 15th
    await _add(live, [(date(2026, 12, d), "CORNER CAFE LONDON", "36.00") for d in range(1, 6)])

    # Act
    food = await _food(client, live)

    # Assert: £180 of £300 is more than halfway
    assert food["status"] == "ahead"
    assert Decimal(food["upfront"]) == Decimal("0")


@pytest.mark.asyncio
async def test_spending_on_top_of_an_upfront_payment_can_run_ahead(
    client, live: AsyncSession
) -> None:
    # Arrange: £150 upfront, then £100 more by the 15th: two thirds of the rest
    await _add(live, [
        (date(2026, 12, 1), "CORNER CAFE LONDON", "150.00"),
        (date(2026, 12, 2), "CORNER CAFE LONDON", "50.00"),
        (date(2026, 12, 4), "CORNER CAFE LONDON", "50.00"),
    ])

    # Act
    food = await _food(client, live)

    # Assert
    assert food["status"] == "ahead"
