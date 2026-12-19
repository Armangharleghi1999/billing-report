"""Signing up with a link, signing in with a passkey, and what's closed without one.

Made-up people only. `SoftPasskey` stands in for the person's phone.
"""

from __future__ import annotations

from collections.abc import AsyncGenerator
from datetime import timedelta
from pathlib import Path

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, update

import app as pots_package
from app.accounts import passkeys, rate_limit
from app.accounts.databases import Databases, get_databases
from app.accounts.invites import first_start_link, make_invite
from app.accounts.models import Account, Invite, Passkey, Person, SignIn, utc_now
from app.accounts.sessions import cookie_name
from app.accounts.setup import open_all
from app.config import Settings, settings
from app.main import app as pots_app
from app.models.pot import Pot
from tests.soft_passkey import SoftPasskey

# Open to someone who hasn't signed in
PUBLIC = {
    "/api/health", "/api/auth/me", "/api/auth/invite", "/api/auth/sign-up/options",
    "/api/auth/sign-up", "/api/auth/sign-in/options", "/api/auth/sign-in",
    "/api/auth/dev-sign-in", "/api/auth/sign-out", "/api/auth/phone",
}


@pytest_asyncio.fixture
async def server(tmp_path: Path) -> AsyncGenerator[tuple[Databases, AsyncClient], None]:
    """A server started for the first time, and a browser that isn't signed in."""
    rate_limit.forget()
    dbs = Databases(tmp_path / "spending.db")
    await open_all(dbs)
    pots_app.dependency_overrides[get_databases] = lambda: dbs
    async with AsyncClient(transport=ASGITransport(app=pots_app), base_url="http://test",
                           headers={"Origin": "http://test"}) as browser:
        yield dbs, browser
    pots_app.dependency_overrides.clear()
    await dbs.close()


async def _link(dbs: Databases, kind: str = "account", **about) -> str:
    """A link's code, as the page reads it from after the #."""
    async with dbs.sign_in() as sign_in:
        _, url = await make_invite(sign_in, kind, invited_by="Alex", **about)
        await sign_in.commit()
    return url.split("#")[1]


async def _sign_up(browser: AsyncClient, code: str, name: str, key: SoftPasskey | None = None):
    key = key or SoftPasskey()
    options = await browser.post("/api/auth/sign-up/options", json={"code": code, "name": name})
    if options.status_code != 200:
        return options, key
    answer = await browser.post(
        "/api/auth/sign-up", json={"code": code, "credential": key.make(options.json())})
    return answer, key


async def _sign_in(browser: AsyncClient, key: SoftPasskey):
    options = (await browser.post("/api/auth/sign-in/options")).json()
    return await browser.post("/api/auth/sign-in", json={"credential": key.use(options)})


def _files(dbs: Databases) -> list[str]:
    return sorted(p.name for p in (dbs.data_dir / "accounts").glob("*"))


# --- what's closed ---------------------------------------------------------------


@pytest.mark.asyncio
async def test_every_route_needs_a_sign_in_except_a_short_public_list(server) -> None:
    # Arrange: every route the app has, not a list somebody has to keep up to date
    _, browser = server
    closed = [(method.upper(), path) for path, methods in pots_app.openapi()["paths"].items()
              for method in methods if path.startswith("/api") and path not in PUBLIC]
    hidden = [p.name for p in Path(pots_package.__path__[0]).rglob("*.py")
              if "include_in_schema" in p.read_text(encoding="utf-8")]

    # Act
    answers = {}
    for method, path in closed:
        url = path.replace("{", "").replace("}", "")
        answers[method, path] = (await browser.request(method, url)).status_code

    # Assert
    assert hidden == []  # a route left out of the list above would go unchecked
    assert len(closed) > 60
    assert {k: v for k, v in answers.items() if v != 401} == {}


@pytest.mark.asyncio
async def test_a_write_from_another_website_is_refused(client: AsyncClient) -> None:
    # Arrange: signed in, so only the address gives it away
    body = {"old_name": "Nope", "new_name": "Nope"}

    # Act
    other = await client.post("/api/labelling/review/dismiss", json=body,
                              headers={"Origin": "https://evil.example"})
    del client.headers["Origin"]
    none = await client.post("/api/labelling/review/dismiss", json=body)

    # Assert
    assert (other.status_code, none.status_code) == (403, 403)


# --- links -------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_the_first_start_link_makes_the_owner_of_the_first_account(server) -> None:
    # Arrange: two starts; only the newest start's link works
    dbs, browser = server
    old = (await first_start_link(dbs)).split("#")[1]
    code = (await first_start_link(dbs)).split("#")[1]

    # Act
    stale, _ = await _sign_up(browser, old, "Mallory")
    made, _ = await _sign_up(browser, code, "Alex")

    # Assert
    [account] = await dbs.accounts()
    assert stale.status_code == 410
    assert made.status_code == 200, made.text
    assert made.json()["person"] | {"id": ""} == {
        "id": "", "name": "Alex", "is_owner": True, "can_connect_bank": True}
    assert (account.name, account.database_file) == ("Alex", "spending.db")
    assert await first_start_link(dbs) is None


