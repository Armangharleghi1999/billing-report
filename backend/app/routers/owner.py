"""The owner's page: who is on this server, and the links that let people in.

It never opens an account's database, so it can't show anyone's payments.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, StringConstraints
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.context import require_owner
from app.accounts.databases import Databases, get_databases
from app.accounts.invites import make_invite
from app.accounts.models import Account, Invite, Person, utc_now
from app.accounts.removal import remove_account
from app.routers.account import LinkOut, OpenLinkOut, UtcTime

router = APIRouter(prefix="/api/owner", tags=["owner"], dependencies=[Depends(require_owner)])

# Links that share an account ("join") belong to the people in it, not here.
LINKS = ("account", "passkey")


class InviteIn(BaseModel):
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)] = ""


class OwnerLinkOut(OpenLinkOut):
    kind: str  # account | passkey
    note: str | None  # who it's for


class PersonOnServer(BaseModel):
    id: str
    name: str
    is_owner: bool


class AccountOnServer(BaseModel):
    id: str
    name: str
    people: list[PersonOnServer]
    plan: str
    created_at: UtcTime
    last_active_at: UtcTime | None
    size: int  # bytes
    is_yours: bool


class ConfirmIn(BaseModel):
    confirm: str


def _size(dbs: Databases, account: Account) -> int:
    path = dbs.file_of(account)
    return path.stat().st_size if path.exists() else 0


@router.get("/accounts", response_model=list[AccountOnServer])
async def list_accounts(
    owner: Person = Depends(require_owner), dbs: Databases = Depends(get_databases)
) -> list[AccountOnServer]:
    accounts = await dbs.accounts()
    async with dbs.sign_in() as sign_in:
        people = list((await sign_in.execute(
            select(Person).order_by(Person.created_at, Person.id))).scalars())
    return [AccountOnServer(
        id=a.id, name=a.name, plan=a.plan, created_at=a.created_at,
        last_active_at=a.last_active_at, size=_size(dbs, a), is_yours=a.id == owner.account_id,
        people=[PersonOnServer.model_validate(p, from_attributes=True)
                for p in people if p.account_id == a.id],
    ) for a in accounts]


@router.delete("/accounts/{account_id}", status_code=204)
async def delete_account(
    account_id: str, body: ConfirmIn, owner: Person = Depends(require_owner),
    dbs: Databases = Depends(get_databases),
) -> None:
    """Delete someone's account for good. The body holds its name, to be sure."""
    async with dbs.sign_in() as sign_in:
        account = await sign_in.get(Account, account_id)
    if account is None:
        raise HTTPException(404, "That account is already gone")
    if account.id == owner.account_id:
        raise HTTPException(409, "Delete your own account on the Account page")
    if body.confirm.strip().casefold() != account.name.strip().casefold():
        raise HTTPException(400, "That isn't the account's name")
    await remove_account(dbs, account)


async def _open_links(sign_in: AsyncSession) -> list[Invite]:
    return list((await sign_in.execute(select(Invite).where(
        Invite.kind.in_(LINKS), Invite.used_at.is_(None), Invite.expires_at > utc_now(),
    ).order_by(Invite.created_at, Invite.id))).scalars())


@router.get("/invites", response_model=list[OwnerLinkOut])
async def list_invites(dbs: Databases = Depends(get_databases)) -> list[OwnerLinkOut]:
    async with dbs.sign_in() as sign_in:
        return [OwnerLinkOut.model_validate(i, from_attributes=True)
                for i in await _open_links(sign_in)]


@router.post("/invites", response_model=LinkOut)
async def invite(
    body: InviteIn, owner: Person = Depends(require_owner),
    dbs: Databases = Depends(get_databases),
) -> LinkOut:
    """A link for one new account. Shown once."""
    async with dbs.sign_in() as sign_in:
        made, url = await make_invite(
            sign_in, "account", invited_by=owner.name, note=body.note or None)
        await sign_in.commit()
    return LinkOut(id=made.id, url=url, expires_at=made.expires_at)


@router.delete("/invites/{invite_id}", status_code=204)
async def cancel_invite(invite_id: int, dbs: Databases = Depends(get_databases)) -> None:
    async with dbs.sign_in() as sign_in:
        found = next((i for i in await _open_links(sign_in) if i.id == invite_id), None)
        if found is None:
            raise HTTPException(404, "That link is already gone")
        await sign_in.delete(found)
        await sign_in.commit()


@router.post("/people/{person_id}/passkey-link", response_model=LinkOut)
async def passkey_link(
    person_id: str, owner: Person = Depends(require_owner),
    dbs: Databases = Depends(get_databases),
) -> LinkOut:
    """For someone who lost theirs: a link that adds a new passkey for them."""
    async with dbs.sign_in() as sign_in:
        person = await sign_in.get(Person, person_id)
        if person is None:
            raise HTTPException(404, "They're no longer here")
        made, url = await make_invite(sign_in, "passkey", person_id=person.id,
                                      invited_by=owner.name, note=person.name)
        await sign_in.commit()
    return LinkOut(id=made.id, url=url, expires_at=made.expires_at)
