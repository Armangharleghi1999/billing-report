"""A phone's token for the "test" account."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.databases import Databases
from app.accounts.models import PhoneToken
from app.accounts.phones import create_phone


async def create_device(session: AsyncSession, name: str) -> tuple[PhoneToken, str]:
    """`session` is the `db_session` fixture, which knows the sign-in database."""
    dbs: Databases = session.info["dbs"]
    async with dbs.sign_in() as sign_in:
        made = await create_phone(sign_in, session.info["account_id"], name)
        await sign_in.commit()
    return made
