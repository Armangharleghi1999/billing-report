"""The Account page, and the phones and names on Setup: everything about one account
except its money. Only a signed-in browser gets in; a phone's token doesn't."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from pydantic import BaseModel, PlainSerializer, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts import phone_codes
from app.accounts.context import SignedIn, signed_in
from app.accounts.databases import Databases, get_databases
from app.accounts.invites import make_invite
from app.accounts.models import Account, Invite, Passkey, Person, PhoneToken, utc_now
from app.accounts.passkeys import (
    PasskeyRefused,
    check_new_passkey,
    label_for,
    new_passkey_options,
    take_challenge,
)
from app.accounts.phones import create_phone
from app.accounts.removal import remove_account, remove_person
from app.accounts.sessions import clear_cookie
from app.accounts.sign_up import existing_passkeys
from app.config import settings
from app.database import get_session
from app.labelling.live import relabel
from app.labelling.pipeline import get_owner_names, set_owner_names
from app.routers.auth import PASSKEY_REFUSED, Name, PersonOut, can_connect_bank, person_out
from app.services import bank_connection
from app.services.clock import local_today
from app.services.export import export_zip
from app.services.lunchflow import LunchFlowError
from app.services.sync import sync_all

router = APIRouter(prefix="/api/account", tags=["account"])

# The sign-in database keeps UTC; say so, or browsers read it as local time.
UtcTime = Annotated[datetime, PlainSerializer(lambda t: t.isoformat() + "Z", return_type=str)]
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]


class AccountOut(BaseModel):
    plan: str
    created_at: UtcTime


class NameIn(BaseModel):
    name: Name


class PasskeyOut(BaseModel):
    id: int
    label: str
    created_at: UtcTime
    last_used_at: UtcTime | None


class PasskeyIn(BaseModel):
    credential: dict[str, Any]


class LabelIn(BaseModel):
    label: Label


class MemberOut(PersonOut):
    is_you: bool
    joined_at: UtcTime


class LinkOut(BaseModel):
    id: int
    url: str
    expires_at: UtcTime


class OpenLinkOut(BaseModel):
    id: int
    created_at: UtcTime
    expires_at: UtcTime


class PhoneOut(BaseModel):
    id: int
    name: str
    created_at: UtcTime
    last_seen_at: UtcTime | None


class NewPhoneOut(PhoneOut):
    token: str


class PhoneCodeIn(NameIn):
    # SHA-256 of the app's secret, as unpadded base64url
    challenge: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{43}$")]


class PhoneCodeOut(BaseModel):
    code: str


class NamesBody(BaseModel):
    names: list[Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)]]


# --- you ---------------------------------------------------------------------------


@router.get("", response_model=AccountOut)
async def get_account(who: SignedIn = Depends(signed_in)) -> Account:
    return who.account


@router.patch("/me", response_model=PersonOut)
async def rename_me(
    body: NameIn, who: SignedIn = Depends(signed_in), dbs: Databases = Depends(get_databases)
) -> PersonOut:
    async with dbs.sign_in() as sign_in:
        person = await sign_in.get_one(Person, who.person.id)
        account = await sign_in.get_one(Account, who.account.id)
        # The owner page calls an account by the name of the person who made it.
        if account.name == person.name:
            account.name = body.name
        person.name = body.name
        await sign_in.commit()
    return person_out(person)


def _passkey(p: Passkey) -> PasskeyOut:
    return PasskeyOut.model_validate(p, from_attributes=True)


@router.get("/passkeys", response_model=list[PasskeyOut])
async def list_passkeys(
    who: SignedIn = Depends(signed_in), dbs: Databases = Depends(get_databases)
) -> list[PasskeyOut]:
    async with dbs.sign_in() as sign_in:
        rows = (await sign_in.execute(select(Passkey).where(
            Passkey.person_id == who.person.id).order_by(Passkey.created_at))).scalars()
        return [_passkey(p) for p in rows]


@router.post("/passkeys/options")
async def start_passkey(
    who: SignedIn = Depends(signed_in), dbs: Databases = Depends(get_databases)
) -> dict[str, Any]:
    async with dbs.sign_in() as sign_in:
        existing = await existing_passkeys(sign_in, who.person.id)
    return new_passkey_options("add", name=who.person.name, user_handle=who.person.user_handle,
                               existing=existing, person_id=who.person.id)


@router.post("/passkeys", response_model=PasskeyOut)
async def add_passkey(
    body: PasskeyIn, request: Request, who: SignedIn = Depends(signed_in),
    dbs: Databases = Depends(get_databases),
) -> PasskeyOut:
    try:
        challenge, waiting = take_challenge(body.credential, "add")
        if waiting.person_id != who.person.id:
            raise PasskeyRefused("another person's challenge")
        passkey = check_new_passkey(body.credential, challenge,
                                    label_for(request.headers.get("user-agent", "")))
    except PasskeyRefused:
        raise HTTPException(400, PASSKEY_REFUSED) from None
    async with dbs.sign_in() as sign_in:
        passkey.person_id = who.person.id
        sign_in.add(passkey)
        await sign_in.commit()
    return _passkey(passkey)


async def _my_passkey(sign_in: AsyncSession, who: SignedIn, passkey_id: int) -> Passkey:
    passkey = await sign_in.get(Passkey, passkey_id)
    if passkey is None or passkey.person_id != who.person.id:
        raise HTTPException(404, "That passkey is already gone")
    return passkey


@router.patch("/passkeys/{passkey_id}", response_model=PasskeyOut)
async def rename_passkey(
    passkey_id: int, body: LabelIn, who: SignedIn = Depends(signed_in),
    dbs: Databases = Depends(get_databases),
) -> PasskeyOut:
    async with dbs.sign_in() as sign_in:
        passkey = await _my_passkey(sign_in, who, passkey_id)
        passkey.label = body.label
        await sign_in.commit()
        return _passkey(passkey)


@router.delete("/passkeys/{passkey_id}", status_code=204)
async def remove_passkey(
    passkey_id: int, who: SignedIn = Depends(signed_in), dbs: Databases = Depends(get_databases)
) -> None:
    async with dbs.sign_in() as sign_in:
        passkey = await _my_passkey(sign_in, who, passkey_id)
        if len(await existing_passkeys(sign_in, who.person.id)) == 1:
            raise HTTPException(409, "This is your only passkey. Add another one first.")
        await sign_in.delete(passkey)
        await sign_in.commit()


# --- people ------------------------------------------------------------------------


@router.get("/people", response_model=list[MemberOut])
async def list_people(
    who: SignedIn = Depends(signed_in), dbs: Databases = Depends(get_databases)
) -> list[MemberOut]:
    async with dbs.sign_in() as sign_in:
        people = (await sign_in.execute(select(Person).where(
            Person.account_id == who.account.id).order_by(Person.created_at))).scalars()
        return [MemberOut(id=p.id, name=p.name, is_owner=p.is_owner,
                          is_you=p.id == who.person.id, joined_at=p.created_at) for p in people]


@router.delete("/people/{person_id}", status_code=204)
async def remove_member(
    person_id: str, who: SignedIn = Depends(signed_in), dbs: Databases = Depends(get_databases)
) -> None:
    async with dbs.sign_in() as sign_in:
        person = await sign_in.get(Person, person_id)
        if person is None or person.account_id != who.account.id:
            raise HTTPException(404, "They're already gone")
        if person.id == who.person.id:
            raise HTTPException(409, "You can't remove yourself")
        if person.is_owner:
            raise HTTPException(409, f"{person.name} looks after this Pots, so they stay")
        await remove_person(sign_in, person)
        await sign_in.commit()


def _open_links(account_id: str) -> Any:
    return select(Invite).where(
        Invite.kind == "join", Invite.account_id == account_id,
        Invite.used_at.is_(None), Invite.expires_at > utc_now())


@router.get("/invites", response_model=list[OpenLinkOut])
async def list_links(
    who: SignedIn = Depends(signed_in), dbs: Databases = Depends(get_databases)
) -> list[OpenLinkOut]:
    async with dbs.sign_in() as sign_in:
        rows = (await sign_in.execute(
            _open_links(who.account.id).order_by(Invite.created_at))).scalars()
        return [OpenLinkOut.model_validate(i, from_attributes=True) for i in rows]


@router.post("/invites", response_model=LinkOut)
async def invite_to_share(
    who: SignedIn = Depends(signed_in), dbs: Databases = Depends(get_databases)
) -> LinkOut:
    """A link for one more person to share these pots. Shown once."""
    async with dbs.sign_in() as sign_in:
        invite, url = await make_invite(sign_in, "join", account_id=who.account.id,
                                        invited_by=who.person.name)
        await sign_in.commit()
    return LinkOut(id=invite.id, url=url, expires_at=invite.expires_at)


@router.delete("/invites/{invite_id}", status_code=204)
async def cancel_link(
    invite_id: int, who: SignedIn = Depends(signed_in), dbs: Databases = Depends(get_databases)
) -> None:
    async with dbs.sign_in() as sign_in:
        invite = (await sign_in.execute(
            _open_links(who.account.id).where(Invite.id == invite_id))).scalar_one_or_none()
        if invite is None:
            raise HTTPException(404, "That link is already gone")
        await sign_in.delete(invite)
        await sign_in.commit()


# --- phones ------------------------------------------------------------------------


@router.get("/phones", response_model=list[PhoneOut])
async def list_phones(
    who: SignedIn = Depends(signed_in), dbs: Databases = Depends(get_databases)
) -> list[PhoneOut]:
    async with dbs.sign_in() as sign_in:
        rows = (await sign_in.execute(select(PhoneToken).where(
            PhoneToken.account_id == who.account.id, PhoneToken.revoked.is_(False),
        ).order_by(PhoneToken.created_at))).scalars()
        return [PhoneOut.model_validate(p, from_attributes=True) for p in rows]


@router.post("/phones", response_model=NewPhoneOut)
async def add_phone(
    body: NameIn, who: SignedIn = Depends(signed_in), dbs: Databases = Depends(get_databases)
) -> NewPhoneOut:
    """The answer holds the token: it's the only time it's shown."""
    async with dbs.sign_in() as sign_in:
        phone, token = await create_phone(sign_in, who.account.id, body.name)
        await sign_in.commit()
    return NewPhoneOut(id=phone.id, name=phone.name, created_at=phone.created_at,
                       last_seen_at=None, token=token)


@router.post("/phone-codes", response_model=PhoneCodeOut)
async def let_phone_in(body: PhoneCodeIn, who: SignedIn = Depends(signed_in)) -> PhoneCodeOut:
    """Yes to the phone app that opened this browser. It swaps the code for a token."""
    return PhoneCodeOut(code=phone_codes.make_code(
        account_id=who.account.id, person_id=who.person.id, phone_name=body.name,
        challenge=body.challenge))


@router.delete("/phones/{phone_id}", status_code=204)
async def remove_phone(
    phone_id: int, who: SignedIn = Depends(signed_in), dbs: Databases = Depends(get_databases)
) -> None:
    async with dbs.sign_in() as sign_in:
        phone = await sign_in.get(PhoneToken, phone_id)
        if phone is None or phone.account_id != who.account.id:
            raise HTTPException(404, "That phone is already gone")
        phone.revoked = True
        await sign_in.commit()


# --- names on your bank accounts ---------------------------------------------------


@router.get("/owner-names", response_model=NamesBody)
async def get_names(session: AsyncSession = Depends(get_session)) -> NamesBody:
    return NamesBody(names=await get_owner_names(session))


@router.put("/owner-names", response_model=NamesBody)
async def save_names(
    body: NamesBody, session: AsyncSession = Depends(get_session)
) -> NamesBody:
    """A payment to one of these is probably to yourself, so label every payment again."""
    await set_owner_names(session, body.names)
    await session.commit()
    await relabel(session)
    return NamesBody(names=await get_owner_names(session))


# --- your data ---------------------------------------------------------------------


class DeleteIn(BaseModel):
    confirm: Literal["delete"]


@router.get("/export")
async def download_everything(
    who: SignedIn = Depends(signed_in), session: AsyncSession = Depends(get_session),
    dbs: Databases = Depends(get_databases),
) -> Response:
    content = await export_zip(session, dbs.file_of(who.account))
    return Response(content, media_type="application/zip", headers={
        "Content-Disposition": f'attachment; filename="pots-{local_today()}.zip"',
    })


@router.delete("", status_code=204)
async def delete_account(
    body: DeleteIn, response: Response, who: SignedIn = Depends(signed_in),
    dbs: Databases = Depends(get_databases),
) -> None:
    """Delete this account for everyone in it. It can't be undone."""
    async with dbs.sign_in() as sign_in:
        owner = await sign_in.scalar(select(Person).where(
            Person.account_id == who.account.id, Person.is_owner).limit(1))
        others = await sign_in.scalar(select(func.count()).select_from(Account).where(
            Account.id != who.account.id))
    if owner is not None and not who.person.is_owner:
        raise HTTPException(403, f"Only {owner.name} can delete this account")
    if owner is not None and others:
        raise HTTPException(
            409, "You look after this Pots for other people. Delete their accounts first.")
    await remove_account(dbs, who.account)
    clear_cookie(response)


