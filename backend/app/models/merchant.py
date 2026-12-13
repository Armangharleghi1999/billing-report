from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base


class Merchant(Base):
    """A business, or a person you send money to or get money from (a payee).

    Payments are resolved to one of these by the labelling pipeline, so "all
    Tesco payments" is a query rather than a regular expression.

    `default_category_id` is the confirmed "usually" for money going out (and
    for refunds from a business). `default_in_category_id` is the same for
    money coming in; a payee can have both ("Paid to people" when you pay
    them, "Money from people" when they pay you).
    """

    __tablename__ = "merchants"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    # "m:TESCO" or "p:J SMITH": the namespace keeps a payee and a business
    # with the same name apart.
    key: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    display_name: Mapped[str] = mapped_column(String, nullable=False)
    list_id: Mapped[str | None] = mapped_column(String, nullable=True)
    is_payee: Mapped[bool] = mapped_column(Boolean, default=False)
    default_category_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("categories.id", ondelete="SET NULL"), nullable=True
    )
    default_in_category_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("categories.id", ondelete="SET NULL"), nullable=True
    )
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # Generic retailers and payment platforms: never get a default, every
    # payment is reviewed (and can be split) unless a rule confirms it.
    always_review: Mapped[bool] = mapped_column(Boolean, default=False)
    created_from: Mapped[str] = mapped_column(String, default="pipeline")
    # Where the usual category came from: rule (an old rule converted),
    # history (90% of past payments agreed), decision, review, correction.
    default_source: Mapped[str | None] = mapped_column(String, nullable=True)
    # When you checked a learned default on "Check what we learned".
    checked_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # Merged into another merchant (Labelling › Merchants). Kept as a redirect
    # rather than deleted, so a list match or old key still finds the merchant
    # it was merged into.
    merged_into_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("merchants.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    aliases: Mapped[list["MerchantAlias"]] = relationship(
        back_populates="merchant", cascade="all, delete-orphan", lazy="selectin"
    )


class MerchantAlias(Base):
    """A cleaned name that resolves to a merchant (whole-word prefix match).

    The longest alias that is a whole-word prefix of a payment's cleaned name
    wins, so `TESCO PFS` beats `TESCO`.
    """

    __tablename__ = "merchant_aliases"
    __table_args__ = (UniqueConstraint("namespace", "alias"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    merchant_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("merchants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    namespace: Mapped[str] = mapped_column(String, nullable=False)  # merchant | payee
    alias: Mapped[str] = mapped_column(String, nullable=False)
    source: Mapped[str] = mapped_column(String, default="pipeline")  # pipeline|migration|merge|user

    merchant: Mapped[Merchant] = relationship(back_populates="aliases")