@pytest.mark.asyncio
async def test_a_link_works_once(server) -> None:
    # Arrange
    dbs, browser = server
    code = await _link(dbs)

    # Act
    first, _ = await _sign_up(browser, code, "Sam")
    again, _ = await _sign_up(browser, code, "Someone Else")

    # Assert
    assert (first.status_code, again.status_code) == (200, 410)
    assert again.json()["detail"] == "This invite has already been used. Ask Alex for a new one."
    assert len(await dbs.accounts()) == 2


@pytest.mark.asyncio
async def test_an_expired_or_made_up_link_is_refused(server) -> None:
    # Arrange
    dbs, browser = server
    code = await _link(dbs, lasts=timedelta(seconds=-1))

    # Act
    expired = await browser.post("/api/auth/invite", json={"code": code})
    made_up = await browser.post("/api/auth/invite", json={"code": "not-a-code"})

    # Assert
    assert (expired.status_code, made_up.status_code) == (410, 410)
    assert expired.json()["detail"] == "This invite has expired. Ask Alex for a new one."


@pytest.mark.asyncio
async def test_link_codes_are_kept_only_as_hashes(server) -> None:
    # Arrange
    dbs, _ = server

    # Act
    code = await _link(dbs)

    # Assert
    async with dbs.sign_in() as sign_in:
        kept = (await sign_in.execute(select(Invite.code_hash))).scalars().all()
    assert code not in kept


# --- signing up --------------------------------------------------------------------


@pytest.mark.asyncio
async def test_signing_up_makes_an_account_with_its_own_file_and_starter_pots(server) -> None:
    # Arrange
    dbs, browser = server
    code = await _link(dbs)

    # Act
    made, _ = await _sign_up(browser, code, "  Sam  ")
    pots = (await browser.get("/api/app/pots")).json()["pots"]

    # Assert
    account = (await dbs.accounts())[1]
    assert made.json()["person"]["name"] == "Sam" and made.json()["kind"] == "account"
    assert _files(dbs) == [f"{account.id}.db"]
    assert [p["name"] for p in pots] == [
        "Rent & bills", "Groceries", "Eating out", "Transport", "Everything else"]
    assert {float(p["budget"]) for p in pots} == {0.0}


