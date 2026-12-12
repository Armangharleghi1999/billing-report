"""SQL pieces for reports that group payments by their label (rules v2).

Join `Category` with `with_category(query)` and use:

  CATEGORY_NAME  the confirmed category's name; "To review" for spending
                 waiting in To review; "No category" when you sorted it into
                 pots yourself without a category
  IS_SPENDING    money out that counts as spending (anything not confirmed
                 as moving money between your accounts, or as income)
  IS_FROM_PEOPLE money in confirmed as "Money from people"
  IS_INTERNAL    confirmed as moving money between your own accounts
"""

from __future__ import annotations

from sqlalchemy import Select, and_, case, func, literal, or_

from app.labelling.present import NO_CATEGORY, TO_REVIEW
from app.models.category import Category
from app.models.transaction import Transaction


def with_category(query: Select) -> Select:
    return query.outerjoin(Category, Category.id == Transaction.category_id)


_KIND = func.coalesce(Category.kind, literal(""))

CATEGORY_NAME = case(
    (Category.id.is_not(None), Category.name),
    (Transaction.pot_source.in_(("manual", "split")), literal(NO_CATEGORY)),
    else_=literal(TO_REVIEW),
)

IS_INTERNAL = _KIND == "internal"

IS_SPENDING = and_(
    Transaction.is_credit.is_(False),
    or_(Category.id.is_(None), Category.kind == "spend"),
)

IS_FROM_PEOPLE = and_(Transaction.is_credit.is_(True),
                      func.coalesce(Category.key, literal("")) == "from_people")

IS_SALARY = _KIND == "salary"
