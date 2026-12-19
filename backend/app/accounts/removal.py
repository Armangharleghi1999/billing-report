"""Taking people and accounts away, with everything that lets them in."""

from __future__ import annotations

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.models import Invite, Passkey, Person, SignIn


async def remove_person(sign_in: AsyncSession, person: Person) -> None:
    """The caller commits. Their passkeys, sign-ins and links stop working at once."""
    for table in (SignIn, Passkey, Invite):
        await sign_in.execute(delete(table).where(table.person_id == person.id))
    await sign_in.delete(person)
