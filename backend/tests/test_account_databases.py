"""One database per account: nobody's payments can reach another account.

Two made-up accounts, each with a real file in a temporary folder.
"""

from __future__ import annotations

from collections.abc import AsyncGenerator
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select

import app.database
from app.accounts.context import current_account
from app.accounts.databases import Databases, get_databases
from app.accounts.models import Account
from app.accounts.setup import create_database, ensure_first_account, open_all
from app.accounts.state import forget_state
from app.main import app as pots_app
from app.models.pot import Pot
from app.models.statement import Statement
from app.models.transaction import Transaction
from app.services import changes
from app.services.sync import seconds_since_last_sync, sync_all
from tests.test_live_pots import TODAY, FakeProvider, frozen_clock  # noqa: F401  (autouse)


@pytest_asyncio.fixture
async def two(tmp_path: Path) -> AsyncGenerator[tuple[Databases, Account, Account], None]:
    """Alex's and Sam's accounts; only Alex has a payment."""
    dbs = Databases(tmp_path / "spending.db")
    await dbs.create_sign_in_tables()
    alex = Account(id="alex", name="Alex", database_file="accounts/alex.db")
    sam = Account(id="sam", name="Sam", database_file="accounts/sam.db")
    async with dbs.sign_in() as session:
        session.add_all([alex, sam])
        await session.commit()
    for account in (alex, sam):
        forget_state(account.id)  # it outlives a test
        await create_database(dbs, account)
    async with dbs.session(alex) as session:
        statement = Statement(source="amex", filename="a.pdf", file_hash="a")
        session.add(statement)
        await session.flush()
        session.add(Transaction(statement_id=statement.id, date=TODAY, category_source="rule",
                                description="ALEXS SECRET SHOP", amount=Decimal("12.34")))
        await session.commit()
    yield dbs, alex, sam
    await dbs.close()


@pytest_asyncio.fixture
async def as_sam(two) -> AsyncGenerator[AsyncClient, None]:
    dbs, _, sam = two
    pots_app.dependency_overrides[get_databases] = lambda: dbs
    pots_app.dependency_overrides[current_account] = lambda: sam
    transport = ASGITransport(app=pots_app)
    async with AsyncClient(transport=transport, base_url="http://test") as c:
        yield c
    pots_app.dependency_overrides.clear()


async def _payments(dbs: Databases, account: Account) -> int:
    async with dbs.session(account) as session:
        return await session.scalar(select(func.count()).select_from(Transaction))


def test_there_is_no_shared_database_to_use_by_mistake() -> None:
    # Assert
    assert not hasattr(app.database, "engine")
    assert not hasattr(app.database, "async_session")


@pytest.mark.asyncio
@pytest.mark.parametrize("path", [
    "/api/transactions/", "/api/labelling/review", "/api/labelling/learned",
    "/api/analytics/summary", "/api/analytics/merchant-breakdown", "/api/ingest/history",
])
async def test_another_accounts_payments_are_never_listed(as_sam: AsyncClient, path: str) -> None:
    # Act
    answer = await as_sam.get(path, follow_redirects=True)

    # Assert
    assert answer.status_code == 200, answer.text
    assert "SECRET" not in answer.text and "12.34" not in answer.text


@pytest.mark.asyncio
async def test_another_accounts_payment_cant_be_opened_by_its_number(
    two, as_sam: AsyncClient
) -> None:
    # Arrange
    dbs, alex, _ = two
    async with dbs.session(alex) as session:
        txn_id = await session.scalar(select(Transaction.id))

    # Act
    answers = [
        await as_sam.delete(f"/api/transactions/{txn_id}"),
        await as_sam.post(f"/api/labelling/transactions/{txn_id}/confirm"),
        await as_sam.patch(f"/api/transactions/{txn_id}", json={"category": "Groceries"}),
    ]

    # Assert
    assert {a.status_code for a in answers} == {404}
    assert await _payments(dbs, alex) == 1


