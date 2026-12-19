"""Getting an account's database ready: at start-up, and when it's created."""

from __future__ import annotations

import logging
from datetime import datetime

from sqlalchemy import func, select, text

from app.accounts.databases import Databases
from app.accounts.models import Account
from app.accounts.phones import copy_old_devices
from app.labelling.categories import ensure_categories
from app.labelling.live import LIVE_KEY, live_since, switch_if_needed
from app.models import Base
from app.models.app_setting import AppSetting
from app.models.category_name import CategoryName
from app.services.bank_connection import adopt_env_key
from app.services.schema_upgrade import upgrade_schema
from app.services.seed import apply_seed

logger = logging.getLogger(__name__)

FIRST_ACCOUNT_NAME = "My pots"

# A new account's pots. Budgets start at £0 and are set in Getting started.
STARTER_POTS = [
    {"name": "Rent & bills", "budget": 0,
     "categories": ["Rent & mortgage", "Bills & utilities", "Phone & internet", "Subscriptions"]},
    {"name": "Groceries", "budget": 0, "categories": ["Groceries", "Household"]},
    {"name": "Eating out", "budget": 0,
     "categories": ["Eating out", "Pubs & bars", "Takeaway", "Coffee & snacks"]},
    {"name": "Transport", "budget": 0, "categories": ["Transport"]},
    {"name": "Everything else", "budget": 0, "categories": [], "default": True},
]


async def _tables(dbs: Databases, account: Account) -> None:
    async with dbs.engine(account).begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # Columns added since an older version made the tables
        await conn.run_sync(upgrade_schema)


async def create_database(dbs: Databases, account: Account) -> None:
    """A new account's file: tables, the shipped categories and starter pots.

    If any of it fails, the file goes too, so nothing half-made is left behind.
    """
    try:
        await _fill_database(dbs, account)
    except Exception:
        await remove_database(dbs, account)
        raise


async def remove_database(dbs: Databases, account: Account) -> None:
    """Delete an account's file, with the ones SQLite may keep beside it."""
    await dbs.forget(account.id)
    path = dbs.file_of(account)
    for suffix in ("", "-wal", "-shm", "-journal"):
        path.with_name(path.name + suffix).unlink(missing_ok=True)


async def _fill_database(dbs: Databases, account: Account) -> None:
    await _tables(dbs, account)
    async with dbs.session(account) as session:
        await ensure_categories(session)
        # It starts on the current rules, so the switch-over never runs on it.
        session.add(AppSetting(key=LIVE_KEY, value={
            "switched_at": datetime.now().isoformat(timespec="seconds"),
        }))
        await session.commit()
        await apply_seed(session, {"pots": STARTER_POTS})


async def upgrade_database(dbs: Databases, account: Account, switch: bool = True) -> None:
    """Bring an existing account's file up to date. Safe on every start.

    `switch=False` leaves a database on the old rules where it is.
    """
    await _tables(dbs, account)
    if not switch:
        return
    async with dbs.session(account) as session:
        live = await live_since(session)
        # Before switch-over only: the old category names, so the switch-over can
        # map them (and make your own categories for names it doesn't know).
        names = await session.scalar(select(func.count()).select_from(CategoryName))
        if not live and not names:
            old = await session.execute(text(
                "SELECT DISTINCT category FROM categorization_rules"
                " UNION SELECT DISTINCT category FROM transactions"
                " ORDER BY category"
            ))
            session.add_all([CategoryName(name=name) for (name,) in old.all() if name])
            await session.commit()
        if await ensure_categories(session):
            await session.commit()
            logger.info("Account %s: added categories", account.id)
        # The one-off switch-over to rules v2, which backs the file up first.
        await switch_if_needed(session, dbs.file_of(account))


async def ensure_first_account(dbs: Databases) -> None:
    """With no accounts yet, make one from the database that was here before them.

    Without that file it's a new account with starter pots.
    """
    await dbs.create_sign_in_tables()
    if await dbs.accounts():
        return
    account = Account(name=FIRST_ACCOUNT_NAME, database_file=dbs.first_file.name)
    had_data = dbs.first_file.exists()
    async with dbs.sign_in() as session:
        session.add(account)
        await session.flush()
        if not had_data:
            await create_database(dbs, account)
        await session.commit()
    logger.info("Account %s: made from %s", account.id,
                "the data already here" if had_data else "scratch")


async def open_all(dbs: Databases, switch: bool = True) -> None:
    """Start-up: make the first account if there is none, then upgrade every file."""
    await ensure_first_account(dbs)
    for account in await dbs.accounts():
        try:
            await upgrade_database(dbs, account, switch)
            await copy_old_devices(dbs, account)
            if switch:
                async with dbs.session(account) as session:
                    await adopt_env_key(session)
        except Exception:
            # One damaged file must not keep everyone else out.
            logger.exception("Account %s can't be opened", account.id)
            dbs.broken.add(account.id)
