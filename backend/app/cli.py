"""Command-line helpers. Run from backend/:  python -m app.cli <command>

create-device NAME      Create a device token for the phone (shown once)
list-devices            Show devices
revoke-device ID        Revoke a device token
lunchflow-check         Show linked accounts and recent transactions, to
                        confirm the connection and the +/- sign convention
sync                    Pull from Lunch Flow now
seed FILE               Load pots, merchants, rules and card names from JSON
setup FILE              seed, sync, then seed again (first-time setup)
pots [YYYY-MM]          Print what is left in each pot

Rules v2 (see docs/rules-v2-design.md):
owner-names [NAME ...]  Show or set the names on your accounts (for spotting
                        transfers to yourself)
labelling-switch        Switch this database to rules v2 now (the app also
                        does it on start-up): back it up to data/backups,
                        migrate, apply labelling/decisions.json, label
labelling-shadow [DIR] [--decisions FILE]
                        (Before switch-over only)
                        Migrate old rules once, label every payment with the
                        new pipeline and write a difference report to DIR
                        (default: data/reports next to the database).
                        Applies FILE (default: labelling/decisions.json next
                        to the database) if it exists
labelling-eval [--sample N] [--gold FILE]
                        Coverage and review load; --sample writes a gold-set
                        CSV to check by hand, --gold scores against it
                        (default FILE: data/gold/gold-set.csv)
"""

from __future__ import annotations

import asyncio
import sys
from datetime import timedelta
from pathlib import Path

from sqlalchemy import select

from app.database import async_session, engine
from app.models import Base
from app.models.device import Device
from app.services.clock import local_today
from app.services.device_auth import create_device
from app.services.schema_upgrade import upgrade_schema
from app.services.seed import apply_seed_file
from app.services.sync import get_provider, sync_all


