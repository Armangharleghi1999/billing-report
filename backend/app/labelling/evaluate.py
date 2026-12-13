"""Measuring accuracy (design §11).

Reads the label columns a rescan or shadow run wrote, and reports:
- coverage: payments confirmed without anyone reviewing them;
- review load: payments a month that would reach To review;
- with a gold set (payments you checked by hand): precision of confirmed
  labels, how often the suggestion was right, and the old rules' score on
  the same payments as a baseline.

The gold set is a CSV in the git-ignored data/ folder:
    sample_gold(...)  writes ~300 payments with `correct_category` filled in
                      from today's label; fix the wrong ones in a spreadsheet.
    read_gold(...)    reads it back; evaluate(...) scores against it.
"""

from __future__ import annotations

import csv
import random
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from app.labelling.categories import CategoryIndex
from app.labelling.engine import CONFIRMED
from app.labelling.pipeline import Row

GOLD_COLUMNS = [
    "txn_id", "date", "bank", "direction", "amount", "description", "provider_merchant",
    "old_category", "new_state", "new_category", "correct_category",
]


@dataclass
class Scores:
    payments: int = 0
    confirmed_auto: int = 0  # confirmed by anything except a manual label
    review_by_month: dict[str, int] = field(default_factory=dict)
    by_bank: dict[str, tuple[int, int]] = field(default_factory=dict)  # bank -> (confirmed, all)
    gold_rows: int = 0
    gold_missing: int = 0
    confirmed_checked: int = 0
    confirmed_right: int = 0
    suggested_checked: int = 0
    suggested_right: int = 0
    unknown_in_gold: int = 0
    pot_only: int = 0  # confirmed by a rule that sets only the pot (no category to score)
    old_right: int = 0
    wrong: list[tuple[int, str, str, str]] = field(default_factory=list)  # id, desc, got, want
    bad_names: Counter = field(default_factory=Counter)

    @property
    def coverage(self) -> float:
        return self.confirmed_auto / self.payments if self.payments else 0.0

    @property
    def precision(self) -> float | None:
        return self.confirmed_right / self.confirmed_checked if self.confirmed_checked else None

    @property
    def suggestion_accuracy(self) -> float | None:
        return self.suggested_right / self.suggested_checked if self.suggested_checked else None


def _shown(row: Row) -> int | None:
    t = row.txn
    return t.category_id if t.label_state == CONFIRMED else t.suggested_category_id


def evaluate(rows: list[Row], cats: CategoryIndex, gold: dict[int, str] | None = None) -> Scores:
    s = Scores()
    countable = [r for r in rows if r.countable]
    s.payments = len(countable)
    review: dict[str, int] = defaultdict(int)
    banks: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for r in countable:
        auto = r.txn.label_state == CONFIRMED and r.txn.label_source != "manual"
        s.confirmed_auto += auto
        banks[r.bank][0] += auto
        banks[r.bank][1] += 1
        if r.txn.label_state != CONFIRMED:
            review[r.txn.date.strftime("%Y-%m")] += 1
    s.review_by_month = dict(sorted(review.items()))
    s.by_bank = {b: (v[0], v[1]) for b, v in sorted(banks.items())}

    if gold:
        by_id = {r.txn.id: r for r in rows}
        s.gold_rows = len(gold)
        for txn_id, want_name in gold.items():
            r = by_id.get(txn_id)
            want = cats.by_name.get(want_name)
            if r is None:
                s.gold_missing += 1
                continue
            if want is None:
                s.bad_names[want_name] += 1
                continue
            old = cats.for_legacy(r.txn.category)
            s.old_right += bool(old and old.id == want.id)
            got = _shown(r)
            if r.txn.label_state == CONFIRMED and got is None:
                s.pot_only += 1
            elif r.txn.label_state == CONFIRMED:
                s.confirmed_checked += 1
                s.confirmed_right += got == want.id
            elif got is not None:
                s.suggested_checked += 1
                s.suggested_right += got == want.id
            else:
                s.unknown_in_gold += 1
            if got is not None and got != want.id and r.txn.label_state == CONFIRMED:
                s.wrong.append((txn_id, r.txn.description, cats.by_id[got].name, want.name))
    return s


