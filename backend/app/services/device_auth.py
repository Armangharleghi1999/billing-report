"""Single-user device tokens for the phone API.

A token is 32 random bytes, shown once when created. The database keeps
only its SHA-256 hash. The phone sends `Authorization: Bearer <token>`.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_session
from app.models.device import Device
from app.services.clock import local_now


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def create_device(session: AsyncSession, name: str) -> tuple[Device, str]:
    token = secrets.token_urlsafe(32)
    device = Device(name=name, token_hash=hash_token(token))
    session.add(device)
    await session.flush()
    return device, token


async def require_device(
    request: Request, session: AsyncSession = Depends(get_session)
) -> Device | None:
    if not settings.DEVICE_AUTH_ENABLED:
        return None
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(401, "Missing device token", {"WWW-Authenticate": "Bearer"})
    digest = hash_token(token.strip())
    devices = (
        (await session.execute(select(Device).where(Device.revoked == False)))
        .scalars()
        .all()
    )
    for device in devices:
        if hmac.compare_digest(device.token_hash, digest):
            device.last_seen_at = local_now()
            await session.commit()
            return device
    raise HTTPException(401, "Invalid device token", {"WWW-Authenticate": "Bearer"})
