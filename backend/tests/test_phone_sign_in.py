"""Signing in on the phone app: the browser hands it a code, and the code becomes a token.

Alex and Sam have an account each. Made-up people only.
"""

from __future__ import annotations

import base64
import hashlib

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.accounts import phone_codes, rate_limit
from app.accounts.models import PhoneToken
from app.main import app as pots_app
from tests.test_account_databases import two  # noqa: F401  (fixture)
from tests.test_account_page import browsers  # noqa: F401  (fixture)

VERIFIER = "a-made-up-secret-that-only-the-phone-app-knows-12345"
CHALLENGE = base64.urlsafe_b64encode(hashlib.sha256(VERIFIER.encode()).digest()).decode().rstrip("=")


async def _code(browser: AsyncClient, name: str = "Sam's phone") -> str:
    answer = await browser.post(
        "/api/account/phone-codes", json={"challenge": CHALLENGE, "name": name})
    assert answer.status_code == 200, answer.text
    return answer.json()["code"]


def _phone() -> AsyncClient:
    """The app: no cookie, and it never says which website it's from."""
    return AsyncClient(transport=ASGITransport(app=pots_app), base_url="http://test")


@pytest.mark.asyncio
async def test_a_code_from_the_browser_becomes_a_token_for_that_account(browsers, two) -> None:  # noqa: F811
    # Arrange
    _, _, sam = two
    code = await _code(browsers["Sam"])

    # Act
    async with _phone() as phone:
        answer = await phone.post("/api/auth/phone", json={"code": code, "verifier": VERIFIER})
        pots = await phone.get(
            "/api/app/pots", headers={"Authorization": f"Bearer {answer.json()['token']}"})

    # Assert
    listed = (await browsers["Sam"].get("/api/account/phones")).json()
    others = (await browsers["Alex"].get("/api/account/phones")).json()
    assert (answer.json()["name"], answer.json()["account"]) == ("Sam", sam.id)
    assert pots.status_code == 200
    assert [p["name"] for p in listed] == ["Sam's phone"] and others == []


@pytest.mark.asyncio
async def test_a_code_works_once(browsers) -> None:  # noqa: F811
    # Arrange
    code = await _code(browsers["Sam"])

    # Act
    async with _phone() as phone:
        first = await phone.post("/api/auth/phone", json={"code": code, "verifier": VERIFIER})
        second = await phone.post("/api/auth/phone", json={"code": code, "verifier": VERIFIER})

    # Assert
    assert (first.status_code, second.status_code) == (200, 410)


@pytest.mark.asyncio
async def test_a_stolen_code_is_no_use_without_the_phones_secret(browsers) -> None:  # noqa: F811
    # Arrange
    code = await _code(browsers["Sam"])

    # Act: the wrong secret uses the code up too, so it can't be guessed at
    async with _phone() as phone:
        thief = await phone.post("/api/auth/phone", json={"code": code, "verifier": "x" * 50})
        after = await phone.post("/api/auth/phone", json={"code": code, "verifier": VERIFIER})

    # Assert
    assert (thief.status_code, after.status_code) == (410, 410)


@pytest.mark.asyncio
async def test_a_code_stops_working_after_two_minutes(browsers, monkeypatch) -> None:  # noqa: F811
    # Arrange
    code = await _code(browsers["Sam"])
    later = phone_codes.time.monotonic() + 121
    monkeypatch.setattr(phone_codes.time, "monotonic", lambda: later)
    rate_limit.forget()

    # Act
    async with _phone() as phone:
        answer = await phone.post("/api/auth/phone", json={"code": code, "verifier": VERIFIER})

    # Assert
    assert answer.status_code == 410


@pytest.mark.asyncio
async def test_only_a_signed_in_browser_can_ask_for_a_code(browsers) -> None:  # noqa: F811
    # Arrange
    body = {"challenge": CHALLENGE, "name": "A phone"}

    # Act
    async with _phone() as phone:
        nobody = await phone.post("/api/account/phone-codes", json=body)
    nonsense = await browsers["Sam"].post(
        "/api/account/phone-codes", json={**body, "challenge": "short"})

    # Assert
    assert (nobody.status_code, nonsense.status_code) == (401, 422)


@pytest.mark.asyncio
async def test_signing_out_on_the_phone_stops_its_token(browsers, two) -> None:  # noqa: F811
    # Arrange: two phones on the same account
    tokens = []
    async with _phone() as phone:
        for name in ("Old phone", "New phone"):
            answer = await phone.post("/api/auth/phone", json={
                "code": await _code(browsers["Sam"], name), "verifier": VERIFIER})
            tokens.append({"Authorization": f"Bearer {answer.json()['token']}"})

        # Act
        left = await phone.delete("/api/app/this-phone", headers=tokens[0])
        old = await phone.get("/api/app/pots", headers=tokens[0])
        new = await phone.get("/api/app/pots", headers=tokens[1])

    # Assert
    dbs, *_ = two
    async with dbs.sign_in() as sign_in:
        revoked = dict((await sign_in.execute(select(PhoneToken.name, PhoneToken.revoked))).all())
    assert (left.status_code, old.status_code, new.status_code) == (204, 401, 200)
    assert revoked == {"Old phone": True, "New phone": False}


@pytest.mark.asyncio
async def test_a_browser_isnt_a_phone_to_sign_out(browsers) -> None:  # noqa: F811
    # Act
    answer = await browsers["Sam"].delete("/api/app/this-phone")

    # Assert
    assert answer.status_code == 400
