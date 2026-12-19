"""What the server remembers about each account while it runs.

Kept per account, so one person's sync or correction never blocks, or shows
up for, anyone else. Lost on a restart, which is fine.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import datetime

from sqlalchemy.ext.asyncio import AsyncSession


@dataclass
class AccountState:
    changes: int = 0
    last_sync_finished: datetime | None = None
    sync_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    relabel_lock: asyncio.Lock = field(default_factory=asyncio.Lock)


_states: dict[str, AccountState] = {}


def state_for(account_id: str) -> AccountState:
    return _states.setdefault(account_id, AccountState())


def state_of(session: AsyncSession) -> AccountState:
    """The state of the account this session belongs to."""
    return state_for(session.info["account_id"])


def forget_state(account_id: str) -> None:
    _states.pop(account_id, None)
