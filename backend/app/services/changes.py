"""A version that changes whenever data does, so open web pages can reload.

Bumped after every successful write to the API (from any device) and after a
bank sync that brought something new. Kept in memory: the server runs as one
process, and the start-up id makes a restart look like a change too.
"""

import uuid

_STARTED = uuid.uuid4().hex[:8]
_count = 0


def bump() -> None:
    global _count
    _count += 1


def current() -> str:
    return f"{_STARTED}-{_count}"
