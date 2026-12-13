from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        Index(
            "ux_transactions_account_provider_txn",
            "account_id",
            "provider_txn_id",
            unique=True,
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    statement_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("statements.id"), nullable=False
    )
    date: Mapped[date] = mapped_column(Date, nullable=False)
    description: Mapped[str] = mapped_column(String, nullable=False)
    merchant: Mapped[str | None] = mapped_column(String, nullable=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    currency: Mapped[str] = mapped_column(String, default="USD")
    category: Mapped[str | None] = mapped_column(String, nullable=True)
    category_source: Mapped[str] = mapped_column(String, default="rule")
    is_credit: Mapped[bool] = mapped_column(Boolean, default=False)
    dedup_hash: Mapped[str | None] = mapped_column(String, unique=True, nullable=True)
    # --- Live bank sync (NULL for rows imported from PDF statements) ---
    account_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("bank_accounts.id"), nullable=True
    )
    provider_txn_id: Mapped[str | None] = mapped_column(String, nullable=True)
    status: Mapped[str] = mapped_column(String, default="booked")  # booked|pending
    # Pot override: set by the user ('manual') or an income rule ('rule').
    # NULL means the pot follows the category.
    pot_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("pots.id", ondelete="SET NULL"), nullable=True
    )
    pot_source: Mapped[str | None] = mapped_column(String, nullable=True)
    # Counts in this month's pots ("2026-04") instead of the month it was paid,
    # e.g. a friend's June payback reconciling April. Pots only; charts keep
    # the real date.
    pot_month: Mapped[str | None] = mapped_column(String(7), nullable=True)
    # Dismissed from To review (with no suggestion to accept). Relabelling
    # leaves it alone; it still counts as unconfirmed in the default pot.
    review_dismissed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # --- Rules v2 labelling (filled by app/labelling; see docs/rules-v2-design.md).
    # Until switch-over these are a shadow of the old `category`, which the app
    # still reads.
    counterparty: Mapped[str | None] = mapped_column(String, nullable=True)
    reference: Mapped[str | None] = mapped_column(String, nullable=True)
    processor: Mapped[str | None] = mapped_column(String, nullable=True)
    txn_type: Mapped[str | None] = mapped_column(String, nullable=True)
    merchant_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("merchants.id", ondelete="SET NULL"), nullable=True
    )
    category_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("categories.id", ondelete="SET NULL"), nullable=True
    )
    suggested_category_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("categories.id", ondelete="SET NULL"), nullable=True
    )
    label_state: Mapped[str | None] = mapped_column(String, nullable=True)  # confirmed|suggested|unknown
    label_source: Mapped[str | None] = mapped_column(String, nullable=True)
    label_rule_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("rules.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    statement: Mapped["Statement"] = relationship(
        back_populates="transactions"
    )  # noqa: F821
