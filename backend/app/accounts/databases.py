"""Opens the sign-in database and one database per account.

There is no shared "the database": every session belongs to one account and
carries its id in `session.info["account_id"]`.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.accounts.models import Account, SignInBase
from app.config import settings


def _start_file(path: Path) -> None:
    """Write a new file's first page, on a connection that's then closed.

    On Docker Desktop's shared folders an empty file's id changes once it has
    something in it. SQLite takes that for another file, and the connection that
    started it can't write again.
    """
    if path.exists() and path.stat().st_size:
        return
    started = sqlite3.connect(path)
    started.execute("PRAGMA user_version = 0")
    started.close()


def _engine(path: Path) -> AsyncEngine:
    path.parent.mkdir(parents=True, exist_ok=True)
    _start_file(path)
    return create_async_engine(
        f"sqlite+aiosqlite:///{path.as_posix()}",
        echo=settings.APP_ENV == "development",
        # Payees and amounts must not reach the logs through an SQL error.
        hide_parameters=True,
    )


class AccountGone(RuntimeError):
    """It was deleted. Opening its file now would make a new, empty one."""


class Databases:
    """Every database of one server, all under one data folder."""

    def __init__(self, first_file: Path) -> None:
        self.data_dir = first_file.parent
        # The file used before there were accounts. It stays where it is.
        self.first_file = first_file
        self._sign_in_engine = _engine(self.data_dir / "sign-in.db")
        self.sign_in = async_sessionmaker(
            self._sign_in_engine, class_=AsyncSession, expire_on_commit=False
        )
        self._engines: dict[str, AsyncEngine] = {}
        # Accounts whose file couldn't be opened at start-up.
        self.broken: set[str] = set()
        # Accounts deleted since start-up.
        self.gone: set[str] = set()

    async def create_sign_in_tables(self) -> None:
        async with self._sign_in_engine.begin() as conn:
            await conn.run_sync(SignInBase.metadata.create_all)

    def file_of(self, account: Account) -> Path:
        return self.data_dir / account.database_file

    def folder_of(self, account: Account) -> Path:
        """Where an account's other files go (reports, backups, gold sets)."""
        path = self.file_of(account)
        return path.parent if path == self.first_file else path.with_suffix("")

    def engine(self, account: Account) -> AsyncEngine:
        if account.id in self.gone:
            raise AccountGone(account.id)
        if account.id not in self._engines:
            self._engines[account.id] = _engine(self.file_of(account))
        return self._engines[account.id]

    def session(self, account: Account) -> AsyncSession:
        return AsyncSession(
            self.engine(account), expire_on_commit=False, info={
                "account_id": account.id,
                # The .env bank key from before accounts belongs to this one.
                "is_first": self.file_of(account) == self.first_file,
            }
        )

    async def accounts(self) -> list[Account]:
        """Every account, oldest first."""
        async with self.sign_in() as session:
            return list((await session.execute(
                select(Account).order_by(Account.created_at, Account.id)
            )).scalars())

    async def forget(self, account_id: str) -> None:
        """Close an account's connections, so its file can be removed."""
        engine = self._engines.pop(account_id, None)
        if engine is not None:
            await engine.dispose()

    async def close(self) -> None:
        for account_id in list(self._engines):
            await self.forget(account_id)
        await self._sign_in_engine.dispose()


_databases: Databases | None = None


def get_databases() -> Databases:
    """This server's databases, opened on first use."""
    global _databases
    if _databases is None:
        _databases = Databases(settings.db_path)
    return _databases


async def close_databases() -> None:
    global _databases
    if _databases is not None:
        await _databases.close()
        _databases = None
