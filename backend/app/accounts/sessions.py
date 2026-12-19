"""Signed-in browsers: the cookie, how long it lasts, and who it belongs to."""

from __future__ import annotations

import secrets
from datetime import timedelta

from fastapi import Response
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.hashing import hash_secret
from app.accounts.models import Account, Person, SignIn, utc_now
from app.config import settings

LASTS = timedelta(days=30)
RENEW_AFTER = timedelta(days=1)


def cookie_name() -> str:
    if settings.is_https:
        return "__Host-pots"
    # Cookies ignore the port, so two servers on localhost would share one.
    return "pots-" + (settings.public_origin.rpartition(":")[2].strip("/") or "local")


def set_cookie(response: Response, secret: str) -> None:
    response.set_cookie(
        cookie_name(), secret, max_age=int(LASTS.total_seconds()), path="/",
        httponly=True, samesite="lax", secure=settings.is_https)


def clear_cookie(response: Response) -> None:
    response.delete_cookie(
        cookie_name(), path="/", httponly=True, samesite="lax", secure=settings.is_https)


async def start_sign_in(sign_in: AsyncSession, person: Person) -> str:
    """Remember this browser. Returns the cookie's value."""
    secret = secrets.token_urlsafe(32)
    now = utc_now()
    await sign_in.execute(delete(SignIn).where(SignIn.expires_at < now))
    sign_in.add(SignIn(cookie_hash=hash_secret(secret), person_id=person.id,
                       account_id=person.account_id, expires_at=now + LASTS, last_seen_at=now))
    account = await sign_in.get(Account, person.account_id)
    if account is not None:
        account.last_active_at = now
    return secret


async def who_is(
    sign_in: AsyncSession, secret: str | None
) -> tuple[SignIn, Person, Account] | None:
    if not secret:
        return None
    row = (await sign_in.execute(
        select(SignIn, Person, Account)
        .join(Person, Person.id == SignIn.person_id)
        .join(Account, Account.id == SignIn.account_id)
        .where(SignIn.cookie_hash == hash_secret(secret), SignIn.expires_at > utc_now())
    )).one_or_none()
    return (row[0], row[1], row[2]) if row is not None else None


async def renew(sign_in: AsyncSession, current: SignIn, account: Account) -> bool:
    """Start the 30 days again, at most once a day. True if it did."""
    now = utc_now()
    if now - current.last_seen_at < RENEW_AFTER:
        return False
    current.last_seen_at = now
    current.expires_at = now + LASTS
    account.last_active_at = now
    await sign_in.commit()
    return True


async def sign_out(sign_in: AsyncSession, secret: str | None) -> None:
    if secret:
        await sign_in.execute(delete(SignIn).where(SignIn.cookie_hash == hash_secret(secret)))
        await sign_in.commit()


async def sign_out_everywhere(sign_in: AsyncSession, person_id: str) -> None:
    await sign_in.execute(delete(SignIn).where(SignIn.person_id == person_id))
    await sign_in.commit()
