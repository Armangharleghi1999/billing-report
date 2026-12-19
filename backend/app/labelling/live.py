"""Switch-over to rules v2, and relabelling once it's live (design §10.5).

The switch-over runs once per database:

1. back up the database file;
2. the shadow run's steps: migrate the old rules, apply your decisions file,
   label every payment (categories you set by hand in the old columns are
   copied into the new ones);
3. rename the old category names that pots and budgets use to the new ones;
4. drop pots that old income rules set (rules v2 converted those rules);
5. record that the database is live.

After it, `relabel` re-runs the pipeline after anything that changes what a
payment should be (a sync, an import, a tap, a correction). The old tables
and the old `category` column are kept, unread, for one release.
"""

from __future__ import annotations

import logging
import sqlite3
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.state import state_of
from app.labelling.categories import CategoryIndex, load_category_index
from app.labelling.pipeline import rescan
from app.labelling.shadow import ShadowResult, shadow_run
from app.models.app_setting import AppSetting
from app.models.budget import Budget
from app.models.pot import PotCategory
from app.models.transaction import Transaction

logger = logging.getLogger(__name__)

LIVE_KEY = "rules_v2_live"


class AlreadyLive(RuntimeError):
    pass


@dataclass
class SwitchReport:
    shadow: ShadowResult
    backup: Path | None = None
    pot_renames: list[str] = field(default_factory=list)
    budget_renames: list[str] = field(default_factory=list)
    rule_pots_cleared: int = 0


async def live_since(session: AsyncSession) -> str | None:
    """When the switch-over ran, or None if this database is still on the old rules."""
    setting = await session.get(AppSetting, LIVE_KEY)
    if setting is None or not isinstance(setting.value, dict):
        return None
    return setting.value.get("switched_at")


def backup_database(db_path: Path, backup_dir: Path) -> Path | None:
    """A consistent copy of the SQLite file (the backup API, safe while it's open)."""
    if not db_path.exists():
        return None
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    dest = backup_dir / f"{db_path.stem}-before-rules-v2-{stamp}{db_path.suffix}"
    src = sqlite3.connect(db_path)
    try:
        out = sqlite3.connect(dest)
        try:
            src.backup(out)
        finally:
            out.close()
    finally:
        src.close()
    return dest


def _new_name(cats: CategoryIndex, old: str) -> str | None:
    cat = cats.for_legacy(old)
    return cat.name if cat is not None else None


async def rename_pot_categories(session: AsyncSession, cats: CategoryIndex) -> list[str]:
    """Pots list categories by name: move them to the new names.

    Two old names can become one ("Utilities", "Rent and Bills" -> "Bills &
    utilities"). A category can only be in one pot, so the first one kept wins.
    """
    notes: list[str] = []
    rows = list((await session.execute(select(PotCategory).order_by(PotCategory.id))).scalars())
    taken = {r.category for r in rows if _new_name(cats, r.category) == r.category}
    for row in rows:
        new = _new_name(cats, row.category)
        if new is None or new == row.category:
            continue
        if new in taken:
            notes.append(f"{row.category}: {new} is already in a pot")
            await session.delete(row)
            continue
        notes.append(f"{row.category} -> {new}")
        row.category = new
        taken.add(new)
    await session.flush()
    return notes


async def rename_budget_categories(session: AsyncSession, cats: CategoryIndex) -> list[str]:
    """Budget lines use category names too; two old names can merge into one line."""
    notes: list[str] = []
    budgets = list((await session.execute(select(Budget))).scalars())
    for budget in budgets:
        await session.refresh(budget, ["categories"])
        by_name = {}
        for bc in list(budget.categories):
            await session.refresh(bc, ["line_items"])
            new = _new_name(cats, bc.category) or bc.category
            if new in by_name:
                keep = by_name[new]
                keep.projected_total += bc.projected_total
                for item in list(bc.line_items):
                    item.budget_category = keep
                budget.categories.remove(bc)
                await session.delete(bc)
                notes.append(f"{budget.name}: {bc.category} merged into {new}")
                continue
            if new != bc.category:
                notes.append(f"{budget.name}: {bc.category} -> {new}")
                bc.category = new
            by_name[new] = bc
    await session.flush()
    return notes


async def clear_income_rule_pots(session: AsyncSession) -> int:
    """Pots that old income rules set. The converted rules decide these now."""
    rows = list((await session.execute(
        select(Transaction).where(Transaction.pot_source == "rule")
    )).scalars())
    for txn in rows:
        txn.pot_id = None
        txn.pot_source = None
    return len(rows)


async def switch_over(session: AsyncSession, decisions_path: Path | None,
                      report_dir: Path | None, backup: Path | None = None) -> SwitchReport:
    """Steps 2-5 (the caller backs up first and commits after)."""
    if await live_since(session):
        raise AlreadyLive("This database already uses rules v2")
    shadow = await shadow_run(session, report_dir, decisions_path)
    cats = await load_category_index(session)
    report = SwitchReport(shadow=shadow, backup=backup)
    report.pot_renames = await rename_pot_categories(session, cats)
    report.budget_renames = await rename_budget_categories(session, cats)
    report.rule_pots_cleared = await clear_income_rule_pots(session)
    session.add(AppSetting(key=LIVE_KEY, value={
        "switched_at": datetime.now().isoformat(timespec="seconds"),
        "backup": str(backup) if backup else None,
        "pot_renames": report.pot_renames,
        "budget_renames": report.budget_renames,
        "rule_pots_cleared": report.rule_pots_cleared,
    }))
    await session.flush()
    return report


async def relabel(session: AsyncSession) -> None:
    """Re-run the pipeline over every payment and tap, then commit.

    It takes about a second for a few thousand payments, so it simply runs in
    full; one at a time, so a sync and a correction never write together.
    """
    async with state_of(session).relabel_lock:
        await rescan(session, legacy_manual=False)
        await session.commit()


async def switch_if_needed(session: AsyncSession, db_path: Path) -> SwitchReport | None:
    """At start-up: switch this database over once, backing it up first.

    Your decisions file is read from labelling/decisions.json next to the
    database, the backup goes to backups/ and the report to reports/.
    """
    if await live_since(session):
        return None
    data = db_path.parent
    backup = backup_database(db_path, data / "backups")
    decisions = data / "labelling" / "decisions.json"
    report = await switch_over(session, decisions if decisions.exists() else None,
                               data / "reports", backup)
    await session.commit()
    logger.info("Switched to rules v2 (backup: %s)", backup)
    return report
