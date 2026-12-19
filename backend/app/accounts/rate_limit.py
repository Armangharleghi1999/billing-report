"""A limit on sign-up and sign-in requests, so nobody can hammer them."""

from __future__ import annotations

import time
from collections import deque

MOST = 30
WINDOW = 60.0

_seen: dict[str, deque[float]] = {}


def allowed(address: str) -> bool:
    """Count one request from this address. False once it has made too many."""
    now = time.monotonic()
    for old in [a for a, times in _seen.items() if now - times[-1] > WINDOW]:
        del _seen[old]
    times = _seen.get(address)
    if times is None:
        _seen[address] = deque([now])
        return True
    while times and now - times[0] > WINDOW:
        times.popleft()
    if len(times) >= MOST:
        return False
    times.append(now)
    return True


def forget() -> None:
    _seen.clear()
