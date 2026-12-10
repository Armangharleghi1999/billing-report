from datetime import datetime
from decimal import Decimal

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, Numeric, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class IncomeRule(Base):
    """Allocates incoming money to a pot.

    Matches when `pattern` (case-insensitive regex) is found in the
    transaction description and, if `amount` is set, the amount is exactly
    that value. Example: pattern "J SMITH", amount 750.00 -> Rent & bills.
    """

    __tablename__ = "income_rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    pattern: Mapped[str] = mapped_column(String, nullable=False)
    amount: Mapped[Decimal | None] = mapped_column(Numeric(10, 2), nullable=True)
    pot_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("pots.id", ondelete="CASCADE"), nullable=False
    )
    priority: Mapped[int] = mapped_column(Integer, default=0)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
