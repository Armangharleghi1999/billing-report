"""Command-line helpers. Run from backend/:  python -m app.cli <command>

create-device NAME      Create a device token for the phone (shown once)
list-devices            Show devices
revoke-device ID        Revoke a device token
lunchflow-check         Show linked accounts and recent transactions, to
                        confirm the connection and the +/- sign convention
sync                    Pull from Lunch Flow now
seed FILE               Load pots, income rules and card names from JSON
setup FILE              seed, sync, then seed again (first-time setup)
pots [YYYY-MM]          Print what is left in each pot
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
from app.services.categoriser import load_rules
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
    async with async_session() as session:
        await load_rules(session)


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
            f"  {pots.unallocated_count} payment(s) in, £{pots.unallocated_income} to sort"
        )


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
        else:
            sys.exit(__doc__)
        await engine.dispose()

    asyncio.run(run())


if __name__ == "__main__":
    main(sys.argv[1:])
