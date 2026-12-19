"""Taking people and accounts away, with everything that lets them in."""

from __future__ import annotations

import logging
import shutil

from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.databases import Databases
from app.accounts.invites import show_first_start_link
from app.accounts.models import Account, Invite, Passkey, Person, PhoneToken, SignIn
from app.accounts.setup import ensure_first_account, remove_database
from app.accounts.state import forget_state, state_for
from app.services.bank_connection import retire_env_key

logger = logging.getLogger(__name__)


async def remove_person(sign_in: AsyncSession, person: Person) -> None:
    """The caller commits. Their passkeys, sign-ins and links stop working at once."""
    for table in (SignIn, Passkey, Invite):
        await sign_in.execute(delete(table).where(table.person_id == person.id))
    await sign_in.delete(person)


async def remove_account(dbs: Databases, account: Account) -> None:
    """Delete an account for good: its payments first, then every way in to them.

    If the file can't be removed, nothing else is, so it can be tried again.
    """
    state = state_for(account.id)
    # Wait for a sync or a relabel to finish. `gone` stops another from starting.
    dbs.gone.add(account.id)
    try:
        async with state.sync_lock, state.relabel_lock:
            await remove_database(dbs, account)
    except Exception:
        dbs.gone.discard(account.id)
        raise
    _remove_copies(dbs, account)
    async with dbs.sign_in() as sign_in:
        people = select(Person.id).where(Person.account_id == account.id)
        await sign_in.execute(delete(Passkey).where(Passkey.person_id.in_(people)))
        await sign_in.execute(delete(Invite).where(
            or_(Invite.account_id == account.id, Invite.person_id.in_(people))))
        for table in (SignIn, PhoneToken, Person):
            await sign_in.execute(delete(table).where(table.account_id == account.id))
        await sign_in.execute(delete(Account).where(Account.id == account.id))
        await sign_in.commit()
    forget_state(account.id)
    dbs.broken.discard(account.id)
    logger.info("Account %s: deleted", account.id)
    if not await dbs.accounts():
        await _start_afresh(dbs)


def _remove_copies(dbs: Databases, account: Account) -> None:
    """The copies and reports Pots made of it along the way."""
    path, folder = dbs.file_of(account), dbs.folder_of(account)
    if path != dbs.first_file:
        shutil.rmtree(folder, ignore_errors=True)
        return
    # The first account's folder is the whole data folder: remove only what Pots
    # made itself, never the backups of the person who runs it.
    for made in [*(folder / "backups").glob(f"{path.stem}-before-rules-v2-*"),
                 *(folder / "reports").glob("rules-v2-shadow-*")]:
        made.unlink(missing_ok=True)


async def _start_afresh(dbs: Databases) -> None:
    """Nobody is left: an empty first account, and a new link to set it up."""
    await ensure_first_account(dbs)
    [account] = await dbs.accounts()
    async with dbs.session(account) as session:
        await retire_env_key(session)  # or the deleted payments would come straight back
        await session.commit()
    await show_first_start_link(dbs)
