"""Idempotent, in-place upgrades for databases created by older versions.

`Base.metadata.create_all` creates new tables but never adds columns to an
existing table, so columns added to existing tables are added here. Safe to
run on every start-up and from Alembic. Only ever adds; never drops or
rewrites data.
"""

import logging

from sqlalchemy import text
from sqlalchemy.engine import Connection

logger = logging.getLogger(__name__)

_TRANSACTION_COLUMNS: dict[str, str] = {
    # live bank sync
    "account_id": "INTEGER REFERENCES bank_accounts(id)",
    "provider_txn_id": "VARCHAR",
    "status": "VARCHAR DEFAULT 'booked'",
    "pot_id": "INTEGER REFERENCES pots(id) ON DELETE SET NULL",
    "pot_source": "VARCHAR",
    "pot_month": "VARCHAR(7)",
    "review_dismissed_at": "DATETIME",
    # rules v2 labelling (shadow until switch-over)
    "counterparty": "VARCHAR",
    "reference": "VARCHAR",
    "processor": "VARCHAR",
    "txn_type": "VARCHAR",
    "merchant_id": "INTEGER REFERENCES merchants(id) ON DELETE SET NULL",
    "category_id": "INTEGER REFERENCES categories(id) ON DELETE SET NULL",
    "suggested_category_id": "INTEGER REFERENCES categories(id) ON DELETE SET NULL",
    "label_state": "VARCHAR",
    "label_source": "VARCHAR",
    "label_rule_id": "INTEGER REFERENCES rules(id) ON DELETE SET NULL",
}

_TAP_COLUMNS: dict[str, str] = {
    "merchant_id": "INTEGER REFERENCES merchants(id) ON DELETE SET NULL",
    "category_id": "INTEGER REFERENCES categories(id) ON DELETE SET NULL",
    "label_state": "VARCHAR",
}


_MERCHANT_COLUMNS: dict[str, str] = {
    "default_source": "VARCHAR",
    "checked_at": "DATETIME",
    "merged_into_id": "INTEGER",
}


def _add_columns(conn: Connection, table: str, columns: dict[str, str]) -> list[str]:
    existing = {row[1] for row in conn.execute(text(f"PRAGMA table_info({table})"))}
    if not existing:
        return []  # table not created yet; create_all will build it whole
    added: list[str] = []
    for name, ddl in columns.items():
        if name not in existing:
            conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}"))
            added.append(name)
    if added:
        logger.info("Added columns to %s: %s", table, ", ".join(added))
    return added


def upgrade_schema(conn: Connection) -> list[str]:
    """Add missing columns/indexes. Returns the names of transaction columns added."""
    added = _add_columns(conn, "transactions", _TRANSACTION_COLUMNS)
    if not added and not conn.execute(text("PRAGMA table_info(transactions)")).first():
        return []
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
    _add_columns(conn, "tap_events", _TAP_COLUMNS)
    _add_columns(conn, "merchants", _MERCHANT_COLUMNS)
    return added
