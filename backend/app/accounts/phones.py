"""Tokens for the iPhone app and the Apple Pay Shortcut.

A token is 32 random bytes, shown once when it's made. The phone sends
`Authorization: Bearer <token>`, which opens `/api/app` for one account and
nothing else.
"""

from __future__ import annotations

import secrets
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.databases import Databases
from app.accounts.models import Account, PhoneToken, utc_now
from app.accounts.hashing import hash_secret
from app.models.device import Device


async def create_phone(
    sign_in: AsyncSession, account_id: str, name: str
) -> tuple[PhoneToken, str]:
    token = secrets.token_urlsafe(32)
    phone = PhoneToken(account_id=account_id, name=name, token_hash=hash_secret(token))
    sign_in.add(phone)
    await sign_in.flush()
    return phone, token


async def account_for_token(sign_in: AsyncSession, token: str) -> Account | None:
    """The account a phone's token opens, if the token is good."""
    phone = (await sign_in.execute(select(PhoneToken).where(
        PhoneToken.token_hash == hash_secret(token), PhoneToken.revoked.is_(False)
    ))).scalar_one_or_none()
    if phone is None:
        return None
    now = utc_now()
    if phone.last_seen_at is None or now - phone.last_seen_at > timedelta(minutes=1):
        phone.last_seen_at = now
        await sign_in.commit()
    return await sign_in.get(Account, phone.account_id)


async def forget_phone(sign_in: AsyncSession, token: str) -> None:
    """The phone signed out: its token opens nothing from now on."""
    phone = (await sign_in.execute(select(PhoneToken).where(
        PhoneToken.token_hash == hash_secret(token)))).scalar_one_or_none()
    if phone is not None:
        phone.revoked = True
        await sign_in.commit()


async def copy_old_devices(dbs: Databases, account: Account) -> int:
    """Carry over tokens made before accounts, so the owner's phone keeps working."""
    async with dbs.session(account) as session:
        devices = list((await session.execute(select(Device))).scalars())
    if not devices:
        return 0
    async with dbs.sign_in() as sign_in:
        known = set((await sign_in.execute(select(PhoneToken.token_hash))).scalars())
        new = [d for d in devices if d.token_hash not in known]
        sign_in.add_all([
            PhoneToken(account_id=account.id, name=d.name, token_hash=d.token_hash,
                       revoked=bool(d.revoked), created_at=d.created_at,
                       last_seen_at=d.last_seen_at)
            for d in new
        ])
        await sign_in.commit()
    return len(new)
