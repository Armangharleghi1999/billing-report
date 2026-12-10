"""Background loop that syncs every SYNC_INTERVAL_MINUTES while the app runs."""

from __future__ import annotations

import asyncio
import logging

from app.config import settings
from app.database import async_session
from app.services.sync import sync_all

logger = logging.getLogger(__name__)


async def run_scheduler(stop: asyncio.Event) -> None:
    interval = max(settings.SYNC_INTERVAL_MINUTES, 5) * 60
    while not stop.is_set():
        try:
            async with async_session() as session:
                results = await sync_all(session, trigger="schedule")
            if results:
                logger.info(
                    "Scheduled sync: %s",
                    ", ".join(
                        f"{r.name} +{r.inserted}"
                        + (f" ERROR {r.error}" if r.error else "")
                        for r in results
                    ),
                )
        except Exception:
            logger.exception("Scheduled sync failed")
        try:
            await asyncio.wait_for(stop.wait(), timeout=interval)
        except TimeoutError:
            pass
