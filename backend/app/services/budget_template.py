"""Draft a budget from recurring spending (Budgeting > Create > Auto-generate).

Looks at the last 3 complete calendar months, keeps merchants paid in every
one of them, and proposes each merchant's median monthly spend.
"""

from collections import Counter
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP

from sqlalchemy.ext.asyncio import AsyncSession

from app.schemas.budget import (
    BudgetTemplateCategory,
    BudgetTemplateLineItem,
    BudgetTemplateOut,
)
from app.services.clock import local_today
from app.labelling.categories import load_category_index
from app.services.sources import countable_transactions

MONTHS = 3


def _add_months(year: int, month: int, delta: int) -> tuple[int, int]:
    index = year * 12 + (month - 1) + delta
    return index // 12, index % 12 + 1


async def generate_budget_template(session: AsyncSession) -> BudgetTemplateOut:
    # 1. The last MONTHS complete calendar months: the running month would
    #    make every merchant look cheaper (or absent) than it really is.
    today = local_today()
    last_y, last_m = _add_months(today.year, today.month, -1)
    first_y, first_m = _add_months(last_y, last_m, -(MONTHS - 1))
    range_start = date(first_y, first_m, 1)
    end_y, end_m = _add_months(last_y, last_m, 1)
    range_end = date(end_y, end_m, 1)

    # 2. Spending in that range, counting each payment once where statements
    #    and live bank sync overlap (same rules as the pots).
    txns = await countable_transactions(
        session, range_start, range_end - timedelta(days=1)
    )

    # 3. Per merchant: total per month, and the categories it was filed under
    merchant_months: dict[str, dict[str, Decimal]] = {}
    merchant_cats: dict[str, list[str]] = {}
    cats = await load_category_index(session)
    for t in txns:
        if t.is_credit:
            continue
        # Only spending: a confirmed category, or else the suggestion (this is
        # a draft you edit). Money between your own accounts never counts.
        cid = t.category_id if t.label_state == "confirmed" else t.suggested_category_id
        cat = cats.by_id.get(cid) if cid is not None else None
        if cat is not None and cat.kind != "spend":
            continue
        category = cat.name if cat is not None else "Other"
        merchant = (t.merchant or t.description or "").strip()
        if not merchant:
            continue
        month = f"{t.date.year:04d}-{t.date.month:02d}"
        by_month = merchant_months.setdefault(merchant, {})
        by_month[month] = by_month.get(month, Decimal("0")) + Decimal(t.amount)
        merchant_cats.setdefault(merchant, []).append(category)

    # Months that have any spending at all
    n = len({m for by_month in merchant_months.values() for m in by_month})
    if n == 0:
        return BudgetTemplateOut(months_analyzed=0, categories=[])

    # 5. Keep only merchants appearing in ALL months with data
    recurring = [m for m, mths in merchant_months.items() if len(mths) == n]

    if not recurring:
        return BudgetTemplateOut(months_analyzed=n, categories=[])

    # 6 & 7. Compute median and resolve category
    def median(values: list[Decimal]) -> Decimal:
        s = sorted(values)
        mid = len(s) // 2
        if len(s) % 2 == 1:
            return s[mid]
        return ((s[mid - 1] + s[mid]) / 2).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )

    def mode_category(cats: list[str]) -> str:
        counter = Counter(cats)
        max_count = max(counter.values())
        candidates = sorted(k for k, v in counter.items() if v == max_count)
        return candidates[0]

    # 8. Group by category
    cat_line_items: dict[str, list[BudgetTemplateLineItem]] = {}
    for merchant in recurring:
        monthly_totals = list(merchant_months[merchant].values())
        med = median(monthly_totals).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        category = mode_category(merchant_cats[merchant])
        if category not in cat_line_items:
            cat_line_items[category] = []
        cat_line_items[category].append(
            BudgetTemplateLineItem(merchant=merchant, median_amount=med)
        )

    categories = []
    for category in sorted(cat_line_items.keys()):
        line_items = sorted(cat_line_items[category], key=lambda li: li.merchant)
        projected_total = sum((li.median_amount for li in line_items), Decimal("0"))
        categories.append(
            BudgetTemplateCategory(
                category=category,
                projected_total=projected_total,
                line_items=line_items,
            )
        )

    return BudgetTemplateOut(months_analyzed=n, categories=categories)
