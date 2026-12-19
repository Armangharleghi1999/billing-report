"""Which account a request is for. Every data route goes through here."""

from __future__ import annotations

from fastapi import Depends, HTTPException, Request

from app.accounts.databases import Databases, get_databases
from app.accounts.models import Account


async def current_account(
    request: Request, dbs: Databases = Depends(get_databases)
) -> Account:
    accounts = await dbs.accounts()
    if not accounts:
        raise HTTPException(401, "Sign in to see your pots")
    account = accounts[0]
    if account.id in dbs.broken:
        raise HTTPException(503, "Your data can't be opened right now")
    # The middleware that notes changes reads this after the route has run.
    request.state.account_id = account.id
    return account
