"""Phone tokens: each opens the phone API of one account, and nothing else."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from pathlib import Path

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.accounts.databases import Databases, get_databases
from app.accounts.models import Account, PhoneToken
from app.accounts.phones import create_phone
from app.accounts.hashing import hash_secret
from app.accounts.setup import open_all
from app.main import app as pots_app
from app.models.device import Device
from app.services.seed import apply_seed
from tests.test_account_databases import two  # noqa: F401  (fixture)


@pytest_asyncio.fixture
async def phones(two) -> AsyncGenerator[tuple[AsyncClient, dict, dict], None]:  # noqa: F811
    """A client for the real app, and the headers of Alex's and Sam's phones."""
    dbs, alex, sam = two
    for account, budget in ((alex, 111), (sam, 222)):
        async with dbs.session(account) as session:
            await apply_seed(session, {"pots": [{"name": "Transport", "budget": budget}]})
    async with dbs.sign_in() as sign_in:
        _, alex_token = await create_phone(sign_in, alex.id, "Alex's iPhone")
        _, sam_token = await create_phone(sign_in, sam.id, "Sam's iPhone")
        await sign_in.commit()
    pots_app.dependency_overrides[get_databases] = lambda: dbs
    async with AsyncClient(transport=ASGITransport(app=pots_app), base_url="http://test") as c:
        yield c, {"Authorization": f"Bearer {alex_token}"}, {"Authorization": f"Bearer {sam_token}"}
    pots_app.dependency_overrides.clear()


async def _transport_budget(client: AsyncClient, headers: dict) -> float:
    pots = (await client.get("/api/app/pots", headers=headers)).json()["pots"]
    return next(float(p["budget"]) for p in pots if p["name"] == "Transport")


@pytest.mark.asyncio
async def test_a_phone_sees_only_its_own_account(phones) -> None:
    # Arrange
    client, alex, sam = phones

    # Act
    budgets = (await _transport_budget(client, alex), await _transport_budget(client, sam))

    # Assert
    assert budgets == (111, 222)


@pytest.mark.asyncio
async def test_a_revoked_or_made_up_token_is_refused(phones, two) -> None:  # noqa: F811
    # Arrange
    client, alex, sam = phones
    dbs, *_ = two
    async with dbs.sign_in() as sign_in:
        phone = (await sign_in.execute(
            select(PhoneToken).where(PhoneToken.account_id == "alex"))).scalar_one()
        phone.revoked = True
        await sign_in.commit()

    # Act
    revoked = await client.get("/api/app/pots", headers=alex)
    made_up = await client.get("/api/app/pots", headers={"Authorization": "Bearer nope"})
    missing = await client.get("/api/app/pots")
    other = await client.get("/api/app/pots", headers=sam)

    # Assert
    assert [r.status_code for r in (revoked, made_up, missing, other)] == [401, 401, 401, 200]


@pytest.mark.asyncio
async def test_a_phone_paired_before_accounts_keeps_working(tmp_path: Path) -> None:
    # Arrange: a database with an old device in it, and no sign-in database yet
    dbs = Databases(tmp_path / "spending.db")
    await open_all(dbs)
    [account] = await dbs.accounts()
    async with dbs.session(account) as session:
        session.add_all([Device(name="iPhone", token_hash=hash_secret("old-token")),
                         Device(name="Lost", token_hash=hash_secret("lost"), revoked=True)])
        await session.commit()
    await dbs.close()
    (tmp_path / "sign-in.db").unlink()

    # Act: two starts, so the second must not copy them again
    for _ in range(2):
        dbs = Databases(tmp_path / "spending.db")
        await open_all(dbs)
        pots_app.dependency_overrides[get_databases] = lambda: dbs  # noqa: B023
        async with AsyncClient(transport=ASGITransport(app=pots_app), base_url="http://t") as c:
            answers = [
                (await c.get("/api/app/pots", headers={"Authorization": f"Bearer {t}"})).status_code
                for t in ("old-token", "lost")
            ]
        pots_app.dependency_overrides.clear()
        async with dbs.sign_in() as sign_in:
            copied = list((await sign_in.execute(select(PhoneToken.name))).scalars())
        await dbs.close()

    # Assert
    assert answers == [200, 401]
    assert sorted(copied) == ["Lost", "iPhone"]


@pytest.mark.asyncio
async def test_tokens_are_kept_only_as_hashes(two) -> None:  # noqa: F811
    # Arrange
    dbs, alex, _ = two

    # Act
    async with dbs.sign_in() as sign_in:
        phone, token = await create_phone(sign_in, alex.id, "iPhone")
        await sign_in.commit()

    # Assert
    assert phone.token_hash != token and token not in repr(vars(phone))
    assert isinstance(alex, Account)
