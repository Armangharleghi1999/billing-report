"""Live pots: bank accounts, pots, income rules, Apple Pay taps, devices.

Revision ID: 002
Revises: 001
Create Date: 2026-12-07

Idempotent: the app also creates these tables at start-up, so this
migration only creates what is missing.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "002"
down_revision: str | None = "001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    from app.models import Base
    from app.services.schema_upgrade import upgrade_schema

    bind = op.get_bind()
    Base.metadata.create_all(bind)  # creates only missing tables
    upgrade_schema(bind)


def downgrade() -> None:
    for table in (
        "tap_events",
        "sync_runs",
        "income_rules",
        "pot_categories",
        "pots",
        "devices",
        "bank_accounts",
    ):
        op.execute(f"DROP TABLE IF EXISTS {table}")
