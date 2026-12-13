from datetime import datetime
from decimal import Decimal

from sqlalchemy import DateTime, ForeignKey, Integer, Numeric, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class PotBudget(Base):
    """A pot's budget from one month on, until a later month has its own.

    A month with no row here before it uses the pot's `monthly_budget`, so
    saving a budget never rewrites past months.
    """

    __tablename__ = "pot_budgets"
    __table_args__ = (UniqueConstraint("pot_id", "month"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    pot_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("pots.id", ondelete="CASCADE"), nullable=False
    )
    month: Mapped[str] = mapped_column(String(7), nullable=False)  # "2027-01"
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.now(), onupdate=func.now()
    )
