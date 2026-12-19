"""A version per account that changes whenever its data does, so open web pages can reload.

Bumped after every successful write to the API (from any device) and after a
bank sync that brought something new. Kept in memory: the server runs as one
process, and the start-up id makes a restart look like a change too.
"""

import uuid

from app.accounts.state import state_for

_STARTED = uuid.uuid4().hex[:8]


def bump(account_id: str) -> None:
    state_for(account_id).changes += 1


def current(account_id: str) -> str:
    return f"{_STARTED}-{state_for(account_id).changes}"
