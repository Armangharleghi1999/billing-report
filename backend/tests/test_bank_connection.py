"""Connecting a bank: the key is checked, kept locked, and only ever used for its own account.

Lunch Flow is a stand-in that knows two made-up keys.
"""

from __future__ import annotations

import logging
from functools import partial
from pathlib import Path

import httpx
import pytest
from sqlalchemy import select, text

from app.accounts.databases import Databases
from app.accounts.setup import open_all
from app.config import settings
from app.models.transaction import Transaction
from app.services import bank_connection
from app.services.lunchflow import LunchFlowClient, LunchFlowError
from app.services.scheduler import sync_every_account
from app.services.sync import sync_all
from tests.test_account_databases import two  # noqa: F401  (fixture)
from tests.test_account_page import browsers  # noqa: F401  (fixture)
from tests.test_live_pots import frozen_clock  # noqa: F401  (autouse)

ALEX_KEY, SAM_KEY = "alex-key-1234567890", "sam-key-0987654321"
SHOPS = {ALEX_KEY: "ALEXS BAKERY", SAM_KEY: "SAMS BOOKSHOP"}


@pytest.fixture(autouse=True)
def lunch_flow(monkeypatch: pytest.MonkeyPatch) -> dict[str, bool]:
    """Answers as Lunch Flow does. Set `down` to make it fail."""
    state = {"down": False}

    def answer(request: httpx.Request) -> httpx.Response:
        if state["down"]:
            raise httpx.ConnectError("no route")
        shop = SHOPS.get(request.headers["x-api-key"])
        if shop is None:
            return httpx.Response(401, json={"error": "Unauthorized", "message": "bad key"})
        if request.url.path.endswith("/accounts"):
            return httpx.Response(200, json={"accounts": [
                {"id": 1, "name": "Current", "institution_name": "Chase", "currency": "GBP"}]})
        if request.url.path.endswith("/transactions"):
            return httpx.Response(200, json={"transactions": [
                {"id": "t1", "date": "2026-12-14", "amount": -4.5, "description": shop}]})
        return httpx.Response(200, json={"balance": {"amount": 10}})

    monkeypatch.setattr(bank_connection, "LunchFlowClient",
                        partial(LunchFlowClient, transport=httpx.MockTransport(answer)))
    return state


async def _payments(dbs: Databases, account) -> list[str]:
    async with dbs.session(account) as session:
        return sorted((await session.execute(select(Transaction.description))).scalars())


@pytest.mark.asyncio
async def test_connecting_a_bank_saves_the_key_locked_and_fetches_payments(
    browsers, two  # noqa: F811
) -> None:
    # Arrange
    dbs, alex, _ = two

    # Act
    answer = await browsers["Alex"].put("/api/account/bank-connection", json={"key": ALEX_KEY})
    looked = await browsers["Alex"].get("/api/account/bank-connection")

    # Assert
    async with dbs.session(alex) as session:
        kept = str((await session.execute(text("select value from app_settings"))).all())
    assert answer.status_code == 200 and answer.json()["accounts"] == ["Chase Current"]
    assert looked.json()["connected"] is True and looked.json()["problem"] is None
    assert "ALEXS BAKERY" in await _payments(dbs, alex)
    for place in (answer.text, looked.text, kept):
        assert ALEX_KEY not in place


@pytest.mark.asyncio
async def test_a_key_lunch_flow_refuses_is_not_saved_or_repeated(browsers, lunch_flow) -> None:  # noqa: F811
    # Act
    refused = await browsers["Alex"].put("/api/account/bank-connection", json={"key": "wrong-key"})
    odd = await browsers["Alex"].put("/api/account/bank-connection", json={"key": "two\nlines"})
    lunch_flow["down"] = True
    down = await browsers["Alex"].put("/api/account/bank-connection", json={"key": ALEX_KEY})

    # Assert
    after = (await browsers["Alex"].get("/api/account/bank-connection")).json()
    assert (refused.status_code, odd.status_code, down.status_code) == (400, 400, 502)
    assert "wrong-key" not in refused.text and "two" not in odd.text
    assert after["connected"] is False


@pytest.mark.asyncio
async def test_only_the_owner_can_connect_a_bank_unless_its_opened_to_everyone(
    browsers, monkeypatch: pytest.MonkeyPatch  # noqa: F811
) -> None:
    # Arrange
    sam, body = browsers["Sam"], {"key": SAM_KEY}

    # Act
    closed = await sam.put("/api/account/bank-connection", json=body)
    closed_me = (await sam.get("/api/auth/me")).json()["person"]["can_connect_bank"]
    monkeypatch.setattr(settings, "LUNCHFLOW_FOR_EVERYONE", True)
    opened = await sam.put("/api/account/bank-connection", json=body)

    # Assert
    assert (closed.status_code, closed_me, opened.status_code) == (403, False, 200)


@pytest.mark.asyncio
async def test_a_key_isnt_saved_without_a_secret_to_lock_it_with(
    browsers, monkeypatch: pytest.MonkeyPatch  # noqa: F811
) -> None:
    # Arrange
    monkeypatch.setattr(settings, "SECRET_KEY", "change-me-in-production")

    # Act
    answer = await browsers["Alex"].put("/api/account/bank-connection", json={"key": ALEX_KEY})

    # Assert
    assert answer.status_code == 409
    assert (await browsers["Alex"].get("/api/account/bank-connection")).json()["can_save"] is False


