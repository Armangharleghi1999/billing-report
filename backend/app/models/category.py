from datetime import datetime

from sqlalchemy import Boolean, DateTime, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base

# What a category means for the money in it. Behaviour comes from `kind`,
# never from the name, so categories can be renamed freely.
CATEGORY_KINDS = ("spend", "income", "salary", "internal")


class Category(Base):
    """A label for payments (rules v2). Replaces free-text category names.

    `key` is stable: `groceries` for shipped categories, `custom-<uuid>` for
    the user's own. Shipped categories can be hidden but not deleted.
    """

    __tablename__ = "categories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    key: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    kind: Mapped[str] = mapped_column(String, nullable=False, default="spend")
    hidden: Mapped[bool] = mapped_column(Boolean, default=False)
    shipped: Mapped[bool] = mapped_column(Boolean, default=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
