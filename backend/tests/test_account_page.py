"""The Account page's API: your passkeys, the people you share with, phones and names.

Alex and Sam have an account each; Robin shares Sam's. Made-up people only.
"""

from __future__ import annotations

from collections.abc import AsyncGenerator
from datetime import date

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.accounts import rate_limit
from app.accounts.databases import get_databases
from app.accounts.models import Account, Passkey, Person
from app.labelling.categories import load_category_index
from app.main import app as pots_app
from app.models.transaction import Transaction
from app.services.sync import sync_all
from tests.conftest import sign_in_as
from tests.soft_passkey import SoftPasskey
from tests.test_account_databases import two  # noqa: F401  (fixture)
from tests.test_live_pots import FakeProvider, frozen_clock  # noqa: F401  (autouse)


@pytest_asyncio.fixture
async def browsers(two) -> AsyncGenerator[dict[str, AsyncClient], None]:  # noqa: F811
    """A signed-in browser each for Alex (the owner), Sam and Robin."""
    dbs, alex, sam = two
    rate_limit.forget()
    pots_app.dependency_overrides[get_databases] = lambda: dbs
    made = {}
    for name, account in (("Alex", alex), ("Sam", sam), ("Robin", sam)):
        made[name] = AsyncClient(transport=ASGITransport(app=pots_app), base_url="http://test")
        await sign_in_as(dbs, made[name], account.id, name, is_owner=name == "Alex")
    yield made
    for browser in made.values():
        await browser.aclose()
    pots_app.dependency_overrides.clear()


async def _add_passkey(browser: AsyncClient) -> dict:
    options = (await browser.post("/api/account/passkeys/options")).json()
    answer = await browser.post(
        "/api/account/passkeys", json={"credential": SoftPasskey().make(options)},
        headers={"User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)"})
    assert answer.status_code == 200, answer.text
    return answer.json()


# --- passkeys ------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_passkeys_can_be_added_renamed_and_removed_but_never_the_last(browsers) -> None:
    # Arrange
    sam = browsers["Sam"]
    first, second = await _add_passkey(sam), await _add_passkey(sam)

    # Act
    renamed = await sam.patch(f"/api/account/passkeys/{first['id']}", json={"label": "Work"})
    removed = await sam.delete(f"/api/account/passkeys/{second['id']}")
    last = await sam.delete(f"/api/account/passkeys/{first['id']}")

    # Assert
    left = (await sam.get("/api/account/passkeys")).json()
    assert (first["label"], renamed.json()["label"]) == ("iPhone", "Work")
    assert (removed.status_code, last.status_code) == (204, 409)
    assert [p["label"] for p in left] == ["Work"]


@pytest.mark.asyncio
async def test_another_persons_passkeys_are_out_of_reach(browsers) -> None:
    # Arrange: Robin shares Sam's pots, but not Sam's passkeys
    key = await _add_passkey(browsers["Sam"])
    await _add_passkey(browsers["Sam"])

    # Act
    robin = browsers["Robin"]
    answers = [await robin.patch(f"/api/account/passkeys/{key['id']}", json={"label": "Mine"}),
               await robin.delete(f"/api/account/passkeys/{key['id']}")]

    # Assert
    assert [a.status_code for a in answers] == [404, 404]
    assert (await robin.get("/api/account/passkeys")).json() == []


@pytest.mark.asyncio
async def test_a_challenge_made_for_one_person_cant_add_a_passkey_to_another(browsers) -> None:
    # Arrange
    options = (await browsers["Sam"].post("/api/account/passkeys/options")).json()

    # Act
    answer = await browsers["Robin"].post(
        "/api/account/passkeys", json={"credential": SoftPasskey().make(options)})

    # Assert
    assert answer.status_code == 400


# --- people --------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_people_lists_only_those_who_share_the_pots(browsers) -> None:
    # Act
    people = (await browsers["Sam"].get("/api/account/people")).json()

    # Assert
    assert [(p["name"], p["is_you"]) for p in people] == [("Sam", True), ("Robin", False)]


@pytest.mark.asyncio
async def test_removing_someone_signs_them_out_and_stops_their_passkeys(browsers, two) -> None:  # noqa: F811
    # Arrange
    dbs, *_ = two
    await _add_passkey(browsers["Robin"])
    robin = (await browsers["Robin"].get("/api/auth/me")).json()["person"]["id"]

    # Act
    removed = await browsers["Sam"].delete(f"/api/account/people/{robin}")

    # Assert
    async with dbs.sign_in() as sign_in:
        keys = (await sign_in.execute(select(Passkey))).scalars().all()
    assert removed.status_code == 204 and keys == []
    assert (await browsers["Robin"].get("/api/app/pots")).status_code == 401
    assert (await browsers["Sam"].get("/api/app/pots")).status_code == 200


