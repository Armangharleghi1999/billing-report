"""The database session routes use: always the signed-in account's own file."""

from collections.abc import AsyncGenerator

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.context import current_account
from app.accounts.databases import Databases, get_databases
from app.accounts.models import Account


async def get_session(
    account: Account = Depends(current_account),
    dbs: Databases = Depends(get_databases),
) -> AsyncGenerator[AsyncSession, None]:
    async with dbs.session(account) as session:
        yield session
