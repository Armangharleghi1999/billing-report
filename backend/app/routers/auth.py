"""Signing up with an invite link, signing in with a passkey, and signing out."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, StringConstraints
from sqlalchemy import select

from app.accounts import phone_codes, rate_limit
from app.accounts.context import SignedIn, signed_in
from app.accounts.databases import Databases, get_databases
from app.accounts.invites import InviteGone, open_invite
from app.accounts.models import Passkey, Person, utc_now
from app.accounts.passkeys import (
    PasskeyRefused,
    check_sign_in,
    credential_id_of,
    label_for,
    sign_in_options,
    take_challenge,
)
from app.accounts.phones import create_phone
from app.accounts.sessions import (
    clear_cookie,
    cookie_name,
    renew,
    set_cookie,
    sign_out,
    sign_out_everywhere,
    start_sign_in,
    who_is,
)
from app.accounts.sign_up import person_for, sign_up, sign_up_options
from app.config import settings


async def _limit(request: Request) -> None:
    if request.method == "POST":
        address = request.client.host if request.client else "unknown"
        if not rate_limit.allowed(address):
            raise HTTPException(429, "Too many tries. Wait a minute and try again.")


router = APIRouter(prefix="/api/auth", tags=["auth"], dependencies=[Depends(_limit)])

PASSKEY_REFUSED = "That passkey didn't work. Try again."
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]


class PersonOut(BaseModel):
    id: str
    name: str
    is_owner: bool
    can_connect_bank: bool = False


class DevPerson(BaseModel):
    id: str
    name: str


class MeOut(BaseModel):
    person: PersonOut | None
    # Passkeys only work here. The sign-in page says so when it's opened elsewhere.
    address: str
    # With DEV_SIGN_IN: who you can sign in as, without a passkey.
    dev_people: list[DevPerson] | None = None


class CodeIn(BaseModel):
    code: str


class InviteOut(BaseModel):
    kind: str
    invited_by: str | None
    # Who a new-passkey link is for
    name: str | None


class SignUpOptionsIn(CodeIn):
    # Not asked for by a new-passkey link, which already knows it
    name: Name = "You"


class SignUpIn(CodeIn):
    credential: dict[str, Any]


class SignInIn(BaseModel):
    credential: dict[str, Any]


class SignedUpOut(BaseModel):
    person: PersonOut
    kind: str


class PhoneSignIn(BaseModel):
    code: str
    # The secret the app kept to itself; its hash went with the person to the browser
    verifier: str


class PhoneSignedIn(BaseModel):
    token: str
    name: str
    # So the app never shows one account's copy to another
    account: str


class DevSignIn(BaseModel):
    person_id: str


def can_connect_bank(person: Person) -> bool:
    return person.is_owner or settings.LUNCHFLOW_FOR_EVERYONE


def person_out(person: Person) -> PersonOut:
    return PersonOut(id=person.id, name=person.name, is_owner=person.is_owner,
                     can_connect_bank=can_connect_bank(person))


@router.get("/me", response_model=MeOut)
async def me(
    request: Request, response: Response, dbs: Databases = Depends(get_databases)
) -> MeOut:
    """Who is signed in here, if anyone. The web app asks this first."""
    secret = request.cookies.get(cookie_name())
    out = MeOut(person=None, address=settings.public_origin)
    async with dbs.sign_in() as sign_in:
        found = await who_is(sign_in, secret)
        if found is not None:
            current, person, account = found
            out.person = person_out(person)
            if await renew(sign_in, current, account):
                set_cookie(response, secret or "")
        elif settings.DEV_SIGN_IN:
            people = (await sign_in.execute(select(Person).order_by(Person.created_at))).scalars()
            out.dev_people = [DevPerson(id=p.id, name=p.name) for p in people]
    return out


@router.post("/invite", response_model=InviteOut)
async def look_at_invite(body: CodeIn, dbs: Databases = Depends(get_databases)) -> InviteOut:
    async with dbs.sign_in() as sign_in:
        try:
            invite = await open_invite(sign_in, body.code)
            person = await person_for(sign_in, invite)
        except InviteGone as exc:
            raise HTTPException(410, str(exc)) from None
    return InviteOut(kind=invite.kind, invited_by=invite.invited_by,
                     name=person.name if person else None)


@router.post("/sign-up/options")
async def start_sign_up(
    body: SignUpOptionsIn, dbs: Databases = Depends(get_databases)
) -> dict[str, Any]:
    async with dbs.sign_in() as sign_in:
        try:
            return await sign_up_options(sign_in, body.code, body.name)
        except InviteGone as exc:
            raise HTTPException(410, str(exc)) from None


@router.post("/sign-up", response_model=SignedUpOut)
async def finish_sign_up(
    body: SignUpIn, request: Request, response: Response,
    dbs: Databases = Depends(get_databases),
) -> SignedUpOut:
    label = label_for(request.headers.get("user-agent", ""))
    async with dbs.sign_in() as sign_in:
        try:
            person, kind = await sign_up(dbs, sign_in, body.code, body.credential, label)
        except InviteGone as exc:
            raise HTTPException(410, str(exc)) from None
        except PasskeyRefused:
            raise HTTPException(400, PASSKEY_REFUSED) from None
        secret = await start_sign_in(sign_in, person)
        await sign_in.commit()
    set_cookie(response, secret)
    return SignedUpOut(person=person_out(person), kind=kind)


@router.post("/sign-in/options")
async def start_signing_in() -> dict[str, Any]:
    return sign_in_options()


@router.post("/sign-in", response_model=PersonOut)
async def finish_signing_in(
    body: SignInIn, response: Response, dbs: Databases = Depends(get_databases)
) -> PersonOut:
    async with dbs.sign_in() as sign_in:
        try:
            challenge, _ = take_challenge(body.credential, "sign-in")
            row = (await sign_in.execute(
                select(Passkey, Person).join(Person, Person.id == Passkey.person_id)
                .where(Passkey.credential_id == credential_id_of(body.credential))
            )).one_or_none()
            if row is None:
                raise PasskeyRefused("unknown passkey")
            passkey, person = row
            passkey.sign_count = check_sign_in(
                body.credential, challenge, passkey, person.user_handle)
        except PasskeyRefused:
            raise HTTPException(400, PASSKEY_REFUSED) from None
        passkey.last_used_at = utc_now()
        secret = await start_sign_in(sign_in, person)
        await sign_in.commit()
    set_cookie(response, secret)
    return person_out(person)


@router.post("/dev-sign-in", response_model=PersonOut)
async def dev_sign_in(
    body: DevSignIn, response: Response, dbs: Databases = Depends(get_databases)
) -> PersonOut:
    if not settings.DEV_SIGN_IN:
        raise HTTPException(404, "Not Found")
    async with dbs.sign_in() as sign_in:
        person = await sign_in.get(Person, body.person_id)
        if person is None:
            raise HTTPException(404, "No such person")
        secret = await start_sign_in(sign_in, person)
        await sign_in.commit()
    set_cookie(response, secret)
    return person_out(person)


@router.post("/phone", response_model=PhoneSignedIn)
async def sign_in_phone(
    body: PhoneSignIn, dbs: Databases = Depends(get_databases)
) -> PhoneSignedIn:
    """The app swaps the browser's code for its own token. See phone_codes.py."""
    waiting = phone_codes.take_code(body.code, body.verifier)
    async with dbs.sign_in() as sign_in:
        person = await sign_in.get(Person, waiting.person_id) if waiting else None
        if waiting is None or person is None or person.account_id != waiting.account_id:
            raise HTTPException(410, "That sign-in has run out. Try again.")
        _, token = await create_phone(sign_in, waiting.account_id, waiting.phone_name)
        await sign_in.commit()
    return PhoneSignedIn(token=token, name=person.name, account=waiting.account_id)


@router.post("/sign-out", status_code=204)
async def leave(
    request: Request, response: Response, dbs: Databases = Depends(get_databases)
) -> None:
    async with dbs.sign_in() as sign_in:
        await sign_out(sign_in, request.cookies.get(cookie_name()))
    clear_cookie(response)


@router.post("/sign-out-everywhere", status_code=204)
async def leave_everywhere(
    response: Response, who: SignedIn = Depends(signed_in),
    dbs: Databases = Depends(get_databases),
) -> None:
    async with dbs.sign_in() as sign_in:
        await sign_out_everywhere(sign_in, who.person.id)
    clear_cookie(response)
