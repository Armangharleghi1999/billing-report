"""Each account's own Lunch Flow key: saved encrypted, and never shown again.

The key sits in the account's own database, locked with SECRET_KEY, which is
only in the server's settings. A copy of the database alone can't open it.

`LUNCHFLOW_API_KEY` in .env is from before accounts. It belongs to the first
account, and moves into its database as soon as SECRET_KEY is set.
"""

from __future__ import annotations

import base64
import hashlib
import logging
from datetime import datetime

from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.hashing import hash_secret
from app.config import settings
from app.models.app_setting import AppSetting
from app.models.bank_account import BankAccount
from app.services.lunchflow import AccountDataProvider, LunchFlowClient, LunchFlowError

logger = logging.getLogger(__name__)

CONNECTION = "bank_connection"
ENV_KEY_DONE = "bank_connection_env"  # the hash of the .env key that's been dealt with


class CantStoreKey(Exception):
    """SECRET_KEY hasn't been set, so there is nothing to lock the key with."""


class KeyUnreadable(LunchFlowError):
    """SECRET_KEY changed since the key was saved."""


def _lock() -> Fernet:
    digest = hashlib.sha256(b"pots bank connection\0" + settings.SECRET_KEY.encode()).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


async def _get(session: AsyncSession, key: str) -> AppSetting | None:
    return await session.get(AppSetting, key)


async def _put(session: AsyncSession, key: str, value: object) -> None:
    setting = await _get(session, key)
    if setting is None:
        session.add(AppSetting(key=key, value=value))
    else:
        setting.value = value


async def connection(session: AsyncSession) -> dict | None:
    """The saved connection: when it was made and what went wrong last, if anything."""
    setting = await _get(session, CONNECTION)
    return setting.value if setting is not None else None


async def _env_key(session: AsyncSession) -> str | None:
    """The key in .env, if this is the first account and it hasn't moved or been removed."""
    key = settings.LUNCHFLOW_API_KEY
    if not key or not session.info.get("is_first"):
        return None
    done = await _get(session, ENV_KEY_DONE)
    return None if done is not None and done.value == hash_secret(key) else key


async def save_key(session: AsyncSession, key: str) -> None:
    """The caller checks the key works first, and commits."""
    if not settings.can_keep_secrets:
        raise CantStoreKey()
    await _put(session, CONNECTION, {
        "key": _lock().encrypt(key.encode()).decode(),
        "connected_at": datetime.now().isoformat(timespec="seconds"),
        "problem": None,
    })
    await retire_env_key(session)


async def retire_env_key(session: AsyncSession) -> None:
    """Stop using the key in .env, even though it's still there."""
    if settings.LUNCHFLOW_API_KEY and session.info.get("is_first"):
        await _put(session, ENV_KEY_DONE, hash_secret(settings.LUNCHFLOW_API_KEY))


async def forget_key(session: AsyncSession) -> None:
    setting = await _get(session, CONNECTION)
    if setting is not None:
        await session.delete(setting)
    # What went wrong with a connection that's gone needs no fixing.
    await session.execute(update(BankAccount).values(last_sync_error=None))
    await retire_env_key(session)


async def is_connected(session: AsyncSession) -> bool:
    return await connection(session) is not None or await _env_key(session) is not None


def what_went_wrong(exc: Exception) -> str:
    if isinstance(exc, KeyUnreadable):
        return str(exc)
    if isinstance(exc, LunchFlowError):
        if exc.refused:
            return "Lunch Flow no longer accepts this key. Add a new one."
        return str(exc)[:300]
    return "Lunch Flow didn't answer. Pots will try again."


async def note_problem(session: AsyncSession, problem: str | None) -> None:
    """Remember why the last sync couldn't start, where each page looks for it."""
    saved = await connection(session)
    if saved is not None and saved.get("problem") != problem:
        await _put(session, CONNECTION, {**saved, "problem": problem})
    if problem is not None:
        await session.execute(update(BankAccount).values(last_sync_error=problem))
    await session.commit()


async def provider_for(session: AsyncSession) -> AccountDataProvider | None:
    """The session's own bank connection, or None if it has none."""
    saved = await connection(session)
    if saved is None:
        key = await _env_key(session)
        return LunchFlowClient(api_key=key) if key else None
    try:
        key = _lock().decrypt(saved["key"].encode()).decode()
    except InvalidToken:
        raise KeyUnreadable("The saved key can't be read any more. Add it again.") from None
    return LunchFlowClient(api_key=key)


async def adopt_env_key(session: AsyncSession) -> bool:
    """At start-up: move the .env key into the first account's database."""
    key = await _env_key(session)
    if key is None or not settings.can_keep_secrets or await connection(session) is not None:
        return False
    await save_key(session, key)
    await session.commit()
    logger.warning("The Lunch Flow key is now saved in the first account. "
                   "You can delete LUNCHFLOW_API_KEY from backend/.env.")
    return True