# --- your bank connection ----------------------------------------------------------


class BankKeyIn(BaseModel):
    key: str


class BankConnectionOut(BaseModel):
    """Never the key itself: once saved, nobody can read it back."""

    allowed: bool  # may this person add or remove one
    can_save: bool  # the server has a SECRET_KEY to lock it with
    connected: bool
    connected_at: datetime | None = None
    problem: str | None = None


class ConnectedOut(BankConnectionOut):
    accounts: list[str]


async def _connection(session: AsyncSession, person: Person) -> dict[str, Any]:
    saved = await bank_connection.connection(session) or {}
    return {
        "allowed": can_connect_bank(person), "can_save": settings.can_keep_secrets,
        "connected": await bank_connection.is_connected(session),
        "connected_at": saved.get("connected_at"), "problem": saved.get("problem"),
    }


def _may_connect(who: SignedIn = Depends(signed_in)) -> Person:
    if not can_connect_bank(who.person):
        raise HTTPException(403, "Only the owner can connect a bank here")
    return who.person


async def _first_sync(dbs: Databases, account: Account) -> None:
    try:
        async with dbs.session(account) as session:
            await sync_all(session, trigger="connect")
    except (LunchFlowError, httpx.HTTPError):
        pass  # the page shows what went wrong; the timer tries again