async def _prepare() -> None:
    from app.config import settings

    settings.db_path.parent.mkdir(parents=True, exist_ok=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.run_sync(upgrade_schema)


async def cmd_create_device(name: str) -> None:
    async with async_session() as session:
        device, token = await create_device(session, name)
        await session.commit()
    print(f"Device {device.id} ({name}) created. Token, shown only once:\n\n{token}\n")
    print("Put it in the iPhone app and the Apple Pay Shortcut as:")
    print(f"  Authorization: Bearer {token}")


async def cmd_list_devices() -> None:
    async with async_session() as session:
        for d in (await session.execute(select(Device))).scalars():
            state = "revoked" if d.revoked else "active"
            print(f"{d.id}\t{d.name}\t{state}\tlast seen {d.last_seen_at}")


async def cmd_revoke_device(device_id: int) -> None:
    async with async_session() as session:
        device = await session.get(Device, device_id)
        if device is None:
            sys.exit(f"No device {device_id}")
        device.revoked = True
        await session.commit()
    print(f"Revoked device {device_id}")


async def cmd_lunchflow_check() -> None:
    provider = get_provider()
    if provider is None:
        sys.exit("Set LUNCHFLOW_API_KEY in backend/.env first.")
    accounts = await provider.list_accounts()
    print(f"{len(accounts)} linked account(s):")
    today = local_today()
    for a in accounts:
        print(f"\n  [{a.id}] {a.institution or ''} {a.name} ({a.currency}, {a.status})")
        balance = await provider.get_balance(a.id)
        print(f"  Balance: {balance}")
        txns = await provider.get_transactions(a.id, today - timedelta(days=14), today)
        print("  Last 14 days (as this app reads them):")
        for t in sorted(txns, key=lambda t: t.date, reverse=True)[:12]:
            direction = "IN " if t.is_credit else "OUT"
            pending = " (pending)" if t.pending else ""
            print(
                f"    {t.date}  {direction} £{t.amount:>9}  {t.description[:50]}{pending}"
            )
    print(
        "\nCheck: card payments should show OUT and salary IN. If they are the "
        "wrong way round, set LUNCHFLOW_OUTFLOW_NEGATIVE=false in backend/.env."
    )


async def cmd_sync() -> None:
    async with async_session() as session:
        results = await sync_all(session, trigger="cli")
    if not results:
        print("Nothing synced (is LUNCHFLOW_API_KEY set?)")
    for r in results:
        status = f"ERROR: {r.error}" if r.error else "ok"
        print(
            f"{r.name}: fetched {r.fetched}, new {r.inserted}, updated {r.updated}, "
            f"pending removed {r.removed_pending} - {status}"
        )


async def cmd_seed(path: str) -> None:
    async with async_session() as session:
        counts = await apply_seed_file(session, Path(path))
    print("Seeded:", ", ".join(f"{k} {v}" for k, v in counts.items()))


async def cmd_pots(month: str | None) -> None:
    from app.routers.phone import build_pots

    async with async_session() as session:
        pots = await build_pots(session, month)
    print(f"{pots.month}: day {pots.day_of_month} of {pots.days_in_month}")
    for p in pots.pots:
        print(
            f"  {p.name:<20} £{p.remaining:>9.2f} left of £{p.budget:>8.2f}"
            f"  (spent £{p.spent:.2f}, in £{p.income:.2f}) {p.status}"
        )
    print(f"  {'Total':<20} £{pots.total_remaining:>9.2f}")
    if pots.unallocated_count:
        print(
            f"  {pots.unallocated_count} payment(s) in, £{pots.unallocated_income} to review"
        )


def _data_dir() -> Path:
    from app.config import settings

    return settings.db_path.parent


async def cmd_owner_names(names: list[str]) -> None:
    from app.labelling.pipeline import get_owner_names, set_owner_names

    async with async_session() as session:
        if names:
            await set_owner_names(session, names)
            await session.commit()
        current = await get_owner_names(session)
    print("Names on your accounts:", ", ".join(current) if current else "(none set)")


async def cmd_labelling_shadow(args: list[str]) -> None:
    from app.labelling.shadow import shadow_run

    report_dir: str | None = None
    decisions = _data_dir() / "labelling" / "decisions.json"
    it = iter(args)
    for arg in it:
        if arg == "--decisions":
            decisions = Path(next(it))
            if not decisions.exists():
                sys.exit(f"No decisions file at {decisions}")
        else:
            report_dir = arg
    out = Path(report_dir) if report_dir else _data_dir() / "reports"
    async with async_session() as session:
        result = await shadow_run(session, out, decisions if decisions.exists() else None)
        await session.commit()
    states: dict[str, int] = {}
    for d in result.diffs:
        states[d.label.state] = states.get(d.label.state, 0) + 1
    print("Migration " + ("ran now" if result.migrated_now else "had already run; labels refreshed"))
    print("Labels:", ", ".join(f"{k} {v}" for k, v in sorted(states.items())))
    if decisions.exists():
        d = result.decisions
        print(f"Decisions: {decisions} ({d.merchants} merchants, {d.rules} rules)")
    print(f"Report: {result.report_path}")
    print(f"CSV:    {result.csv_path}")


async def cmd_labelling_switch() -> None:
    from app.config import settings
    from app.labelling.categories import ensure_categories
    from app.labelling.live import live_since, switch_if_needed

    async with async_session() as session:
        if since := await live_since(session):
            sys.exit(f"Already on rules v2 (since {since})")
        await ensure_categories(session)
        await session.commit()
        report = await switch_if_needed(session, settings.db_path)
    assert report is not None
    states: dict[str, int] = {}
    for d in report.shadow.diffs:
        states[d.label.state] = states.get(d.label.state, 0) + 1
    print(f"Backup: {report.backup}")
    print("Labels:", ", ".join(f"{k} {v}" for k, v in sorted(states.items())))
    print(f"Report: {report.shadow.report_path}")
    for note in report.pot_renames + report.budget_renames:
        print("  " + note)
    print(f"Pots set by old income rules, now decided by the converted rules: "
          f"{report.rule_pots_cleared}")


async def cmd_labelling_eval(args: list[str]) -> None:
    from app.labelling.categories import load_category_index
    from app.labelling.evaluate import evaluate, format_scores, read_gold, sample_gold
    from app.labelling.pipeline import load_rows

    gold_path = _data_dir() / "gold" / "gold-set.csv"
    sample = None
    use_gold = False
    it = iter(args)
    for arg in it:
        if arg == "--sample":
            sample = int(next(it, "300"))
        elif arg == "--gold":
            use_gold = True
            nxt = next(it, None)
            if nxt:
                gold_path = Path(nxt)
    async with async_session() as session:
        cats = await load_category_index(session)
        rows = await load_rows(session)
        if not any(r.txn.label_state for r in rows):
            sys.exit("No new labels yet: run `labelling-shadow` first.")
        if sample:
            if gold_path.exists():
                sys.exit(f"{gold_path} already exists; move it before sampling again.")
            seen: set[int] = set()
            for other in gold_path.parent.glob("gold-set*.csv"):
                seen |= set(read_gold(other))
            n = sample_gold(rows, cats, gold_path, size=sample, exclude=seen)
            if seen:
                print(f"Skipped {len(seen)} payments already in another gold set")
            print(f"Wrote {n} payments to {gold_path}")
            print("Check correct_category on each row (names are in category-names.txt), "
                  "then run: labelling-eval --gold")
            return
        gold = read_gold(gold_path) if use_gold else None
        print(format_scores(evaluate(rows, cats, gold)))


def main(argv: list[str]) -> None:
    if not argv:
        sys.exit(__doc__)
    cmd, args = argv[0], argv[1:]

    async def run() -> None:
        await _prepare()
        if cmd == "create-device":
            await cmd_create_device(" ".join(args) or "iPhone")
        elif cmd == "list-devices":
            await cmd_list_devices()
        elif cmd == "revoke-device" and args:
            await cmd_revoke_device(int(args[0]))
        elif cmd == "lunchflow-check":
            await cmd_lunchflow_check()
        elif cmd == "sync":
            await cmd_sync()
        elif cmd == "seed" and args:
            await cmd_seed(args[0])
        elif cmd == "setup" and args:
            await cmd_seed(args[0])
            await cmd_sync()
            await cmd_seed(args[0])
            await cmd_pots(None)
        elif cmd == "pots":
            await cmd_pots(args[0] if args else None)
        elif cmd == "owner-names":
            await cmd_owner_names(args)
        elif cmd == "labelling-switch":
            await cmd_labelling_switch()
        elif cmd == "labelling-shadow":
            await cmd_labelling_shadow(args)
        elif cmd == "labelling-eval":
            await cmd_labelling_eval(args)
        else:
            sys.exit(__doc__)
        await engine.dispose()

    asyncio.run(run())


if __name__ == "__main__":
    main(sys.argv[1:])
