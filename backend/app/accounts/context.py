"""Who a request is from, and so whose data it gets.

A browser shows its sign-in cookie. A phone shows its token, which only opens
`/api/app`. Every data route depends on `current_account`.
"""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request

from app.accounts.databases import Databases, get_databases
from app.accounts.models import Account, Person
from app.accounts.phones import account_for_token
from app.accounts.sessions import cookie_name, who_is

PHONE_API = "/api/app/"
WRITES = {"POST", "PUT", "PATCH", "DELETE"}


@dataclass
class SignedIn:
    account: Account
    person: Person


async def signed_in(
    request: Request, dbs: Databases = Depends(get_databases)
) -> SignedIn:
    """The person at this browser. 401 if nobody is signed in."""
    async with dbs.sign_in() as sign_in:
        found = await who_is(sign_in, request.cookies.get(cookie_name()))
    if found is None:
        raise HTTPException(401, "Sign in to see your pots")
    # Browsers say which address every write comes from. The middleware refuses
    # the wrong ones; a cookie with no address at all isn't from a browser.
    if request.method in WRITES and "origin" not in request.headers:
        raise HTTPException(403, "This didn't come from Pots")
    _, person, account = found
    return SignedIn(account, person)


async def require_owner(who: SignedIn = Depends(signed_in)) -> Person:
    """The person who looks after this server."""
    if not who.person.is_owner:
        raise HTTPException(403, "Only the owner can do this")
    return who.person


async def _from_phone(request: Request, dbs: Databases) -> Account:
    scheme, _, token = request.headers["authorization"].partition(" ")
    account = None
    if scheme.lower() == "bearer" and token.strip():
        async with dbs.sign_in() as sign_in:
            account = await account_for_token(sign_in, token.strip())
    if account is None:
        raise HTTPException(401, "Invalid device token", {"WWW-Authenticate": "Bearer"})
    return account


async def current_account(
    request: Request, dbs: Databases = Depends(get_databases)
) -> Account:
    if request.url.path.startswith(PHONE_API) and "authorization" in request.headers:
        account = await _from_phone(request, dbs)
    else:
        account = (await signed_in(request, dbs)).account
    if account.id in dbs.broken:
        raise HTTPException(503, "Your data can't be opened right now")
    # The middleware that notes changes reads this after the route has run.
    request.state.account_id = account.id
    return account
