"""Which account a request is for. Every data route goes through here."""

from __future__ import annotations

from fastapi import Depends, HTTPException, Request

from app.accounts.databases import Databases, get_databases
from app.accounts.models import Account
from app.accounts.phones import account_for_token
from app.config import settings

_PHONE_API = "/api/app/"


async def _from_phone(request: Request, dbs: Databases) -> Account:
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(401, "Missing device token", {"WWW-Authenticate": "Bearer"})
    async with dbs.sign_in() as sign_in:
        account = await account_for_token(sign_in, token.strip())
    if account is None:
        raise HTTPException(401, "Invalid device token", {"WWW-Authenticate": "Bearer"})
    return account


async def current_account(
    request: Request, dbs: Databases = Depends(get_databases)
) -> Account:
    if settings.DEVICE_AUTH_ENABLED and request.url.path.startswith(_PHONE_API):
        account = await _from_phone(request, dbs)
    else:
        accounts = await dbs.accounts()
        if not accounts:
            raise HTTPException(401, "Sign in to see your pots")
        account = accounts[0]
    if account.id in dbs.broken:
        raise HTTPException(503, "Your data can't be opened right now")
    # The middleware that notes changes reads this after the route has run.
    request.state.account_id = account.id
    return account
