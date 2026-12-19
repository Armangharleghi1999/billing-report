"""Using a link: a new account, a new person in one, or a new passkey."""

from __future__ import annotations

import secrets
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.databases import Databases
from app.accounts.hashing import hash_secret
from app.accounts.invites import InviteGone, claim, open_invite
from app.accounts.models import Account, Invite, Passkey, Person, new_id
from app.accounts.passkeys import (
    PasskeyRefused,
    check_new_passkey,
    new_passkey_options,
    take_challenge,
)
from app.accounts.setup import create_database, remove_database


async def person_for(sign_in: AsyncSession, invite: Invite) -> Person | None:
    """Who a new-passkey link is for."""
    if invite.kind != "passkey":
        return None
    person = await sign_in.get(Person, invite.person_id or "")
    if person is None:
        raise InviteGone("This link is for someone who is no longer here.")
    return person


async def existing_passkeys(sign_in: AsyncSession, person_id: str) -> list[bytes]:
    return list((await sign_in.execute(
        select(Passkey.credential_id).where(Passkey.person_id == person_id))).scalars())


async def sign_up_options(sign_in: AsyncSession, code: str, name: str) -> dict[str, Any]:
    invite = await open_invite(sign_in, code)
    person = await person_for(sign_in, invite)
    if person is not None:
        return new_passkey_options(
            "sign-up", name=person.name, user_handle=person.user_handle,
            existing=await existing_passkeys(sign_in, person.id),
            code_hash=invite.code_hash, person_id=person.id)
    return new_passkey_options("sign-up", name=name, user_handle=secrets.token_bytes(32),
                               code_hash=invite.code_hash)


async def sign_up(
    dbs: Databases, sign_in: AsyncSession, code: str, credential: dict[str, Any], label: str
) -> tuple[Person, str]:
    """Do what the link allows. Returns the person, and the kind of link it was.

    A new account's file is made first, then everything in the sign-in
    database in one go. If that fails, the file goes too.
    """
    challenge, waiting = take_challenge(credential, "sign-up")
    if waiting.code_hash != hash_secret(code.strip()):
        raise PasskeyRefused("another link's challenge")
    invite = await open_invite(sign_in, code)
    person = await person_for(sign_in, invite)
    passkey = check_new_passkey(credential, challenge, label)

    new_account: Account | None = None
    if invite.kind == "account":
        account_id = new_id()
        new_account = Account(id=account_id, name=waiting.name,
                              database_file=f"accounts/{account_id}.db")
        await create_database(dbs, new_account)
    try:
        await claim(sign_in, invite)
        if new_account is not None:
            sign_in.add(new_account)
            await sign_in.flush()
        if person is None:
            person = Person(account_id=new_account.id if new_account else invite.account_id,
                            name=waiting.name, user_handle=waiting.user_handle,
                            is_owner=invite.kind == "owner")
            sign_in.add(person)
            await sign_in.flush()
        if invite.kind == "owner":
            first = await sign_in.get(Account, person.account_id)
            if first is not None:
                first.name = person.name
        passkey.person_id = person.id
        sign_in.add(passkey)
        await sign_in.commit()
    except Exception:
        await sign_in.rollback()
        if new_account is not None:
            await remove_database(dbs, new_account)
        raise
    return person, invite.kind
