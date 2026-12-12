"""Shadow run: migrate, label everything, and report what would change (§10.4).

Nothing the app reads changes: the old `category`, pots and income rules
stay in charge until switch-over. The new tables and label columns are
filled in, and a report is written for you to approve.
"""

from __future__ import annotations

import csv
import dataclasses
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from pathlib import Path

from sqlalchemy.ext.asyncio import AsyncSession

from app.labelling.categories import (
    LEGACY_TO_KEY,
    CategoryIndex,
    ensure_categories,
    load_category_index,
)
from app.labelling.decisions import DecisionsReport, apply_decisions, load_decisions
from app.labelling.engine import CONFIRMED, Label, PotChoice, choose_pot
from app.labelling.merchant_list import bundled_list
from app.labelling.migrate import (
    Leftover,
    MigrationReport,
    assess_leftovers,
    convert_rules,
    seed_defaults,
)
from app.labelling.pipeline import Row, label_rows, label_taps, load_rows, resolve_rows
from app.labelling.resolve import MerchantResolver
from app.models.app_setting import AppSetting
from app.labelling.legacy_pots import LegacyPotMap as PotMap
from app.labelling.legacy_pots import allocate, classify
from app.labelling.legacy_pots import load_legacy_pot_map as load_pot_map
from app.services.pots import load_splits

MIGRATION_KEY = "rules_v2_migration"


@dataclass
class RowDiff:
    row: Row
    label: Label
    merchant: str
    old_category: str  # new name of the old category
    new_category: str
    # same | changed | pot_by_rule | review_agrees | review_differs | review_unknown
    category_status: str
    old_pot: str
    new_pot: str
    new_choice: PotChoice | None


@dataclass
class ShadowResult:
    diffs: list[RowDiff]
    migration: MigrationReport
    migrated_now: bool
    pot_conflicts: list[str] = field(default_factory=list)
    decisions: DecisionsReport = field(default_factory=DecisionsReport)
    report_path: Path | None = None
    csv_path: Path | None = None


def _pot_text(parts: list[tuple[int | None, Decimal]], names: dict[int, str], none: str) -> str:
    out = []
    for pot_id, amount in parts:
        name = names.get(pot_id, none) if pot_id is not None else none
        out.append(name if len(parts) == 1 else f"{name} £{amount}")
    return " + ".join(out) if out else none


def _old_pot(row: Row, pot_map: PotMap, splits, names: dict[int, str]) -> str:
    kind = classify(row.txn)
    if kind == "internal":
        return "(between accounts)"
    if kind == "salary":
        return "(salary)"
    parts = allocate(row.txn, kind, pot_map, splits.get(row.txn.id))
    return _pot_text(parts, names, "(to sort)" if kind == "income" else "(no pot)")


def _new_pot(choice: PotChoice, names: dict[int, str]) -> str:
    if choice.kind == "internal":
        return "(between accounts)"
    if choice.kind == "salary":
        return "(salary)"
    text = _pot_text(choice.parts, names, "(to review)" if choice.kind == "income" else "(no pot)")
    return text + (" [unconfirmed]" if choice.unconfirmed and choice.kind == "spend" else "")


def _new_pot_by_category(pot_map: PotMap, cats: CategoryIndex) -> tuple[dict[int, int], list[str]]:
    out: dict[int, int] = {}
    conflicts = []
    names = {p.id: p.name for p in pot_map.pots}
    for old_name, pot_id in pot_map.by_category.items():
        cat = cats.for_legacy(old_name)
        if cat is None:
            continue
        if cat.id in out and out[cat.id] != pot_id:
            conflicts.append(
                f"{cat.name} was in both {names[out[cat.id]]} and {names[pot_id]}; "
                f"kept {names[out[cat.id]]}"
            )
            continue
        out[cat.id] = pot_id
    return out, conflicts


async def _load_migration(session: AsyncSession) -> MigrationReport | None:
    setting = await session.get(AppSetting, MIGRATION_KEY)
    if setting is None or not isinstance(setting.value, dict):
        return None
    v = setting.value
    return MigrationReport(
        aliases=[tuple(a) for a in v.get("aliases", [])],
        rules=list(v.get("rules", [])),
        leftovers=[Leftover(**lo) for lo in v.get("leftovers", [])],
        seeded=[tuple(s) for s in v.get("seeded", [])],
    )


