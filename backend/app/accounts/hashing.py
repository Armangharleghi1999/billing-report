"""Random secrets that are handed out once and kept only as a hash."""

from __future__ import annotations

import hashlib


def hash_secret(secret: str) -> str:
    """A plain SHA-256 is enough: these are random, so they can't be guessed."""
    return hashlib.sha256(secret.encode()).hexdigest()
