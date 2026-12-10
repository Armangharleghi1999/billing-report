from datetime import datetime
from decimal import Decimal

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, Numeric, String, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base


class Pot(Base):
    """A monthly spending pot covering one or more categories."""

    __tablename__ = "pots"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    monthly_budget: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    # Spending whose category belongs to no pot lands in the default pot.
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    categories: Mapped[list["PotCategory"]] = relationship(
        back_populates="pot", cascade="all, delete-orphan", lazy="selectin"
    )


class PotCategory(Base):
    __tablename__ = "pot_categories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    pot_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("pots.id", ondelete="CASCADE"), nullable=False
    )
    category: Mapped[str] = mapped_column(String, nullable=False, unique=True)

    pot: Mapped[Pot] = relationship(back_populates="categories")
