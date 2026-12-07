from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class BankAccount(Base):
    """An account linked through an aggregator (Lunch Flow for now)."""

    __tablename__ = "bank_accounts"
    __table_args__ = (UniqueConstraint("provider", "provider_account_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    provider: Mapped[str] = mapped_column(String, nullable=False)  # 'lunchflow'
    provider_account_id: Mapped[str] = mapped_column(String, nullable=False)
    name: Mapped[str] = mapped_column(String, nullable=False)
    institution: Mapped[str | None] = mapped_column(String, nullable=True)
    currency: Mapped[str] = mapped_column(String, default="GBP")
    status: Mapped[str | None] = mapped_column(String, nullable=True)
    # Synthetic statement row that bank transactions hang off, so the existing
    # dashboards and transaction pages show them without schema surgery.
    statement_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("statements.id"), nullable=True
    )
    # Comma-separated, case-insensitive substrings of the Apple Wallet card
    # name(s) for this account, e.g. "chase". Taps on those cards are matched
    # to this account's transactions and replaced by them.
    wallet_card_names: Mapped[str | None] = mapped_column(String, nullable=True)
    balance: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    balance_updated_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_sync_error: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
