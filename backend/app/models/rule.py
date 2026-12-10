from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class Rule(Base):
    """A labelling rule (rules v2): "When <conditions> then <actions>".

    Replaces `categorization_rules` and `income_rules`. Rules are ordered by
    `specificity` (computed from the conditions), newest first on a tie;
    there are no priority numbers. See app/labelling/rules.py for the shape
    of `conditions` and `actions`.
    """

    __tablename__ = "rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    conditions: Mapped[dict] = mapped_column(JSON, nullable=False)
    actions: Mapped[dict] = mapped_column(JSON, nullable=False)
    specificity: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_from: Mapped[str] = mapped_column(String, default="editor")  # correction|editor|migration
    note: Mapped[str | None] = mapped_column(String, nullable=True)
    match_count: Mapped[int] = mapped_column(Integer, default=0)
    last_matched_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
