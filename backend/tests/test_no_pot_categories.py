"""Categories with money in them this month but no pot, so you can give them one.

Made-up data only. Pots: Food (Groceries, Coffee & snacks), Home (Household),
Everything else (default).
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.labelling.corrections import label_one
from tests.test_labelling_editor import _add, _cat, live  # noqa: F401  (fixture)
from tests.test_live_pots import frozen_clock  # noqa: F401  (autouse fixture: 15 Dec 2026)
from tests.test_pot_items import _headers


async def _confirm(session: AsyncSession, rows: list[tuple], key: str) -> None:
    for txn in await _add(session, rows):
        await label_one(session, txn, await _cat(session, key))
    await session.commit()


async def _december(client, session: AsyncSession) -> dict:
    headers = await _headers(session)
    return (await client.get("/api/app/pots?month=2026-12", headers=headers)).json()


@pytest.mark.asyncio
async def test_confirmed_money_in_whose_category_has_no_pot_is_listed_not_sent_to_review(
    client, live: AsyncSession
) -> None:
    # Arrange: two confirmed gifts from friends; Gifts & charity is in no pot
    await _confirm(live, [
        (date(2026, 12, 7), "FROM A FRIEND", "40.00", True),
        (date(2026, 12, 9), "FROM A FRIEND", "10.00", True),
    ], "gifts")

    # Act
    body = await _december(client, live)

    # Assert
    assert body["unallocated_count"] == 0
    assert body["categories_without_pot"] == [{
        "category_id": await _cat(live, "gifts"), "name": "Gifts & charity",
        "money_in": "50.00", "payments_in": 2, "money_out": "0", "payments_out": 0,
    }]


@pytest.mark.asyncio
async def test_confirmed_spending_whose_category_has_no_pot_is_listed_and_still_in_the_default_pot(
    client, live: AsyncSession
) -> None:
    # Arrange
    await _confirm(live, [(date(2026, 12, 3), "BIRTHDAY CARD SHOP", "12.00")], "gifts")

    # Act
    body = await _december(client, live)

    # Assert
    [gifts] = body["categories_without_pot"]
    assert (gifts["money_out"], gifts["payments_out"], gifts["money_in"]) == ("12.00", 1, "0")
    default = next(p for p in body["pots"] if p["is_default"])
    assert Decimal(default["spent"]) == Decimal("12.00")


@pytest.mark.asyncio
async def test_unconfirmed_money_in_waits_in_to_review_and_is_not_listed(
    client, live: AsyncSession
) -> None:
    # Arrange: money in nobody has labelled
    await _add(live, [(date(2026, 12, 4), "QZX TRANSFER", "25.00", True)])

    # Act
    body = await _december(client, live)

    # Assert
    assert (body["unallocated_count"], body["unallocated_income"]) == (1, "25.00")
    assert body["categories_without_pot"] == []


@pytest.mark.asyncio
async def test_a_category_given_a_pot_leaves_the_list_and_counts_in_that_pot(
    client, live: AsyncSession
) -> None:
    # Arrange
    await _confirm(live, [(date(2026, 12, 7), "FROM A FRIEND", "40.00", True)], "gifts")
    home = next(p for p in (await _december(client, live))["pots"] if p["name"] == "Home")

    # Act
    resp = await client.patch(f"/api/categories/{await _cat(live, 'gifts')}",
                              json={"pot_id": home["id"]})

    # Assert
    assert resp.status_code == 200, resp.text
    body = await _december(client, live)
    assert body["categories_without_pot"] == []
    home = next(p for p in body["pots"] if p["name"] == "Home")
    assert Decimal(home["income"]) == Decimal("40.00")


@pytest.mark.asyncio
async def test_money_sent_to_a_pot_by_hand_is_not_listed(client, live: AsyncSession) -> None:
    # Arrange: a confirmed gift you put in Home yourself
    [gift] = await _add(live, [(date(2026, 12, 7), "FROM A FRIEND", "40.00", True)])
    await label_one(live, gift, await _cat(live, "gifts"))
    home = next(p for p in (await _december(client, live))["pots"] if p["name"] == "Home")
    gift.pot_id, gift.pot_source = home["id"], "manual"
    await live.commit()

    # Act
    body = await _december(client, live)

    # Assert
    assert body["categories_without_pot"] == []


@pytest.mark.asyncio
async def test_the_part_of_a_rule_split_whose_category_has_no_pot_is_listed(
    client, live: AsyncSession
) -> None:
    # Arrange: a rule splits money in half to Groceries (Food), half to Gifts (no pot)
    from app.labelling.live import relabel
    from app.models.rule import Rule

    live.add(Rule(
        conditions={"text": {"op": "contains", "value": "SHARED POT"}},
        actions={"split": [
            {"category_id": await _cat(live, "groceries"), "percent": 50},
            {"category_id": await _cat(live, "gifts"), "percent": 50},
        ]},
        specificity=1,
    ))
    await live.commit()
    await _add(live, [(date(2026, 12, 5), "SHARED POT FROM A FRIEND", "30.00", True)])
    await relabel(live)

    # Act
    body = await _december(client, live)

    # Assert
    [gifts] = body["categories_without_pot"]
    assert (gifts["name"], gifts["money_in"], gifts["payments_in"]) == ("Gifts & charity", "15.00", 1)
    food = next(p for p in body["pots"] if p["name"] == "Food")
    assert Decimal(food["income"]) == Decimal("15.00")
    assert body["unallocated_count"] == 0