@pytest.mark.asyncio
async def test_the_timer_gives_each_account_only_its_own_payments(
    two, caplog: pytest.LogCaptureFixture  # noqa: F811
) -> None:
    # Arrange
    dbs, alex, sam = two
    for account, key in ((alex, ALEX_KEY), (sam, SAM_KEY)):
        async with dbs.session(account) as session:
            await bank_connection.save_key(session, key)
            await session.commit()

    # Act
    with caplog.at_level(logging.INFO, logger="app"):
        await sync_every_account(dbs)

    # Assert: and the log says which accounts, but nothing about them
    assert await _payments(dbs, alex) == ["ALEXS BAKERY", "ALEXS SECRET SHOP"]
    assert await _payments(dbs, sam) == ["SAMS BOOKSHOP"]
    said = caplog.text
    assert alex.id in said and sam.id in said
    assert not any(word in said for word in ("BAKERY", "Chase", "4.5", ALEX_KEY, SAM_KEY))


@pytest.mark.asyncio
async def test_one_accounts_broken_connection_doesnt_stop_the_others(
    browsers, two, monkeypatch: pytest.MonkeyPatch  # noqa: F811
) -> None:
    # Arrange: Alex's key was locked with another secret
    dbs, alex, sam = two
    async with dbs.session(alex) as session:
        await bank_connection.save_key(session, ALEX_KEY)
        await session.commit()
    monkeypatch.setattr(settings, "SECRET_KEY", "a-different-secret")
    async with dbs.session(sam) as session:
        await bank_connection.save_key(session, SAM_KEY)
        await session.commit()

    # Act
    await sync_every_account(dbs)
    refreshed = await browsers["Alex"].post("/api/app/refresh")

    # Assert
    problem = (await browsers["Alex"].get("/api/account/bank-connection")).json()["problem"]
    assert await _payments(dbs, sam) == ["SAMS BOOKSHOP"]
    assert problem == "The saved key can't be read any more. Add it again."
    assert refreshed.json()["message"] == "Couldn't reach your bank connection"


@pytest.mark.asyncio
async def test_disconnecting_forgets_the_key_and_keeps_the_payments(browsers, two) -> None:  # noqa: F811
    # Arrange
    dbs, alex, _ = two
    await browsers["Alex"].put("/api/account/bank-connection", json={"key": ALEX_KEY})

    # Act
    answer = await browsers["Alex"].delete("/api/account/bank-connection")

    # Assert
    async with dbs.session(alex) as session:
        assert await bank_connection.provider_for(session) is None
    assert answer.json()["connected"] is False
    assert "ALEXS BAKERY" in await _payments(dbs, alex)


@pytest.mark.asyncio
async def test_the_key_in_env_moves_to_the_first_account_and_stays_gone_once_removed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Arrange: an install from before accounts
    monkeypatch.setattr(settings, "LUNCHFLOW_API_KEY", ALEX_KEY)
    dbs = Databases(tmp_path / "spending.db")

    # Act: start, then disconnect on the page, then start again with .env unchanged
    await open_all(dbs)
    [account] = await dbs.accounts()
    async with dbs.session(account) as session:
        moved = (await bank_connection.connection(session)) is not None
        await bank_connection.forget_key(session)
        await session.commit()
    await open_all(dbs)

    # Assert
    async with dbs.session(account) as session:
        assert moved and await bank_connection.provider_for(session) is None
    await dbs.close()


@pytest.mark.asyncio
async def test_the_key_in_env_still_works_without_a_secret_but_only_for_the_first_account(
    two, tmp_path: Path, monkeypatch: pytest.MonkeyPatch  # noqa: F811
) -> None:
    # Arrange: an old .env, which has a bank key and no SECRET_KEY
    monkeypatch.setattr(settings, "LUNCHFLOW_API_KEY", ALEX_KEY)
    monkeypatch.setattr(settings, "SECRET_KEY", "change-me-in-production")
    dbs = Databases(tmp_path / "old" / "spending.db")
    await open_all(dbs)
    [first] = await dbs.accounts()
    others, _, sam = two

    # Act
    async with dbs.session(first) as session:
        await sync_all(session)
    async with others.session(sam) as session:
        nothing = await sync_all(session)

    # Assert
    assert await _payments(dbs, first) == ["ALEXS BAKERY"]
    assert nothing == []
    await dbs.close()


@pytest.mark.asyncio
async def test_a_key_that_stops_working_is_reported_without_the_key(two) -> None:  # noqa: F811
    # Arrange
    dbs, alex, _ = two
    async with dbs.session(alex) as session:
        await bank_connection.save_key(session, "revoked-key-000")
        await session.commit()

        # Act
        with pytest.raises(LunchFlowError):
            await sync_all(session)
        problem = (await bank_connection.connection(session))["problem"]

    # Assert
    assert problem == "Lunch Flow no longer accepts this key. Add a new one."


def test_the_access_log_leaves_out_what_people_search_for() -> None:
    # Arrange
    from app.logs import WithoutQueries

    record = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '%s - "%s %s HTTP/%s" %d',
                               ("1.2.3.4:5", "GET", "/api/transactions?search=doctor", "1.1", 200),
                               None)

    # Act
    WithoutQueries().filter(record)

    # Assert
    assert record.getMessage() == '1.2.3.4:5 - "GET /api/transactions HTTP/1.1" 200'
