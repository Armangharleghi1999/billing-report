"""Tables of the sign-in database. They never hold financial data."""

from __future__ import annotations

import secrets
from datetime import UTC, datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, LargeBinary, String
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


class Person(SignInBase):
    """Someone who signs in to an account. An account can have several people."""

    __tablename__ = "people"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String, nullable=False)
    # What passkeys know this person by: random, so it says nothing about them.
    user_handle: Mapped[bytes] = mapped_column(
        LargeBinary, nullable=False, unique=True, default=lambda: secrets.token_bytes(32))
    # The owner looks after the server: makes invites and new-passkey links.
    is_owner: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=utc_now)


class Passkey(SignInBase):
    """The public half of a passkey. The private half never leaves the person's device."""

    __tablename__ = "passkeys"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    person_id: Mapped[str] = mapped_column(ForeignKey("people.id"), nullable=False, index=True)
    credential_id: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, unique=True)
    public_key: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    sign_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    label: Mapped[str] = mapped_column(String, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=utc_now)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class SignIn(SignInBase):
    """A browser that is signed in. Only the hash of its cookie is kept."""

    __tablename__ = "sign_ins"

    cookie_hash: Mapped[str] = mapped_column(String, primary_key=True)
    person_id: Mapped[str] = mapped_column(ForeignKey("people.id"), nullable=False, index=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), nullable=False, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=utc_now)


class Invite(SignInBase):
    """A link that works once. Only the hash of its code is kept.

    kind: "account" makes a new account, "join" adds a person to `account_id`,
    "passkey" adds a passkey for `person_id`, and "owner" is the first-start
    link that makes this server's owner.
    """

    __tablename__ = "invites"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code_hash: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    kind: Mapped[str] = mapped_column(String, nullable=False)
    account_id: Mapped[str | None] = mapped_column(ForeignKey("accounts.id"), nullable=True)
    person_id: Mapped[str | None] = mapped_column(ForeignKey("people.id"), nullable=True)
    invited_by: Mapped[str | None] = mapped_column(String, nullable=True)
    note: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=utc_now)
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
