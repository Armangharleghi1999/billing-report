from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator


class PotOut(BaseModel):
    id: int
    name: str
    budget: Decimal
    spent: Decimal
    pending: (
        Decimal  # part of spent not yet booked by the bank (pending or Apple Pay tap)
    )
    income: Decimal
    net_spent: Decimal  # spent - income: what the pot has really used
    remaining: Decimal  # budget - net_spent
    unconfirmed: Decimal = Decimal(0)  # part of spent waiting in To review
    upfront: Decimal = Decimal(0)  # part of spent paid upfront: left out of the pace
    used_fraction: float  # net_spent / budget
    status: str  # ok | ahead | over
    is_default: bool = False  # catches spending whose category has no pot


class AccountOut(BaseModel):
    id: int
    name: str
    institution: str | None
    balance: Decimal | None
    last_synced_at: datetime | None
    last_sync_error: str | None
    wallet_card_names: str | None


class NoPotCategoryOut(BaseModel):
    """A category with money in it this month but no pot: give it one."""

    category_id: int
    name: str
    money_in: Decimal
    payments_in: int
    money_out: Decimal
    payments_out: int


class PotsOut(BaseModel):
    month: str
    day_of_month: int
    days_in_month: int
    month_fraction: float
    total_budget: Decimal
    total_spent: Decimal
    total_income: Decimal
    total_remaining: Decimal
    salary: Decimal
    unallocated_income: Decimal
    unallocated_count: int
    unpotted_spend: Decimal
    unconfirmed_spend: Decimal = Decimal(0)  # spending waiting in To review
    categories_without_pot: list[NoPotCategoryOut] = []  # A-Z
    pots: list[PotOut]
    accounts: list[AccountOut]
    last_synced_at: datetime | None


class SplitOut(BaseModel):
    pot_id: int
    amount: Decimal


class ItemOut(BaseModel):
    kind: str  # transaction | tap
    id: int
    date: date
    description: str
    merchant: str | None
    amount: Decimal
    is_credit: bool
    status: str  # booked | pending | tap
    category: str | None  # the confirmed category
    category_id: int | None = None
    label_state: str | None = None  # confirmed | suggested | unknown
    suggested_category: str | None = None
    suggested_category_id: int | None = None
    merchant_id: int | None = None
    why: str | None = None
    pot_id: int | None = None
    pot_source: str | None
    pot_month: str | None = None  # counts in this month's pots, not the paid month
    card_name: str | None = None
    # Where the row comes from: bank (live sync), amex statement,
    # chase statement, or apple pay
    origin: str | None = None
    # Customise allocation: the pots this payment is split across
    splits: list[SplitOut] = []
    # In a pot's list: the part of this payment that is in that pot
    pot_amount: Decimal | None = None


class TapIn(BaseModel):
    """What the iOS Shortcuts 'Transaction' automation posts.

    Shortcuts sends the amount as text such as "£12.50"; numbers work too.
    """

    amount: str | float
    merchant: str = Field(default="Unknown", max_length=200)
    card: str = Field(default="Unknown card", max_length=200)
    occurred_at: datetime | None = None


class TapOut(BaseModel):
    tap_id: int
    status: str
    amount: Decimal
    currency: str
    category: str | None
    pot_id: int | None = None
    pot_name: str | None
    pot_remaining: Decimal | None
    message: str  # ready to show in a notification


class SetPotIn(BaseModel):
    pot_id: int | None = None
    # For incoming money: also make a rule for this payer.
    save_rule: bool = False
    # When saving a rule, require this exact amount too (standing orders).
    match_amount: bool = False


class PotMonthIn(BaseModel):
    """The month whose pots a payment counts in; null for the month it was paid."""

    month: str | None = Field(None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$")


class SplitIn(BaseModel):
    pot_id: int
    amount: Decimal = Field(gt=0, decimal_places=2)


class SplitsIn(BaseModel):
    splits: list[SplitIn]


class PotBudgetIn(BaseModel):
    monthly_budget: Decimal = Field(ge=0)


class PotBudgetItem(BaseModel):
    pot_id: int
    monthly_budget: Decimal = Field(ge=0, decimal_places=2)


class PotBudgetsIn(BaseModel):
    """Edit pots: every changed pot's budget, saved together."""

    budgets: list[PotBudgetItem] = Field(min_length=1)

    @field_validator("budgets")
    @classmethod
    def one_entry_per_pot(cls, budgets: list[PotBudgetItem]) -> list[PotBudgetItem]:
        ids = [b.pot_id for b in budgets]
        if len(set(ids)) != len(ids):
            raise ValueError("each pot can appear only once")
        return budgets


class RefreshOut(BaseModel):
    synced: bool
    message: str
    pots: PotsOut
