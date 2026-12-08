from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field


class PotOut(BaseModel):
    id: int
    name: str
    budget: Decimal
    spent: Decimal
    pending: (
        Decimal  # part of spent not yet booked by the bank (pending or Apple Pay tap)
    )
    income: Decimal
    remaining: Decimal
    used_fraction: float  # (spent - income) / budget
    status: str  # ok | ahead | over


class AccountOut(BaseModel):
    id: int
    name: str
    institution: str | None
    balance: Decimal | None
    last_synced_at: datetime | None
    last_sync_error: str | None
    wallet_card_names: str | None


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
    pots: list[PotOut]
    accounts: list[AccountOut]
    last_synced_at: datetime | None


class ItemOut(BaseModel):
    kind: str  # transaction | tap
    id: int
    date: date
    description: str
    merchant: str | None
    amount: Decimal
    is_credit: bool
    status: str  # booked | pending | tap
    category: str | None
    pot_id: int | None = None
    pot_source: str | None
    card_name: str | None = None
    # Where the row comes from: bank (live sync), amex statement,
    # chase statement, or apple pay
    origin: str | None = None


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
    # For incoming money: also create an income rule for this payer.
    save_rule: bool = False
    # When saving a rule, require this exact amount too (standing orders).
    match_amount: bool = False


class PotBudgetIn(BaseModel):
    monthly_budget: Decimal = Field(ge=0)


class RefreshOut(BaseModel):
    synced: bool
    message: str
    pots: PotsOut
