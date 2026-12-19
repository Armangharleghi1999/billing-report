"""Background loop that syncs every SYNC_INTERVAL_MINUTES while the app runs.

Accounts are synced one after another, each into its own database. A failure
in one never stops the others. Logs carry account ids and counts only.
"""

from __future__ import annotations

import asyncio
import logging

from app.accounts.databases import Databases
from app.config import settings
from app.services.sync import sync_all

logger = logging.getLogger(__name__)


async def sync_every_account(dbs: Databases, trigger: str = "schedule") -> None:
    for account in await dbs.accounts():
        if account.id in dbs.broken or account.id in dbs.gone:
            continue
        try:
            async with dbs.session(account) as session:
                # Without a bank connection this does nothing.
                results = await sync_all(session, trigger=trigger)
        except Exception as exc:
            logger.error("Account %s: sync failed (%s)", account.id, type(exc).__name__)
            continue
        if results:
            logger.info("Account %s: synced, %d new payments, %d of %d bank accounts failed",
                        account.id, sum(r.inserted for r in results),
                        sum(1 for r in results if r.error), len(results))


async def run_scheduler(stop: asyncio.Event, dbs: Databases) -> None:
    interval = max(settings.SYNC_INTERVAL_MINUTES, 5) * 60
    while not stop.is_set():
        try:
            await sync_every_account(dbs)
        except Exception:
            logger.exception("Scheduled sync failed")
        try:
            await asyncio.wait_for(stop.wait(), timeout=interval)
        except TimeoutError:
            pass