async def shadow_run(session: AsyncSession, report_dir: Path | None = None,
                     decisions_path: Path | None = None) -> ShadowResult:
    """Steps 1-4 of the migration. Runs steps 1-3 only once per database.

    Your decisions file (if any) is applied on every run, after the one-off
    migration and before payments are resolved. Once the database is live
    (app/labelling/live.py) a shadow run would undo your changes, so it stops.
    """
    if await session.get(AppSetting, "rules_v2_live") is not None:
        raise RuntimeError("This database already uses rules v2; a shadow run would undo your changes")
    await ensure_categories(session)
    cats = await load_category_index(session)
    merchant_list = bundled_list()
    resolver = await MerchantResolver.load(session, merchant_list)
    rows = await load_rows(session)

    migration = await _load_migration(session)
    migrated_now = migration is None
    if migration is None:
        migration = MigrationReport()
        await convert_rules(session, rows, resolver, cats, migration)
    decided = DecisionsReport()
    if decisions_path is not None:
        decided = await apply_decisions(session, load_decisions(decisions_path), resolver, cats)
    await resolve_rows(session, rows, resolver)
    if migrated_now:
        seed_defaults(rows, resolver, cats, migration)
        session.add(AppSetting(key=MIGRATION_KEY, value={
            "ran_at": datetime.now().isoformat(timespec="seconds"),
            "merchant_list": merchant_list.version,
            "aliases": [list(a) for a in migration.aliases],
            "rules": migration.rules,
            "leftovers": [dataclasses.asdict(lo) for lo in migration.leftovers],
            "seeded": [list(s) for s in migration.seeded],
        }))
    labels = await label_rows(session, rows, resolver, cats, merchant_list)
    await label_taps(session, resolver, cats, merchant_list)
    assess_leftovers(migration.leftovers, rows, labels, cats)

    result = await build_diff(session, rows, labels, resolver, cats)
    result.migration = migration
    result.migrated_now = migrated_now
    result.decisions = decided
    if report_dir is not None:
        write_report(result, cats, report_dir)
    return result


async def build_diff(session: AsyncSession, rows: list[Row], labels: dict[int, Label],
                     resolver: MerchantResolver, cats: CategoryIndex) -> ShadowResult:
    pot_map = await load_pot_map(session)
    names = {p.id: p.name for p in pot_map.pots}
    splits = await load_splits(session, [r.txn.id for r in rows])
    pot_by_category, conflicts = _new_pot_by_category(pot_map, cats)
    diffs = []
    for row in rows:
        txn = row.txn
        label = labels[txn.id]
        old_cat = cats.for_legacy(txn.category)
        old_name = old_cat.name if old_cat else (txn.category or "(none)")
        shown = cats.by_id.get(label.shown_category_id) if label.shown_category_id else None
        new_name = shown.name if shown else "(unknown)"
        if label.state == CONFIRMED:
            if shown is None:
                status = "pot_by_rule"  # a rule set the pot; no category to compare
            else:
                status = "same" if old_cat and shown.id == old_cat.id else "changed"
        elif shown is None:
            status = "review_unknown"
        else:
            status = "review_agrees" if old_cat and shown.id == old_cat.id else "review_differs"
        choice = choose_pot(
            amount=Decimal(txn.amount),
            is_credit=bool(txn.is_credit),
            label=label,
            cats=cats,
            pot_by_category=pot_by_category,
            default_pot_id=pot_map.default_pot_id,
            splits=[(s.pot_id, Decimal(s.amount)) for s in splits.get(txn.id, [])],
            manual_pot_id=txn.pot_id if txn.pot_source == "manual" else None,
        )
        merchant = resolver.by_id.get(txn.merchant_id)
        diffs.append(RowDiff(
            row=row,
            label=label,
            merchant=merchant.display_name if merchant else row.cleaned.counterparty,
            old_category=old_name,
            new_category=new_name,
            category_status=status,
            old_pot=_old_pot(row, pot_map, splits, names),
            new_pot=_new_pot(choice, names),
            new_choice=choice,
        ))
    return ShadowResult(diffs=diffs, migration=MigrationReport(), migrated_now=False,
                        pot_conflicts=conflicts)


def _pct(n: int, d: int) -> str:
    return f"{n / d:.0%}" if d else "-"


def _money(x: Decimal) -> str:
    return f"£{x:,.2f}"


