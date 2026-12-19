"""One-time codes that carry a sign-in from the phone's browser to the app.

The app makes a secret and opens Pots in the browser with the secret's hash.
The person signs in there as usual and says yes, and the browser opens the app
again with a code. The app sends back the code and the secret, and gets its
token. A code on its own is no use, so it doesn't matter if another app sees it.
Codes work once, for two minutes.
"""

from __future__ import annotations

import base64
import hashlib
import secrets
import time
from dataclasses import dataclass

from app.accounts.hashing import hash_secret

_LASTS = 2 * 60
_MOST_WAITING = 1000


@dataclass
class Waiting:
    account_id: str
    person_id: str
    phone_name: str
    challenge: str
    expires: float


_waiting: dict[str, Waiting] = {}


def make_code(*, account_id: str, person_id: str, phone_name: str, challenge: str) -> str:
    now = time.monotonic()
    for old in [c for c, w in _waiting.items() if w.expires < now]:
        del _waiting[old]
    while len(_waiting) >= _MOST_WAITING:
        del _waiting[next(iter(_waiting))]
    code = secrets.token_urlsafe(32)
    _waiting[hash_secret(code)] = Waiting(
        account_id, person_id, phone_name, challenge, now + _LASTS)
    return code


def take_code(code: str, verifier: str) -> Waiting | None:
    """Who the code is for. It's gone after this, even if the secret is wrong."""
    waiting = _waiting.pop(hash_secret(code), None)
    if waiting is None or waiting.expires < time.monotonic():
        return None
    digest = hashlib.sha256(verifier.encode()).digest()
    made = base64.urlsafe_b64encode(digest).decode().rstrip("=")
    return waiting if secrets.compare_digest(made, waiting.challenge) else None
