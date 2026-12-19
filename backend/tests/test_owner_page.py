"""The owner's page: invites, accounts and new-passkey links, and nothing about money."""

from __future__ import annotations

import pytest

from app.accounts.models import Person
from tests.soft_passkey import SoftPasskey
from tests.test_account_databases import two  # noqa: F401  (fixture)
from tests.test_account_page import browsers  # noqa: F401  (fixture)
from tests.test_live_pots import frozen_clock  # noqa: F401  (autouse)


async def _sign_up(browser, url: str, name: str):
    code = url.split("#")[1]
    options = await browser.post("/api/auth/sign-up/options", json={"code": code, "name": name})
    if options.status_code != 200:
        return options
    return await browser.post("/api/auth/sign-up", json={
        "code": code, "credential": SoftPasskey().make(options.json())})


@pytest.mark.asyncio
async def test_everyone_but_the_owner_is_kept_off_the_owners_page(browsers) -> None:  # noqa: F811
    # Arrange
    sam = browsers["Sam"]
    calls = [("GET", "/api/owner/invites"), ("POST", "/api/owner/invites"),
             ("DELETE", "/api/owner/invites/1"), ("GET", "/api/owner/accounts"),
             ("DELETE", "/api/owner/accounts/alex"),
             ("POST", "/api/owner/people/anyone/passkey-link")]

    # Act
    codes = [(await sam.request(method, path, json={})).status_code for method, path in calls]

    # Assert
    assert codes == [403] * len(calls)


@pytest.mark.asyncio
async def test_the_list_of_accounts_says_nothing_about_money(browsers) -> None:  # noqa: F811
    # Act
    answer = await browsers["Alex"].get("/api/owner/accounts")

    # Assert
    alex, sam = answer.json()
    assert set(alex) == {"id", "name", "people", "plan", "created_at", "last_active_at", "size",
                         "is_yours"}
    assert [p["name"] for p in sam["people"]] == ["Sam", "Robin"]
    assert (alex["is_yours"], sam["is_yours"]) == (True, False) and sam["size"] > 0
    assert "SECRET SHOP" not in answer.text and "12.34" not in answer.text


@pytest.mark.asyncio
async def test_an_invite_can_be_made_listed_and_cancelled(browsers) -> None:  # noqa: F811
    # Arrange
    alex = browsers["Alex"]

    # Act
    made = (await alex.post("/api/owner/invites", json={"note": "Jo from work"})).json()
    listed = await alex.get("/api/owner/invites")
    cancelled = await alex.delete(f"/api/owner/invites/{made['id']}")
    late = await _sign_up(browsers["Robin"], made["url"], "Jo")

    # Assert: the link is shown once, when it's made
    assert [(i["kind"], i["note"]) for i in listed.json()] == [("account", "Jo from work")]
    assert "#" not in listed.text
    assert (cancelled.status_code, late.status_code) == (204, 410)
    assert (await alex.get("/api/owner/invites")).json() == []


@pytest.mark.asyncio
async def test_someone_who_lost_their_passkey_gets_back_into_the_same_account(
    browsers, two  # noqa: F811
) -> None:
    # Arrange
    dbs, _, sam_account = two
    people = (await browsers["Alex"].get("/api/owner/accounts")).json()[1]["people"]
    sam = next(p for p in people if p["name"] == "Sam")
    browsers["Sam"].cookies.clear()

    # Act
    link = (await browsers["Alex"].post(f"/api/owner/people/{sam['id']}/passkey-link")).json()
    listed = (await browsers["Alex"].get("/api/owner/invites")).json()
    back = await _sign_up(browsers["Sam"], link["url"], "ignored")

    # Assert
    assert [(i["kind"], i["note"]) for i in listed] == [("passkey", "Sam")]
    assert back.status_code == 200 and back.json()["person"]["id"] == sam["id"]
    async with dbs.sign_in() as sign_in:
        assert (await sign_in.get_one(Person, sam["id"])).account_id == sam_account.id


@pytest.mark.asyncio
async def test_deleting_someones_account_needs_its_name_and_never_takes_the_owners(
    browsers, two  # noqa: F811
) -> None:
    # Arrange
    dbs, alex, sam = two

    async def delete(account: str, name: str) -> int:
        answer = await browsers["Alex"].request(
            "DELETE", f"/api/owner/accounts/{account}", json={"confirm": name})
        return answer.status_code

    # Act
    codes = [await delete("sam", "Someone"), await delete("alex", "Alex"),
             await delete("nobody", "Nobody"), await delete("sam", "sam ")]

    # Assert
    assert codes == [400, 409, 404, 204]
    assert dbs.file_of(alex).exists() and not dbs.file_of(sam).exists()
    assert (await browsers["Sam"].get("/api/app/pots")).status_code == 401