def sample_gold(rows: list[Row], cats: CategoryIndex, path: Path, size: int = 300,
                seed: int = 2026, exclude: set[int] | None = None) -> int:
    """Write a stratified sample (by bank and old category) for checking by hand.

    `exclude`: payments already in another gold set, so a fresh sample is a
    fair test of fixes made after looking at the first one.
    """
    rng = random.Random(seed)
    exclude = exclude or set()
    strata: dict[tuple[str, str], list[Row]] = defaultdict(list)
    for r in rows:
        if r.countable and r.txn.id not in exclude:
            old = cats.for_legacy(r.txn.category)
            strata[(r.bank, old.key if old else "")].append(r)
    total = sum(len(v) for v in strata.values())
    chosen: list[Row] = []
    for members in strata.values():
        want = max(2, round(size * len(members) / total))
        chosen.extend(rng.sample(members, min(want, len(members))))
    rng.shuffle(chosen)
    chosen = sorted(chosen[:size], key=lambda r: (r.txn.date, r.txn.id))

    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh)
        w.writerow(GOLD_COLUMNS)
        for r in chosen:
            t = r.txn
            old = cats.for_legacy(t.category)
            shown = _shown(r)
            w.writerow([
                t.id, t.date, r.bank, "in" if t.is_credit else "out", t.amount, t.description,
                t.merchant or "", old.name if old else (t.category or ""), t.label_state or "",
                cats.by_id[shown].name if shown in cats.by_id else "",
                old.name if old else "",
            ])
    names = sorted((c for c in cats.by_id.values() if not c.hidden),
                   key=lambda c: (c.sort_order, c.name))
    (path.parent / "category-names.txt").write_text(
        "Valid values for correct_category:\n" + "\n".join(c.name for c in names) + "\n",
        encoding="utf-8",
    )
    return len(chosen)


def read_gold(path: Path) -> dict[int, str]:
    with path.open(newline="", encoding="utf-8-sig") as fh:
        return {
            int(row["txn_id"]): row["correct_category"].strip()
            for row in csv.DictReader(fh)
            if row.get("txn_id") and row.get("correct_category", "").strip()
        }


def format_scores(s: Scores) -> str:
    def pct(x: float | None) -> str:
        return "-" if x is None else f"{x:.1%}"

    lines = [
        f"Payments that count: {s.payments}",
        f"Coverage (confirmed without review): {s.confirmed_auto} ({pct(s.coverage)})",
        "By bank: " + ", ".join(f"{b} {c}/{n}" for b, (c, n) in s.by_bank.items()),
        "To review per month (last 12): "
        + ", ".join(f"{m} {n}" for m, n in list(s.review_by_month.items())[-12:]),
    ]
    if s.gold_rows:
        lines += [
            f"Gold set: {s.gold_rows} payments ({s.gold_missing} no longer in the database)",
            (f"  Precision of confirmed labels: {s.confirmed_right}/{s.confirmed_checked} "
             f"({pct(s.precision)})  target >= 99%"),
            (f"  Suggestion accuracy: {s.suggested_right}/{s.suggested_checked} "
             f"({pct(s.suggestion_accuracy)})"),
            f"  Unknown (no suggestion): {s.unknown_in_gold}",
            f"  Pot set by a rule, no category to score: {s.pot_only}",
            f"  Old rules on the same payments: {s.old_right}/{s.gold_rows - s.gold_missing}",
        ]
        if s.bad_names:
            lines.append("  Not category names (fix in the CSV): "
                         + ", ".join(f"{k!r} x{v}" for k, v in s.bad_names.items()))
        for txn_id, desc, got, want in s.wrong[:25]:
            lines.append(f"  wrong: #{txn_id} {desc[:40]!r} confirmed {got}, should be {want}")
    return "\n".join(lines)
