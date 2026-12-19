"""Tables of the sign-in database. They never hold financial data."""

from __future__ import annotations

import secrets
from datetime import UTC, datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class SignInBase(DeclarativeBase):
    """Separate from `app.models.Base`, so neither database gets the other's tables."""


def utc_now() -> datetime:
    """Now in UTC, without a time zone: what SQLite stores."""
    return datetime.now(UTC).replace(tzinfo=None)


def new_id() -> str:
    return secrets.token_hex(8)


class Account(SignInBase):
    """A Pots account: one set of pots and payments, in its own file."""

    __tablename__ = "accounts"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String, nullable=False)
    # Relative to the data folder: "spending.db" or "accounts/<id>.db"
    database_file: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    plan: Mapped[str] = mapped_column(String, nullable=False, default="free")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=utc_now)
    last_active_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class PhoneToken(SignInBase):
    """Lets the iPhone app or the Apple Pay Shortcut into one account's phone API.

    Only the SHA-256 hash of the token is kept. Revoked tokens stay listed, so
    they're never copied back from an older database.
    """

    __tablename__ = "phone_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String, nullable=False)
    token_hash: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    revoked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=utc_now)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