@router.get("/bank-connection", response_model=BankConnectionOut)
async def get_connection(
    who: SignedIn = Depends(signed_in), session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    return await _connection(session, who.person)


@router.put("/bank-connection", response_model=ConnectedOut)
async def connect_bank(
    body: BankKeyIn, background: BackgroundTasks, person: Person = Depends(_may_connect),
    who: SignedIn = Depends(signed_in), session: AsyncSession = Depends(get_session),
    dbs: Databases = Depends(get_databases),
) -> dict[str, Any]:
    """Check a Lunch Flow key, save it, and start fetching payments."""
    if not settings.can_keep_secrets:
        raise HTTPException(409, "Set SECRET_KEY in the server's settings before saving a key")
    key = body.key.strip()
    if not key or len(key) > 500 or not all("!" <= c <= "~" for c in key):
        raise HTTPException(400, "That doesn't look like a Lunch Flow key")
    try:
        accounts = await bank_connection.LunchFlowClient(api_key=key).list_accounts()
    except LunchFlowError as exc:
        # Anything but a refusal is about the server's settings: say what it said.
        why = "Lunch Flow didn't accept that key" if exc.refused else str(exc)
        raise HTTPException(400, why) from None
    except httpx.HTTPError:
        raise HTTPException(502, "Lunch Flow didn't answer. Try again in a minute.") from None
    await bank_connection.save_key(session, key)
    await session.commit()
    background.add_task(_first_sync, dbs, who.account)
    return {**await _connection(session, person),
            "accounts": [" ".join(x for x in (a.institution, a.name) if x) for a in accounts]}


@router.delete("/bank-connection", response_model=BankConnectionOut)
async def disconnect_bank(
    person: Person = Depends(_may_connect), session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    """Forget the key. Payments already fetched stay."""
    await bank_connection.forget_key(session)
    await session.commit()
    return await _connection(session, person)