@pytest.mark.asyncio
async def test_you_cant_remove_yourself_the_owner_or_someone_elses_people(
    browsers, two  # noqa: F811
) -> None:
    # Arrange: Alex, the owner, shares with Kit
    dbs, alex_account, _ = two
    ids = {n: (await b.get("/api/auth/me")).json()["person"]["id"] for n, b in browsers.items()}
    kit = AsyncClient(transport=ASGITransport(app=pots_app), base_url="http://test")
    await sign_in_as(dbs, kit, alex_account.id, "Kit")

    # Act
    yourself = await browsers["Sam"].delete(f"/api/account/people/{ids['Sam']}")
    owner = await kit.delete(f"/api/account/people/{ids['Alex']}")
    elsewhere = await browsers["Sam"].delete(f"/api/account/people/{ids['Alex']}")
    await kit.aclose()

    # Assert
    assert [a.status_code for a in (yourself, owner, elsewhere)] == [409, 409, 404]


@pytest.mark.asyncio
async def test_a_link_to_share_can_be_made_and_cancelled(browsers) -> None:
    # Arrange
    sam = browsers["Sam"]
    made = (await sam.post("/api/account/invites")).json()
    code = made["url"].split("/join#")[1]

    # Act
    looked = (await sam.post("/api/auth/invite", json={"code": code})).json()
    not_hers = await browsers["Alex"].delete(f"/api/account/invites/{made['id']}")
    listed = (await sam.get("/api/account/invites")).json()
    await sam.delete(f"/api/account/invites/{made['id']}")
    after = await sam.post("/api/auth/invite", json={"code": code})

    # Assert
    assert looked == {"kind": "join", "invited_by": "Sam", "name": None}
    assert not_hers.status_code == 404
    assert [i["id"] for i in listed] == [made["id"]] and "url" not in listed[0]
    assert after.status_code == 410


@pytest.mark.asyncio
async def test_changing_your_name_renames_the_account_you_made(browsers, two) -> None:  # noqa: F811
    # Arrange
    dbs, _, sam_account = two

    # Act
    await browsers["Sam"].patch("/api/account/me", json={"name": "Samira"})
    await browsers["Robin"].patch("/api/account/me", json={"name": "Robyn"})

    # Assert
    async with dbs.sign_in() as sign_in:
        account = await sign_in.get(Account, sam_account.id)
        names = (await sign_in.execute(select(Person.name).where(
            Person.account_id == sam_account.id).order_by(Person.created_at))).scalars().all()
    assert account.name == "Samira" and names == ["Samira", "Robyn"]


# --- phones and names ------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_phone_added_on_the_page_works_until_its_removed(browsers) -> None:
    # Arrange
    sam = browsers["Sam"]
    phone = (await sam.post("/api/account/phones", json={"name": "Sam's iPhone"})).json()
    headers = {"Authorization": f"Bearer {phone['token']}"}
    browser = AsyncClient(transport=ASGITransport(app=pots_app), base_url="http://test")

    # Act
    works = await browser.get("/api/app/pots", headers=headers)
    listed = (await sam.get("/api/account/phones")).json()
    others = (await browsers["Alex"].get("/api/account/phones")).json()
    not_hers = await browsers["Alex"].delete(f"/api/account/phones/{phone['id']}")
    await sam.delete(f"/api/account/phones/{phone['id']}")
    stopped = await browser.get("/api/app/pots", headers=headers)
    await browser.aclose()

    # Assert
    assert (works.status_code, not_hers.status_code, stopped.status_code) == (200, 404, 401)
    assert [p["name"] for p in listed] == ["Sam's iPhone"] and others == []
    assert "token" not in listed[0] and listed[0]["last_seen_at"].endswith("Z")
    assert (await sam.get("/api/account/phones")).json() == []


@pytest.mark.asyncio
async def test_saving_the_names_on_your_accounts_suggests_transfers_to_yourself(
    browsers, two  # noqa: F811
) -> None:
    # Arrange
    dbs, _, sam = two
    provider = FakeProvider()
    provider.add("t1", date(2026, 12, 14), "50.00", "To SAM BAKER")
    async with dbs.session(sam) as session:
        await sync_all(session, provider=provider, trigger="test")

    # Act
    saved = await browsers["Sam"].put("/api/account/owner-names", json={"names": ["Sam Baker", " "]})

    # Assert
    async with dbs.session(sam) as session:
        suggested = await session.scalar(select(Transaction.suggested_category_id))
        transfers = (await load_category_index(session)).by_key["transfers"].id
    assert saved.json() == {"names": ["Sam Baker"]}
    assert suggested == transfers
    assert (await browsers["Alex"].get("/api/account/owner-names")).json() == {"names": []}
