from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel


class TransactionOut(BaseModel):
    id: int
    statement_id: int
    date: date
    description: str
    merchant: str | None
    amount: Decimal
    currency: str
    category: str | None  # the confirmed category (rules v2)
    category_source: str  # how it was labelled: manual, kept, transfer, rule, merchant, ...
    is_credit: bool
    created_at: datetime
    category_id: int | None = None
    label_state: str | None = None  # confirmed | suggested | unknown
    suggested_category: str | None = None
    merchant_id: int | None = None
    merchant_name: str | None = None
    why: str | None = None
    status: str = "booked"  # booked | pending
    account: str | None = None  # the bank account or statement it came from (list only)


class TransactionUpdate(BaseModel):
    category: str | None = None


class TransactionPreview(BaseModel):
    date: date
    description: str
    merchant: str | None = None
    amount: Decimal
    is_credit: bool = False
    category: str | None = None
    dedup_hash: str | None = None


class DuplicateItem(BaseModel):
    existing: TransactionOut
    incoming: TransactionPreview


class IngestResult(BaseModel):
    status: str  # "ok" | "pending_review"
    new_count: int
    duplicate_count: int
    new: list[TransactionPreview]
    duplicates: list[DuplicateItem]
    statement_id: int | None = None
    detected_source: str | None = None
    # Lines left out because live bank sync already has them
    skipped_live_sync: int = 0


class DuplicateResolution(BaseModel):
    dedup_hash: str
    action: str  # "skip" | "replace"


class ResolveRequest(BaseModel):
    statement_id: int
    resolutions: list[DuplicateResolution]


class BulkUpdateItem(BaseModel):
    id: int
    category: str
