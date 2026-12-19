"""Links that let someone in: each works once, and not after it expires."""

from __future__ import annotations

import secrets
from datetime import timedelta

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.databases import Databases
from app.accounts.hashing import hash_secret
from app.accounts.models import Account, Invite, Passkey, Person, utc_now
from app.config import settings

LASTS = timedelta(days=7)
FIRST_START_LASTS = timedelta(hours=24)


class InviteGone(Exception):
    """The link was used, has expired, or never existed. The message is for the person."""


async def make_invite(
    sign_in: AsyncSession, kind: str, *, account_id: str | None = None,
    person_id: str | None = None, invited_by: str | None = None, note: str | None = None,
    lasts: timedelta = LASTS,
) -> tuple[Invite, str]:
    """A new link. The code sits after the #, so it never reaches a server's log."""
    code = secrets.token_urlsafe(32)
    invite = Invite(code_hash=hash_secret(code), kind=kind, account_id=account_id,
                    person_id=person_id, invited_by=invited_by, note=note,
                    expires_at=utc_now() + lasts)
    sign_in.add(invite)
    await sign_in.flush()
    return invite, f"{settings.public_origin}/join#{code}"


def _gone(invite: Invite | None) -> InviteGone:
    who = (invite.invited_by if invite else None) or "the person who sent it"
    used = invite is not None and invite.used_at is not None
    if invite is not None and invite.kind == "owner":
        if used:
            return InviteGone("This link has already been used. Sign in instead.")
        return InviteGone("This link has expired. Restart Pots and look for a new one in its log.")
    if used:
        return InviteGone(f"This invite has already been used. Ask {who} for a new one.")
    return InviteGone(f"This invite has expired. Ask {who} for a new one.")


async def open_invite(sign_in: AsyncSession, code: str) -> Invite:
    invite = (await sign_in.execute(
        select(Invite).where(Invite.code_hash == hash_secret(code.strip()))
    )).scalar_one_or_none()
    if invite is None or invite.used_at is not None or invite.expires_at <= utc_now():
        raise _gone(invite)
    return invite


async def claim(sign_in: AsyncSession, invite: Invite) -> None:
    """Mark the link used. Of two people racing for it, only one can."""
    done = await sign_in.execute(
        update(Invite).where(Invite.id == invite.id, Invite.used_at.is_(None))
        .values(used_at=utc_now()).execution_options(synchronize_session=False))
    if done.rowcount != 1:
        raise InviteGone("This invite has already been used. Ask for a new one.")


async def first_start_link(dbs: Databases) -> str | None:
    """While nobody can sign in yet: a link that makes this server's owner."""
    accounts = await dbs.accounts()
    async with dbs.sign_in() as sign_in:
        if not accounts or await sign_in.scalar(select(func.count()).select_from(Passkey)):
            return None
        # One link at a time: the newest start's.
        await sign_in.execute(delete(Invite).where(Invite.kind == "owner"))
        _, url = await make_invite(sign_in, "owner", account_id=accounts[0].id,
                                   lasts=FIRST_START_LASTS)
        await sign_in.commit()
    return url


async def show_first_start_link(dbs: Databases) -> None:
    if link := await first_start_link(dbs):
        # Printed, not logged, so it shows whatever the log level is.
        print("\nNobody can sign in to Pots yet. Open this link to set it up. "
              f"It works once, for 24 hours:\n\n  {link}\n", flush=True)


async def owner_of(sign_in: AsyncSession) -> Person | None:
    return (await sign_in.execute(
        select(Person).where(Person.is_owner).order_by(Person.created_at)
    )).scalars().first()


async def find_person(sign_in: AsyncSession, wanted: str) -> list[tuple[Person, Account]]:
    rows = await sign_in.execute(
        select(Person, Account).join(Account, Account.id == Person.account_id)
        .where((Person.id == wanted) | (Person.name == wanted)))
    return [(p, a) for p, a in rows]