@pytest.mark.asyncio
async def test_a_bank_sync_writes_only_to_its_own_account(two) -> None:
    # Arrange
    dbs, alex, sam = two
    provider = FakeProvider()
    provider.add("t1", date(2026, 12, 14), "9.00", "CORNER CAFE")
    alex_before = changes.current(alex.id)
    sam_before = changes.current(sam.id)

    # Act
    async with dbs.session(sam) as session:
        await sync_all(session, provider=provider, trigger="test")
        assert seconds_since_last_sync(session) == 0
    async with dbs.session(alex) as session:
        alex_synced = seconds_since_last_sync(session)

    # Assert
    assert (await _payments(dbs, alex), await _payments(dbs, sam)) == (1, 1)
    assert alex_synced is None
    assert changes.current(alex.id) == alex_before
    assert changes.current(sam.id) != sam_before


@pytest.mark.asyncio
async def test_a_first_start_with_no_data_makes_an_account_with_starter_pots(
    tmp_path: Path,
) -> None:
    # Arrange
    dbs = Databases(tmp_path / "spending.db")

    # Act
    await open_all(dbs)

    # Assert
    [account] = await dbs.accounts()
    async with dbs.session(account) as session:
        pots = list((await session.execute(select(Pot).order_by(Pot.sort_order))).scalars())
    assert [p.name for p in pots] == [
        "Rent & bills", "Groceries", "Eating out", "Transport", "Everything else"]
    assert all(p.monthly_budget == 0 for p in pots)
    assert [p.name for p in pots if p.is_default] == ["Everything else"]
    assert not (tmp_path / "backups").exists()  # the old rules' switch-over never ran
    await dbs.close()


@pytest.mark.asyncio
async def test_data_from_before_accounts_becomes_the_first_account_where_it_is(
    tmp_path: Path,
) -> None:
    # Arrange: a database as an older version left it
    path = tmp_path / "spending.db"
    old = Databases(tmp_path / "elsewhere" / "spending.db")
    await open_all(old)
    [account] = await old.accounts()
    async with old.session(account) as session:
        session.add(Pot(name="Holidays", monthly_budget=Decimal(50)))
        await session.commit()
    await old.close()
    (tmp_path / "elsewhere" / "spending.db").rename(path)

    # Act: the first start, then a second one
    for _ in range(2):
        dbs = Databases(path)
        await open_all(dbs)
        accounts = await dbs.accounts()
        async with dbs.session(accounts[0]) as session:
            names = list((await session.execute(select(Pot.name))).scalars())
        await dbs.close()

    # Assert
    assert [a.database_file for a in accounts] == ["spending.db"]
    assert names.count("Holidays") == 1 and len(names) == 6


@pytest.mark.asyncio
async def test_a_damaged_file_only_locks_out_its_own_account(two) -> None:
    # Arrange
    dbs, alex, sam = two
    await dbs.forget(alex.id)
    dbs.file_of(alex).write_bytes(b"not a database at all" * 100)

    # Act
    await open_all(dbs)

    # Assert
    assert dbs.broken == {alex.id}
    assert await _payments(dbs, sam) == 0


@pytest.mark.asyncio
async def test_making_the_first_account_leaves_no_half_made_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Arrange
    async def fails(*_: object) -> None:
        raise RuntimeError("disk full")

    monkeypatch.setattr("app.accounts.setup.apply_seed", fails)
    dbs = Databases(tmp_path / "spending.db")

    # Act
    with pytest.raises(RuntimeError):
        await ensure_first_account(dbs)

    # Assert: the next start tries again
    assert not dbs.first_file.exists()
    assert await dbs.accounts() == []
    await dbs.close()


@pytest.mark.asyncio
async def test_a_new_database_file_is_started_before_its_connections_open(tmp_path: Path) -> None:
    # Arrange: on Docker Desktop's shared folders, a connection that opens an
    # empty file can write to it only once, so nothing could start.
    dbs = Databases(tmp_path / "spending.db")
    account = Account(id="jo", name="Jo", database_file="accounts/jo.db")

    # Act
    dbs.engine(account)

    # Assert: nothing has connected to either yet
    assert (tmp_path / "sign-in.db").stat().st_size > 0
    assert dbs.file_of(account).stat().st_size > 0
    await dbs.close()
