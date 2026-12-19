"""Everything in one account, as a zip: its database, and its payments for a spreadsheet."""

from __future__ import annotations

import asyncio
import csv
import io
import sqlite3
import tempfile
import zipfile
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.statement import Statement
from app.models.transaction import Transaction
from app.models.transaction_split import TransactionSplit
from app.services.pots import PotMap, load_pot_map

COLUMNS = ["Date", "Payee", "Amount", "Currency", "Category", "Pot", "From", "Status"]


def _plain(text: str | None) -> str:
    """Spreadsheets run text that starts like a formula, and payees write their own names."""
    text = text or ""
    return f"'{text}" if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


def _pots(pot_map: PotMap, parts: list) -> str:
    names = {p.id: p.name for p in pot_map.pots}
    held = [(names[pot_id], amount) for pot_id, amount in parts if pot_id in names]
    if len(held) == 1:
        return held[0][0]
    return " + ".join(f"{name} {amount:.2f}" for name, amount in held)


async def payments_csv(session: AsyncSession) -> str:
    """Every payment, newest first. Money out is negative."""
    pot_map = await load_pot_map(session)
    rows = (await session.execute(
        select(Transaction, Statement.filename).join(Statement)
        .order_by(Transaction.date.desc(), Transaction.id.desc()))).all()
    splits: dict[int, list[TransactionSplit]] = {}
    for part in (await session.execute(
            select(TransactionSplit).order_by(TransactionSplit.id))).scalars():
        splits.setdefault(part.transaction_id, []).append(part)
    out = io.StringIO()
    sheet = csv.writer(out)
    sheet.writerow(COLUMNS)
    for txn, source in rows:
        amount = txn.amount if txn.is_credit else -txn.amount
        choice = pot_map.choose(txn, splits.get(txn.id))
        sheet.writerow([
            txn.date, _plain(txn.description), f"{amount:.2f}", txn.currency,
            _plain(pot_map.category_name(txn.category_id)), _plain(_pots(pot_map, choice.parts)),
            _plain(source), txn.status,
        ])
    return out.getvalue()


def _copy_database(path: Path) -> bytes:
    """A consistent copy, without the bank key: that opens more than this account."""
    with tempfile.TemporaryDirectory() as folder:
        copy = Path(folder) / "pots.db"
        src, out = sqlite3.connect(path), sqlite3.connect(copy)
        try:
            src.backup(out)
            out.execute("DELETE FROM app_settings WHERE key LIKE 'bank_connection%'")
            out.commit()
            out.execute("VACUUM")  # or the key stays readable in the file's empty space
        finally:
            src.close()
            out.close()
        return copy.read_bytes()


async def export_zip(session: AsyncSession, path: Path) -> bytes:
    payments = await payments_csv(session)
    database = await asyncio.to_thread(_copy_database, path)
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        # The mark at the start tells Excel it's UTF-8.
        z.writestr("payments.csv", payments.encode("utf-8-sig"))
        z.writestr("pots.db", database)
    return out.getvalue()
