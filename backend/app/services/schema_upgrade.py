"""Idempotent, in-place upgrades for databases created before live sync.

`Base.metadata.create_all` creates new tables but never adds columns to an
existing table, so the columns the live-pots feature adds to `transactions`
are added here. Safe to run on every start-up and from Alembic.
"""

import logging

from sqlalchemy import text
from sqlalchemy.engine import Connection

logger = logging.getLogger(__name__)

_TRANSACTION_COLUMNS: dict[str, str] = {
    "account_id": "INTEGER REFERENCES bank_accounts(id)",
    "provider_txn_id": "VARCHAR",
    "status": "VARCHAR DEFAULT 'booked'",
    "pot_id": "INTEGER REFERENCES pots(id) ON DELETE SET NULL",
    "pot_source": "VARCHAR",
}


def upgrade_schema(conn: Connection) -> list[str]:
    """Add missing columns/indexes. Returns the names of columns added."""
    existing = {row[1] for row in conn.execute(text("PRAGMA table_info(transactions)"))}
    if not existing:
        return []  # table not created yet; create_all will build it whole
    added: list[str] = []
    for name, ddl in _TRANSACTION_COLUMNS.items():
        if name not in existing:
            conn.execute(text(f"ALTER TABLE transactions ADD COLUMN {name} {ddl}"))
            added.append(name)
    conn.execute(
        text(
            "CREATE UNIQUE INDEX IF NOT EXISTS ux_transactions_account_provider_txn "
            "ON transactions (account_id, provider_txn_id)"
        )
    )
    if "status" in added:
        conn.execute(
            text("UPDATE transactions SET status = 'booked' WHERE status IS NULL")
        )
    if added:
        logger.info("Added columns to transactions: %s", ", ".join(added))
    return added
