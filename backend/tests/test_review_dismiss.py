"""To review › dismiss everything older than a date. Made-up data only."""

from __future__ import annotations

from datetime import date

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.labelling.live import relabel
from tests.test_labelling_editor import _add, live  # noqa: F401  (fixture)


async def _review(client) -> dict:
    return (await client.get("/api/labelling/review")).json()


def _descriptions(review: dict) -> set[str]:
    items = [i for g in review["groups"] for i in g["items"]] + review["each"] + review["money_in"]
    return {i["description"] for i in items}


async def _three_waiting(live: AsyncSession):
    """November: one the UK list recognises (a suggestion), one unknown.
    December: one unknown."""
    return await _add(live, [
        (date(2026, 11, 5), "TESCO STORES 1234", "12.00"),
        (date(2026, 11, 6), "ZQX WIDGETS LTD", "30.00"),
        (date(2026, 12, 2), "QVW GADGETS LTD", "8.00"),
    ])


@pytest.mark.asyncio
async def test_dismissing_older_confirms_guesses_and_hides_the_rest(
    client, live: AsyncSession
) -> None:
    # Arrange
    tesco, widgets, _ = await _three_waiting(live)
    assert tesco.suggested_category_id is not None and widgets.suggested_category_id is None

    # Act
    resp = await client.post("/api/labelling/review/dismiss", json={"before": "2026-12-01"})

    # Assert
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"confirmed": 1, "dismissed": 1}
    review = await _review(client)
    assert _descriptions(review) == {"QVW GADGETS LTD"}
    assert review["dismissed"] == 1
    await live.refresh(tesco)
    assert tesco.label_state == "confirmed"


@pytest.mark.asyncio
async def test_dismissed_payments_stay_dismissed_after_relabelling(
    client, live: AsyncSession
) -> None:
    # Arrange
    tesco, _, _ = await _three_waiting(live)
    await client.post("/api/labelling/review/dismiss", json={"before": "2026-12-01"})

    # Act
    await relabel(live)

    # Assert
    assert _descriptions(await _review(client)) == {"QVW GADGETS LTD"}
    await live.refresh(tesco)
    assert tesco.label_state == "confirmed"


@pytest.mark.asyncio
async def test_bring_back_returns_dismissed_payments_to_to_review(
    client, live: AsyncSession
) -> None:
    # Arrange
    await _three_waiting(live)
    await client.post("/api/labelling/review/dismiss", json={"before": "2026-12-01"})

    # Act
    resp = await client.post("/api/labelling/review/restore")

    # Assert
    assert resp.status_code == 200, resp.text
    review = await _review(client)
    assert _descriptions(review) == {"ZQX WIDGETS LTD", "QVW GADGETS LTD"}
    assert review["dismissed"] == 0
