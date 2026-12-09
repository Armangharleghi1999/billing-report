"""Pulls transactions from the account-data provider into the database.

Per account:
1. Fetch from (newest booked date - SYNC_OVERLAP_DAYS) to today, pending included.
2. Upsert by the provider's transaction id.
3. Pending rows the provider no longer returns are removed; a user's manual
   category or pot carries over to the booked row that replaced them.
4. New rows are categorised by the existing rules and income rules.
Then Apple Pay taps are matched against the new bank rows.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.bank_account import BankAccount
from app.models.statement import Statement
from app.models.sync_run import SyncRun
from app.models.tap_event import TapEvent
from app.models.transaction import Transaction
from app.models.transaction_split import TransactionSplit
from app.services.categoriser import categorisation_text, categorise
from app.services.clock import local_now, local_today
from app.services.lunchflow import (
    AccountDataProvider,
    LunchFlowClient,
    ProviderAccount,
    ProviderTransaction,
)
from app.services.pots import apply_income_rules
from app.services.taps import match_taps

logger = logging.getLogger(__name__)

_sync_lock = asyncio.Lock()
_last_sync_finished: datetime | None = None


def get_provider() -> AccountDataProvider | None:
    if not settings.LUNCHFLOW_API_KEY:
        return None
    return LunchFlowClient()


@dataclass
class AccountSyncResult:
    account_id: int
    name: str
    fetched: int = 0
    inserted: int = 0
    updated: int = 0
    removed_pending: int = 0
    error: str | None = None


def _categorise_text(pt: ProviderTransaction) -> str:
    return categorisation_text(pt.description, pt.merchant)


async def _upsert_account(
    session: AsyncSession, provider: str, pa: ProviderAccount
) -> BankAccount:
    account = (
        await session.execute(
            select(BankAccount).where(
                BankAccount.provider == provider,
                BankAccount.provider_account_id == pa.id,
            )
        )
    ).scalar_one_or_none()
    if account is None:
        account = BankAccount(
            provider=provider, provider_account_id=pa.id, name=pa.name
        )
        session.add(account)
    account.name = pa.name
    account.institution = pa.institution
    account.currency = pa.currency
    account.status = pa.status
    if account.statement_id is None:
        label = " ".join(x for x in (pa.institution, pa.name) if x)
        statement = Statement(
            source=provider,
            filename=f"Live sync: {label}",
            file_hash=f"{provider}:{pa.id}",
        )
        session.add(statement)
        await session.flush()
        account.statement_id = statement.id
    await session.flush()
    return account


async def _window_start(
    session: AsyncSession, account: BankAccount, today: date
) -> date:
    newest = (
        await session.execute(
            select(func.max(Transaction.date)).where(
                Transaction.account_id == account.id,
                Transaction.status == "booked",
            )
        )
    ).scalar_one_or_none()
    if newest is None:
        return today - timedelta(days=settings.INITIAL_HISTORY_DAYS)
    return newest - timedelta(days=settings.SYNC_OVERLAP_DAYS)


def _apply(row: Transaction, pt: ProviderTransaction) -> bool:
    """Copy provider fields onto an existing row. Returns True if changed."""
    changed = False
    new_values = {
        "date": pt.date,
        "description": pt.description,
        "merchant": pt.merchant,
        "amount": pt.amount,
        "currency": pt.currency,
        "is_credit": pt.is_credit,
        "status": "pending" if pt.pending else "booked",
    }
    for key, value in new_values.items():
        current = getattr(row, key)
        if key == "amount":
            same = current is not None and Decimal(current) == value
        else:
            same = current == value
        if not same:
            setattr(row, key, value)
            changed = True
    if changed and row.category_source == "rule":
        row.category, _ = categorise(_categorise_text(pt), pt.is_credit)
    return changed


async def sync_account(
    session: AsyncSession,
    provider: AccountDataProvider,
    pa: ProviderAccount,
    trigger: str,
) -> AccountSyncResult:
    account = await _upsert_account(session, provider.name, pa)
    result = AccountSyncResult(account_id=account.id, name=account.name)
    run = SyncRun(account_id=account.id, trigger=trigger, started_at=local_now())
    session.add(run)
    today = local_today()
    date_from = await _window_start(session, account, today)

    fetched = await provider.get_transactions(pa.id, date_from, today)
    result.fetched = len(fetched)

    existing_rows = (
        (
            await session.execute(
                select(Transaction).where(Transaction.account_id == account.id)
            )
        )
        .scalars()
        .all()
    )
    by_provider_id = {r.provider_txn_id: r for r in existing_rows}
    seen: set[str] = set()
    new_rows: list[Transaction] = []

    for pt in fetched:
        if pt.id in seen:
            continue
        seen.add(pt.id)
        row = by_provider_id.get(pt.id)
        if row is not None:
            if _apply(row, pt):
                result.updated += 1
            continue
        category, _ = categorise(_categorise_text(pt), pt.is_credit)
        row = Transaction(
            statement_id=account.statement_id,
            account_id=account.id,
            provider_txn_id=pt.id,
            date=pt.date,
            description=pt.description,
            merchant=pt.merchant,
            amount=pt.amount,
            currency=pt.currency,
            is_credit=pt.is_credit,
            status="pending" if pt.pending else "booked",
            category=category,
            category_source="rule",
        )
        session.add(row)
        new_rows.append(row)
    await session.flush()
    result.inserted = len(new_rows)

    # Pending rows that disappeared from the provider were replaced (or dropped).
    stale = [
        r
        for r in existing_rows
        if r.status == "pending"
        and r.date >= date_from
        and r.provider_txn_id not in seen
    ]
    replacements = [r for r in new_rows if r.status == "booked"]
    for old in stale:
        twin = next(
            (
                n
                for n in replacements
                if n.is_credit == old.is_credit
                and Decimal(n.amount) == Decimal(old.amount)
                and -1 <= (n.date - old.date).days <= 6
            ),
            None,
        )
        if twin is not None:
            replacements.remove(twin)
            if old.category_source == "manual":
                twin.category = old.category
                twin.category_source = "manual"
            if old.pot_source == "manual":
                twin.pot_id = old.pot_id
                twin.pot_source = "manual"
            if old.pot_source == "split":
                await session.execute(
                    update(TransactionSplit)
                    .where(TransactionSplit.transaction_id == old.id)
                    .values(transaction_id=twin.id)
                )
                twin.pot_source = "split"
        # Splits of a pending payment that was dropped go with it.
        await session.execute(
            delete(TransactionSplit).where(TransactionSplit.transaction_id == old.id)
        )
        taps = (
            (
                await session.execute(
                    select(TapEvent).where(TapEvent.matched_transaction_id == old.id)
                )
            )
            .scalars()
            .all()
        )
        for tap in taps:
            tap.matched_transaction_id = None
            tap.status = "live"
        await session.delete(old)
    result.removed_pending = len(stale)
    await session.flush()

    await apply_income_rules(session, new_rows)

    try:
        balance = await provider.get_balance(pa.id)
    except Exception as exc:  # balance is nice-to-have
        logger.warning("Balance fetch failed for %s: %s", account.name, exc)
        balance = None
    if balance is not None:
        account.balance = balance
        account.balance_updated_at = local_now()

    account.last_synced_at = local_now()
    account.last_sync_error = None
    run.finished_at = local_now()
    run.status = "ok"
    run.fetched = result.fetched
    run.inserted = result.inserted
    run.updated = result.updated
    run.removed_pending = result.removed_pending
    return result


async def sync_all(
    session: AsyncSession,
    provider: AccountDataProvider | None = None,
    trigger: str = "schedule",
) -> list[AccountSyncResult]:
    """Sync every account the provider exposes, then match Apple Pay taps."""
    global _last_sync_finished
    provider = provider or get_provider()
    if provider is None:
        logger.info("Sync skipped: LUNCHFLOW_API_KEY is not set")
        return []
    async with _sync_lock:
        results: list[AccountSyncResult] = []
        accounts = await provider.list_accounts()
        for pa in accounts:
            try:
                results.append(await sync_account(session, provider, pa, trigger))
                await session.commit()
            except Exception as exc:
                await session.rollback()
                logger.exception("Sync failed for account %s", pa.name)
                account = (
                    await session.execute(
                        select(BankAccount).where(
                            BankAccount.provider == provider.name,
                            BankAccount.provider_account_id == pa.id,
                        )
                    )
                ).scalar_one_or_none()
                if account is not None:
                    account.last_sync_error = str(exc)[:500]
                    session.add(
                        SyncRun(
                            account_id=account.id,
                            trigger=trigger,
                            started_at=local_now(),
                            finished_at=local_now(),
                            status="error",
                            error=str(exc)[:500],
                        )
                    )
                    await session.commit()
                results.append(
                    AccountSyncResult(
                        account_id=account.id if account else 0,
                        name=pa.name,
                        error=str(exc)[:500],
                    )
                )
        await match_taps(session)
        await session.commit()
        _last_sync_finished = local_now()
        return results


def seconds_since_last_sync() -> float | None:
    if _last_sync_finished is None:
        return None
    return (local_now() - _last_sync_finished).total_seconds()
