import os

# Never the owner's settings: backend/.env may hold a real bank key.
os.environ.update({
    "APP_ENV": "test", "LUNCHFLOW_API_KEY": "", "SYNC_ENABLED": "false",
    "PUBLIC_URL": "http://test", "DEV_SIGN_IN": "false", "SECRET_KEY": "only-for-tests",
    "DATABASE_URL": "sqlite+aiosqlite:///./no-such-folder/never-used.db",
})

import pytest
import pytest_asyncio
from collections.abc import AsyncGenerator
from pathlib import Path

from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.accounts import rate_limit
from app.accounts.databases import Databases, get_databases
from app.accounts.models import Account, Person
from app.accounts.sessions import cookie_name, start_sign_in
from app.database import get_session
from app.main import app
from app.models import Base


@pytest_asyncio.fixture
async def db_session(dbs: Databases) -> AsyncGenerator[AsyncSession, None]:
    """Create an in-memory SQLite database for testing."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(
        engine, class_=AsyncSession, expire_on_commit=False, info={"account_id": "test", "dbs": dbs}
    )
    async with session_factory() as session:
        yield session

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await engine.dispose()


@pytest_asyncio.fixture
async def dbs(tmp_path: Path) -> AsyncGenerator[Databases, None]:
    """A server's databases in a temporary folder, with one account called "test"."""
    databases = Databases(tmp_path / "spending.db")
    await databases.create_sign_in_tables()
    async with databases.sign_in() as session:
        session.add(Account(id="test", name="Test pots", database_file="spending.db"))
        await session.commit()
    rate_limit.forget()
    yield databases
    await databases.close()


async def sign_in_as(dbs: Databases, client: AsyncClient, account_id: str,
                     name: str = "Alex", is_owner: bool = False) -> Person:
    """Make a person in the account and sign this client in as them."""
    async with dbs.sign_in() as session:
        person = Person(account_id=account_id, name=name, is_owner=is_owner)
        session.add(person)
        await session.flush()
        secret = await start_sign_in(session, person)
        await session.commit()
    client.cookies.set(cookie_name(), secret)
    client.headers["Origin"] = "http://test"
    return person


@pytest_asyncio.fixture
async def client(db_session: AsyncSession, dbs: Databases) -> AsyncGenerator[AsyncClient, None]:
    """HTTP test client for the "test" account, whose payments are in `db_session`."""

    async def _override() -> AsyncGenerator[AsyncSession, None]:
        yield db_session

    app.dependency_overrides[get_session] = _override
    app.dependency_overrides[get_databases] = lambda: dbs
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as c:
        await sign_in_as(dbs, c, "test")
        yield c
    app.dependency_overrides.clear()