def write_report(result: ShadowResult, cats: CategoryIndex, report_dir: Path) -> None:
    report_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M")
    md_path = report_dir / f"rules-v2-shadow-{stamp}.md"
    csv_path = report_dir / f"rules-v2-shadow-{stamp}.csv"
    diffs = result.diffs
    countable = [d for d in diffs if d.row.countable]

    with csv_path.open("w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh)
        w.writerow(["txn_id", "date", "bank", "counts", "direction", "amount", "description",
                    "txn_type", "counterparty", "merchant", "old_category", "new_state",
                    "new_source", "new_category", "category_status", "old_pot", "new_pot", "why"])
        for d in diffs:
            t = d.row.txn
            w.writerow([t.id, t.date, d.row.bank, "yes" if d.row.countable else "no",
                        "in" if t.is_credit else "out", t.amount, t.description,
                        d.row.cleaned.txn_type, d.row.cleaned.counterparty, d.merchant,
                        d.old_category, d.label.state, d.label.source or "", d.new_category,
                        d.category_status, d.old_pot, d.new_pot, "; ".join(d.label.why)])

    lines: list[str] = []
    add = lines.append
    add(f"# Rules v2 shadow run, {datetime.now():%d %b %Y %H:%M}")
    add("")
    add("Nothing the app shows has changed. This compares the old labels with what the "
        "new pipeline would do. Every payment is in the CSV next to this file.")
    add("")
    states = Counter(d.label.state for d in diffs)
    sources = Counter(d.label.source for d in diffs if d.label.state == CONFIRMED)
    status = Counter(d.category_status for d in diffs)
    add("## Summary")
    add("")
    add("| | Payments | Share |")
    add("| --- | ---: | ---: |")
    add(f"| All payments | {len(diffs)} | |")
    add(f"| Confirmed | {states['confirmed']} | {_pct(states['confirmed'], len(diffs))} |")
    for src in ("manual", "transfer", "rule", "merchant"):
        add(f"| &nbsp;&nbsp;by {src} | {sources[src]} | {_pct(sources[src], len(diffs))} |")
    add(f"| Suggested (to review) | {states['suggested']} | {_pct(states['suggested'], len(diffs))} |")
    add(f"| Unknown (to review) | {states['unknown']} | {_pct(states['unknown'], len(diffs))} |")
    add("")
    add("| Category compared with the old label | Payments |")
    add("| --- | ---: |")
    for key, text in (
        ("same", "Confirmed, same category"),
        ("changed", "Confirmed, **different** category"),
        ("pot_by_rule", "Confirmed by a rule that sets only the pot"),
        ("review_agrees", "To review, suggestion matches the old label"),
        ("review_differs", "To review, suggestion differs"),
        ("review_unknown", "To review, no suggestion"),
    ):
        add(f"| {text} | {status[key]} |")
    pot_changed = [d for d in countable if d.old_pot != d.new_pot]
    add("")
    add(f"Pots (payments that count, {len(countable)}): **{len(pot_changed)}** would land "
        f"somewhere different.")
    add("")

    add("## To review per month")
    add("")
    add("Payments that count and aren't confirmed, and the unconfirmed spending that "
        "would sit in the default pot.")
    add("")
    add("| Month | To review | Unconfirmed spending | Money in to review |")
    add("| --- | ---: | ---: | ---: |")
    by_month: dict[str, list[RowDiff]] = defaultdict(list)
    for d in countable:
        by_month[d.row.txn.date.strftime("%Y-%m")].append(d)
    for month in sorted(by_month)[-12:]:
        ds = [d for d in by_month[month] if d.label.state != CONFIRMED]
        spend = sum((Decimal(d.row.txn.amount) for d in ds if not d.row.txn.is_credit), Decimal(0))
        money_in = sum((Decimal(d.row.txn.amount) for d in ds if d.row.txn.is_credit), Decimal(0))
        add(f"| {month} | {len(ds)} of {len(by_month[month])} | {_money(spend)} | {_money(money_in)} |")
    add("")

    add("## Changes by merchant")
    add("")
    add("Confirmed category changes and pot changes, biggest totals first (top 60).")
    add("")
    add("| Merchant | Payments | Total | Old category | New | Old pot | New pot |")
    add("| --- | ---: | ---: | --- | --- | --- | --- |")
    groups: dict[tuple, list[RowDiff]] = defaultdict(list)
    for d in diffs:
        if d.category_status == "changed" or (d.row.countable and d.old_pot != d.new_pot):
            new = d.new_category + ("" if d.label.state == CONFIRMED else f" ({d.label.state})")
            groups[(d.merchant, d.old_category, new, d.old_pot, d.new_pot)].append(d)
    ordered = sorted(groups.items(),
                     key=lambda kv: -sum(Decimal(d.row.txn.amount) for d in kv[1]))
    for (merchant, old_cat, new, old_pot, new_pot), ds in ordered[:60]:
        total = sum((Decimal(d.row.txn.amount) for d in ds), Decimal(0))
        add(f"| {merchant} | {len(ds)} | {_money(total)} | {old_cat} | {new} | {old_pot} | {new_pot} |")
    if len(ordered) > 60:
        add(f"| … {len(ordered) - 60} more groups in the CSV | | | | | | |")
    add("")

    m = result.migration
    add("## Migration")
    add("")
    add(f"- Old rules turned into merchant names: **{len(m.aliases)}**")
    add(f"- Merchant and payee defaults seeded from your history: **{len(m.seeded)}**")
    add(f"- Rules created: **{len(m.rules)}**" + (f" ({'; '.join(m.rules)})" if m.rules else ""))
    notes = result.decisions.leftovers_decided
    decided = [lo for lo in m.leftovers if lo.pattern in notes]
    rest = [lo for lo in m.leftovers if lo.pattern not in notes]
    handled = [lo for lo in rest if lo.already_handled]
    unused = [lo for lo in rest if lo.past_matches == 0]
    decide = [lo for lo in rest if lo not in handled and lo not in unused]
    add(f"- Old rules not converted: **{len(m.leftovers)}**: {len(decide)} need a decision, "
        f"{len(decided)} decided by you, {len(handled)} are already handled by the new "
        f"pipeline, {len(unused)} never matched")
    d = result.decisions
    if d.merchants or d.rules or d.hidden:
        add(f"- Your decisions: **{d.merchants}** merchants and payees, **{d.rules}** rules"
            + (f", {d.rules_disabled} migrated rule(s) replaced" if d.rules_disabled else "")
            + (f", {d.aliases_moved} name(s) moved to another merchant" if d.aliases_moved else "")
            + (f"; hidden: {', '.join(d.hidden)}" if d.hidden else ""))
    for c in result.pot_conflicts:
        add(f"- Pot conflict: {c}")
    add("")
    if decided:
        add("### Leftovers you decided")
        add("")
        add("| Pattern | Was | Decision |")
        add("| --- | --- | --- |")
        for lo in sorted(decided, key=lambda lo: (-lo.past_matches, lo.pattern)):
            pattern = lo.pattern.replace("|", "\\|")
            add(f"| `{pattern}` | {lo.target} | {notes[lo.pattern]} |")
        add("")
    for title, items, intro in (
        ("Leftovers that need a decision", decide,
         ("Keep as an Advanced rule, rewrite as a merchant rule, or drop. \"Now confirmed "
          "the same\" is how many of its past matches the new pipeline already gets right.")),
        ("Already handled by the new pipeline", handled,
         ("90% or more of what these matched is now confirmed in the same category. "
          "Safe to drop.")),
        ("Never matched", unused,
         ("No past payment matches these. Keep any you still expect to see (a merchant "
          "name you'll pay soon); the rest can go. Many are on the UK merchant list already.")),
    ):
        if not items:
            continue
        add(f"### {title}")
        add("")
        add(intro)
        add("")
        add("| Pattern | Category | Why it wasn't converted | Past matches | Now confirmed the same |")
        add("| --- | --- | --- | ---: | ---: |")
        for lo in sorted(items, key=lambda lo: (-lo.past_matches, lo.pattern)):
            pattern = lo.pattern.replace("|", "\\|")
            add(f"| `{pattern}` | {lo.target} | {lo.reason} | {lo.past_matches} | {lo.covered} |")
        add("")
    add("### Category mapping used (design §4.1)")
    add("")
    add("| Old | New |")
    add("| --- | --- |")
    for old, key in LEGACY_TO_KEY.items():
        cat = cats.by_key.get(key)
        add(f"| {old} | {cat.name if cat else key} |")
    md_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    result.report_path = md_path
    result.csv_path = csv_path
