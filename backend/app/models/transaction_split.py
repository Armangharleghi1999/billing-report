from decimal import Decimal

from sqlalchemy import ForeignKey, Integer, Numeric
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class TransactionSplit(Base):
    """Part of one payment given to a pot ("Customise allocation").

    A split payment counts only through its parts, which add up to the whole
    amount: £100 from a friend can be £75 Eating out and £25 Travel.
    """

    __tablename__ = "transaction_splits"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    transaction_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("transactions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    pot_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("pots.id", ondelete="CASCADE"), nullable=False
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