@pytest.mark.asyncio
async def test_a_sign_up_that_fails_leaves_nothing_behind(
    server, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Arrange: the file is made, then saving the account fails
    dbs, browser = server
    code = await _link(dbs)

    async def fails(*_: object) -> None:
        raise RuntimeError("disk full")

    monkeypatch.setattr("app.accounts.sign_up.claim", fails)

    # Act
    with pytest.raises(RuntimeError):
        await _sign_up(browser, code, "Sam")
    monkeypatch.undo()
    left = (_files(dbs), len(await dbs.accounts()))
    retried, _ = await _sign_up(browser, code, "Sam")

    # Assert: the link still works afterwards
    assert left == ([], 1)
    assert retried.status_code == 200


@pytest.mark.asyncio
async def test_a_passkey_that_doesnt_check_out_makes_no_account(server) -> None:
    # Arrange: made on a copycat site, and made without Face ID or a PIN
    dbs, browser = server
    code = await _link(dbs)

    # Act
    copycat, _ = await _sign_up(browser, code, "Sam", SoftPasskey(origin="https://evil.example"))
    unverified, _ = await _sign_up(browser, code, "Sam", SoftPasskey(verified=False))

    # Assert
    assert (copycat.status_code, unverified.status_code) == (400, 400)
    assert _files(dbs) == [] and len(await dbs.accounts()) == 1


@pytest.mark.asyncio
async def test_a_challenge_works_once_and_only_for_its_own_link(server) -> None:
    # Arrange
    dbs, browser = server
    first, second = await _link(dbs), await _link(dbs)
    options = (await browser.post(
        "/api/auth/sign-up/options", json={"code": first, "name": "Sam"})).json()
    credential = SoftPasskey().make(options)

    # Act
    wrong_link = await browser.post(
        "/api/auth/sign-up", json={"code": second, "credential": credential})
    replayed = await browser.post(
        "/api/auth/sign-up", json={"code": first, "credential": credential})

    # Assert
    assert (wrong_link.status_code, replayed.status_code) == (400, 400)


@pytest.mark.asyncio
async def test_a_join_link_adds_a_person_to_the_same_pots(server) -> None:
    # Arrange
    dbs, browser = server
    [account] = await dbs.accounts()
    async with dbs.session(account) as session:
        pot = (await session.execute(select(Pot).where(Pot.name == "Groceries"))).scalar_one()
        pot.name = "Shared shopping"
        await session.commit()
    code = await _link(dbs, "join", account_id=account.id)

    # Act
    made, _ = await _sign_up(browser, code, "Sam")
    pots = (await browser.get("/api/app/pots")).json()["pots"]

    # Assert
    assert made.json()["person"]["is_owner"] is False
    assert len(await dbs.accounts()) == 1 and _files(dbs) == []
    assert "Shared shopping" in [p["name"] for p in pots]


@pytest.mark.asyncio
async def test_a_new_passkey_link_lets_the_same_person_back_in(server) -> None:
    # Arrange: Sam signs up, then loses the phone
    dbs, browser = server
    await _sign_up(browser, await _link(dbs), "Sam")
    async with dbs.sign_in() as sign_in:
        sam = (await sign_in.execute(select(Person))).scalar_one()
    code = await _link(dbs, "passkey", person_id=sam.id)
    browser.cookies.clear()

    # Act
    looked = (await browser.post("/api/auth/invite", json={"code": code})).json()
    made, new_key = await _sign_up(browser, code, "Not Asked")
    browser.cookies.clear()
    back = await _sign_in(browser, new_key)

    # Assert
    assert looked == {"kind": "passkey", "invited_by": "Alex", "name": "Sam"}
    assert made.json()["person"]["id"] == back.json()["id"] == sam.id
    assert len(await dbs.accounts()) == 2


# --- signing in and out --------------------------------------------------------------


@pytest.mark.asyncio
async def test_signing_in_opens_your_own_account_and_signing_out_closes_it(server) -> None:
    # Arrange
    dbs, browser = server
    _, sams = await _sign_up(browser, await _link(dbs), "Sam")
    browser.cookies.clear()
    closed = await browser.get("/api/app/pots")

    # Act
    back = await _sign_in(browser, sams)
    me = (await browser.get("/api/auth/me")).json()
    opened = await browser.get("/api/app/pots")
    cookie = browser.cookies[cookie_name()]
    await browser.post("/api/auth/sign-out")
    browser.cookies.set(cookie_name(), cookie)  # someone kept a copy
    after = await browser.get("/api/app/pots")

    # Assert
    assert (closed.status_code, back.status_code, opened.status_code) == (401, 200, 200)
    assert me["person"]["name"] == "Sam" and me["address"] == "http://test"
    assert after.status_code == 401


@pytest.mark.asyncio
async def test_signing_in_with_the_wrong_passkey_is_refused(server) -> None:
    # Arrange: a passkey Pots has never seen, and a real one with another key behind it
    dbs, browser = server
    _, sams = await _sign_up(browser, await _link(dbs), "Sam")
    browser.cookies.clear()
    forged = SoftPasskey()
    forged.id, forged.user_handle = sams.id, sams.user_handle

    # Act
    unknown = await _sign_in(browser, SoftPasskey())
    fake = await _sign_in(browser, forged)

    # Assert
    assert (unknown.status_code, fake.status_code) == (400, 400)
    assert cookie_name() not in browser.cookies


@pytest.mark.asyncio
async def test_signing_out_everywhere_closes_every_browser_of_that_person(server) -> None:
    # Arrange: Sam on two devices, Robin on one
    dbs, browser = server
    _, sams = await _sign_up(browser, await _link(dbs), "Sam")
    phone = browser.cookies[cookie_name()]
    await _sign_up(browser, await _link(dbs), "Robin")
    robins = browser.cookies[cookie_name()]
    browser.cookies.clear()
    await _sign_in(browser, sams)

    # Act
    await browser.post("/api/auth/sign-out-everywhere")

    # Assert
    answers = []
    for cookie in (phone, robins):
        browser.cookies.clear()
        browser.cookies.set(cookie_name(), cookie)
        answers.append((await browser.get("/api/app/pots")).status_code)
    assert answers == [401, 200]


@pytest.mark.asyncio
async def test_the_cookie_is_out_of_reach_of_scripts_and_kept_only_as_a_hash(server) -> None:
    # Arrange
    dbs, browser = server

    # Act
    made, _ = await _sign_up(browser, await _link(dbs), "Sam")

    # Assert
    header = made.headers["set-cookie"].lower()
    async with dbs.sign_in() as sign_in:
        kept = (await sign_in.execute(select(SignIn.cookie_hash))).scalar_one()
    assert "httponly" in header and "samesite=lax" in header and "max-age=2592000" in header
    assert browser.cookies[cookie_name()] != kept


@pytest.mark.asyncio
async def test_on_https_the_cookie_is_tied_to_the_one_address(
    server, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Arrange
    dbs, browser = server
    monkeypatch.setattr(settings, "PUBLIC_URL", "https://pots.example/")
    browser.headers["Origin"] = "https://pots.example"

    # Act
    made, _ = await _sign_up(browser, await _link(dbs), "Sam",
                             SoftPasskey(origin="https://pots.example"))

    # Assert
    header = made.headers["set-cookie"]
    assert header.startswith("__Host-pots=")
    assert "Secure" in header and "Path=/" in header and "Domain" not in header


@pytest.mark.asyncio
async def test_a_visit_after_a_day_starts_the_thirty_days_again(server) -> None:
    # Arrange: last seen two days ago, so it runs out in 28
    dbs, browser = server
    await _sign_up(browser, await _link(dbs), "Sam")
    soon = await browser.get("/api/auth/me")
    async with dbs.sign_in() as sign_in:
        await sign_in.execute(update(SignIn).values(
            last_seen_at=utc_now() - timedelta(days=2), expires_at=utc_now() + timedelta(days=28)))
        await sign_in.commit()

    # Act
    later = await browser.get("/api/auth/me")

    # Assert
    async with dbs.sign_in() as sign_in:
        expires = (await sign_in.execute(select(SignIn.expires_at))).scalar_one()
    assert "set-cookie" not in soon.headers and "set-cookie" in later.headers
    assert expires > utc_now() + timedelta(days=29)


@pytest.mark.asyncio
async def test_an_expired_sign_in_is_refused(server) -> None:
    # Arrange
    dbs, browser = server
    await _sign_up(browser, await _link(dbs), "Sam")
    async with dbs.sign_in() as sign_in:
        await sign_in.execute(update(SignIn).values(expires_at=utc_now()))
        await sign_in.commit()

    # Act
    answer = await browser.get("/api/app/pots")

    # Assert
    assert answer.status_code == 401


@pytest.mark.asyncio
async def test_a_phones_token_opens_only_the_phone_api(server) -> None:
    # Arrange
    from app.accounts.phones import create_phone

    dbs, browser = server
    [account] = await dbs.accounts()
    async with dbs.sign_in() as sign_in:
        _, token = await create_phone(sign_in, account.id, "iPhone")
        await sign_in.commit()
    headers = {"Authorization": f"Bearer {token}"}

    # Act
    phone_api = await browser.get("/api/app/pots", headers=headers)
    elsewhere = await browser.get("/api/transactions", headers=headers)

    # Assert
    assert (phone_api.status_code, elsewhere.status_code) == (200, 401)


@pytest.mark.asyncio
async def test_too_many_tries_in_a_minute_are_refused(server) -> None:
    # Arrange
    _, browser = server

    # Act
    answers = [(await browser.post("/api/auth/invite", json={"code": "x"})).status_code
               for _ in range(31)]

    # Assert
    assert answers == [410] * 30 + [429]


def test_waiting_challenges_never_pile_up() -> None:
    # Act
    for _ in range(1010):
        passkeys.sign_in_options()

    # Assert
    assert len(passkeys._waiting) <= 1000


# --- settings ------------------------------------------------------------------------


@pytest.mark.parametrize(("url", "dev", "starts"), [
    ("https://pots.example", False, True),
    ("http://localhost:8000", True, True),
    ("https://pots.example", True, False),  # anyone could sign in
    ("http://pots.example", False, False),  # passkeys need https
    ("pots.example", False, False),
])
def test_the_server_only_starts_with_a_safe_address(url: str, dev: bool, starts: bool) -> None:
    # Arrange
    made = Settings(PUBLIC_URL=url, DEV_SIGN_IN=dev)

    # Act
    try:
        made.check()
        started = True
    except RuntimeError:
        started = False

    # Assert
    assert started is starts


@pytest.mark.asyncio
async def test_signing_in_without_a_passkey_is_for_development_only(
    server, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Arrange
    dbs, browser = server
    await _sign_up(browser, await _link(dbs), "Sam")
    async with dbs.sign_in() as sign_in:
        sam = (await sign_in.execute(select(Person))).scalar_one()
        assert len((await sign_in.execute(select(Passkey))).scalars().all()) == 1
    browser.cookies.clear()

    # Act
    off = await browser.post("/api/auth/dev-sign-in", json={"person_id": sam.id})
    off_me = (await browser.get("/api/auth/me")).json()
    monkeypatch.setattr(settings, "DEV_SIGN_IN", True)
    on_me = (await browser.get("/api/auth/me")).json()
    on = await browser.post("/api/auth/dev-sign-in", json={"person_id": sam.id})

    # Assert
    assert off.status_code == 404 and off_me["dev_people"] is None
    assert on.status_code == 200 and on_me["dev_people"] == [{"id": sam.id, "name": "Sam"}]
    assert isinstance((await dbs.accounts())[0], Account)
