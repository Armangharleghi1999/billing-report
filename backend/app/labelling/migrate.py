"""Migration from the old regex rules (design §10, steps 1-3).

Step 1  categories: create the shipped list; old names map via LEGACY_TO_KEY.
Step 3  rules: a rule that is a plain word (or a list of words) becomes a
        merchant alias with that category as its default, but only when the
        word starts the names of past payments and those payments agree.
        Everything else goes on the leftovers list for you to keep, rewrite
        or drop: regexes, keyword rules that match inside descriptions,
        rules that never matched, and rules your history disagrees with.
Step 2  merchant defaults from history: a merchant with at least 2 payments,
        90% or more in one category, becomes confirmed with that default.

Neither step gives a payee (a person) Between my accounts or Card repayment:
only structural evidence (stage 3) can say money stayed yours, or a
namesake's or relative's payments would quietly vanish from spending.
(Savings and Investments can be learned: a platform shows as a payee too.)
Nor does a bare processor name ("STRIPE") get a default: it stands for many
businesses.

Step 3 runs before step 2 so converted aliases decide which merchant a
payment belongs to before history is counted.
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.labelling.categories import CategoryIndex
from app.labelling.clean.common import is_processor_only, norm
from app.labelling.pipeline import Row
from app.labelling.prefix_index import PrefixIndex
from app.labelling.resolve import MERCHANT, PAYEE, MerchantResolver, display_name, merchant_key
from app.labelling.rules import make_rule
from app.models.categorization_rule import CategorizationRule
from app.models.category import Category
from app.models.income_rule import IncomeRule
from app.models.merchant import Merchant
from app.models.pot import Pot
from app.labelling.text import text_for

MIN_PAYMENTS = 2
MIN_AGREEMENT = 0.9
# Categories only stage 3's evidence may give a payee.
_STRUCTURAL_ONLY = frozenset({"transfers", "card_repayment"})


def _split_alternation(pattern: str) -> list[str]:
    """Split a regex pattern on top-level | (respects groups and character classes)."""
    parts: list[list[str]] = [[]]
    depth = 0
    in_class = False
    i = 0
    while i < len(pattern):
        ch = pattern[i]
        if ch == "\\":
            parts[-1].append(ch)
            if i + 1 < len(pattern):
                i += 1
                parts[-1].append(pattern[i])
        elif in_class:
            parts[-1].append(ch)
            if ch == "]":
                in_class = False
        elif ch == "[":
            parts[-1].append(ch)
            in_class = True
        elif ch == "(":
            parts[-1].append(ch)
            depth += 1
        elif ch == ")":
            parts[-1].append(ch)
            depth -= 1
        elif ch == "|" and depth == 0:
            parts.append([])
        else:
            parts[-1].append(ch)
        i += 1
    return ["".join(p) for p in parts if "".join(p).strip()]


@dataclass
class Leftover:
    pattern: str
    target: str  # category name or "pot <name>"
    reason: str
    past_matches: int
    category_key: str | None = None
    # Of the past matches, how many the new pipeline confirms in the same
    # category anyway (set by assess_leftovers after labelling).
    covered: int = 0

    @property
    def already_handled(self) -> bool:
        return self.past_matches > 0 and self.covered >= MIN_AGREEMENT * self.past_matches


@dataclass
class MigrationReport:
    aliases: list[tuple[str, str, str]] = field(default_factory=list)  # (word, namespace, category)
    rules: list[str] = field(default_factory=list)
    leftovers: list[Leftover] = field(default_factory=list)
    seeded: list[tuple[str, str, str, int, float]] = field(default_factory=list)
    # (merchant, direction, category, payments, agreement)


_META = re.compile(r"[.^$*+?{}\[\]|()\\]")
_ESCAPED = re.compile(r"\\([.*&\-/'+ ])")


def plain_words(pattern: str) -> list[str] | None:
    """The words of a rule that is only words: 'TESCO|\\bLIDL\\b' -> ['TESCO', 'LIDL'].

    None if any part uses real regex features.
    """
    words = []
    for part in _split_alternation(pattern):
        p = part.strip()
        p = re.sub(r"^\^", "", p)
        p = re.sub(r"^\\b|\\b$", "", p)
        p = re.sub(r"\$$", "", p)
        p = _ESCAPED.sub(r"\1", p)
        if not p.strip() or _META.search(p):
            return None
        words.append(norm(p))
    return words


def _prefix_of(word: str, name: str | None) -> bool:
    index: PrefixIndex[bool] = PrefixIndex()
    index.add(word, True)
    return index.find(name) is not None


def _default_attr(kind: str, namespace: str) -> list[str]:
    """Which default(s) a category of this kind sets on a merchant or payee."""
    if kind in {"income", "salary"}:
        return ["default_in_category_id"]
    if kind == "internal":
        return ["default_category_id", "default_in_category_id"]
    return ["default_category_id"]


def _row_namespace(row: Row) -> str:
    return PAYEE if row.cleaned.is_payee else MERCHANT


async def convert_rules(
    session: AsyncSession,
    rows: list[Row],
    resolver: MerchantResolver,
    cats: CategoryIndex,
    report: MigrationReport,
) -> None:
    """Step 3. Adds merchants and aliases to `resolver` (and the session)."""
    now = datetime.now()
    texts = [(row, text_for(row.txn).upper()) for row in rows]
    old_rules = (
        await session.execute(
            select(CategorizationRule)
            .where(CategorizationRule.enabled.is_(True))
            .order_by(CategorizationRule.priority.desc(), CategorizationRule.id)
        )
    ).scalars().all()

    for rule in old_rules:
        cat = cats.for_legacy(rule.category)
        try:
            rx = re.compile(rule.pattern, re.IGNORECASE)
        except re.error:
            rx = None
        text_hits = sum(1 for _, t in texts if rx and rx.search(t))
        words = plain_words(rule.pattern)
        if cat is None:
            report.leftovers.append(Leftover(rule.pattern, rule.category, "unknown category", text_hits))
            continue
        if words is None:
            report.leftovers.append(
                Leftover(rule.pattern, cat.name, "uses regex features", text_hits, cat.key))
            continue
        for word in words:
            _convert_word(word, cat, rows, texts, resolver, cats, report, now)

    pot_names = dict((await session.execute(select(Pot.id, Pot.name))).all())
    income_rules = (await session.execute(select(IncomeRule))).scalars().all()
    pending = [
        p for ir in income_rules
        if (p := _convert_income_rule(ir, rows, texts, resolver, report, pot_names)) is not None
    ]
    # New merchants need ids before rules can point at them.
    session.add_all(resolver.created)
    resolver.created = []
    await session.flush()
    resolver.index_ids()
    for payee, conditions, actions, pattern in pending:
        conditions["merchant_id"] = payee.id
        session.add(make_rule(conditions, actions, "migration", note=f"income rule {pattern!r}"))
    await session.flush()


def _convert_word(word: str, cat: Category, rows: list[Row], texts, resolver: MerchantResolver,
                  cats: CategoryIndex, report: MigrationReport, now: datetime) -> None:
    category_id, category_name, kind = cat.id, cat.name, cat.kind

    def leftover(reason: str, matches: int) -> None:
        report.leftovers.append(Leftover(original, category_name, reason, matches, cat.key))

    original = word
    # "TO J SMITH" / "FROM J SMITH" name a payee, for one direction only.
    to_from = re.match(r"^(TO|FROM)\s+(.+)$", word)
    if to_from:
        word = to_from.group(2)
    hits = [r for r in rows if _prefix_of(word, r.cleaned.counterparty)
            or (not r.cleaned.is_payee and _prefix_of(word, r.cleaned.hint_name))]
    if to_from:
        money_in = to_from.group(1) == "FROM"
        hits = [r for r in hits if r.cleaned.is_payee and bool(r.txn.is_credit) == money_in]
    inside = sum(1 for _, t in texts if re.search(rf"(?<![A-Z0-9]){re.escape(word)}(?![A-Z0-9])", t))
    if not hits:
        reason = "never matched" if inside == 0 else (
            "matches words inside descriptions, not the start of a merchant name"
        )
        leftover(reason, inside)
        return
    agree = sum(1 for r in hits if cats.for_legacy(r.txn.category) and
                cats.for_legacy(r.txn.category).id == category_id)
    share = agree / len(hits)
    if share < MIN_AGREEMENT:
        leftover(f"past payments disagree (only {share:.0%} were {category_name})", len(hits))
        return
    namespace = Counter(_row_namespace(r) for r in hits).most_common(1)[0][0]
    if namespace == PAYEE and cat.key in _STRUCTURAL_ONLY:
        leftover(f"a person can't be {category_name} from history alone", len(hits))
        return
    if is_processor_only(word):
        leftover("a payment processor, not a merchant", len(hits))
        return
    entry = resolver.list.find(word) if namespace == MERCHANT else None
    if entry is not None and entry.always_review:
        leftover(f"{entry.name} is always reviewed, so it gets no default", len(hits))
        return
    key = merchant_key(namespace, word)
    merchant = resolver.by_key.get(key)
    if merchant is None:
        merchant = resolver.new_merchant(
            key, entry.name if entry and entry.name.upper() == word else display_name(word),
            is_payee=namespace == PAYEE, source="migration",
            list_id=entry.list_id if entry else None,
        )
    if not resolver.add_alias(merchant, word, namespace, "migration"):
        leftover("duplicate of another rule", len(hits))
        return
    for attr in _default_attr(kind, namespace):
        if getattr(merchant, attr) is None:
            setattr(merchant, attr, category_id)
            merchant.default_source = merchant.default_source or "rule"
    merchant.confirmed_at = merchant.confirmed_at or now
    report.aliases.append((word, namespace, category_name))


def _convert_income_rule(ir: IncomeRule, rows, texts, resolver: MerchantResolver,
                         report: MigrationReport, pot_names: dict[int, str],
                         ) -> tuple[Merchant, dict, dict, str] | None:
    """An income rule naming one payer becomes a rule: that payer -> pot.

    "J SMITH" stays a payer condition; "J SMITH.*(RENT|BILLS)" becomes the
    payer plus a description condition for the rest; an amount carries over.
    """
    target = f"pot {pot_names.get(ir.pot_id, ir.pot_id)}" + (
        f" when £{ir.amount}" if ir.amount is not None else "")
    try:
        rx = re.compile(ir.pattern, re.IGNORECASE)
        text_hits = sum(1 for r, t in texts if r.txn.is_credit and rx.search(t))
    except re.error:
        text_hits = 0
    head, sep, tail = ir.pattern.partition(".*")
    words = plain_words(head if sep else ir.pattern)
    if sep and tail:
        try:
            re.compile(tail)
        except re.error:
            words = None
    if not words or len(words) != 1:
        report.leftovers.append(Leftover(ir.pattern, target, "income rule matches keywords, not a payer", text_hits))
        return None
    word = words[0]
    payees = [r for r in rows if r.cleaned.is_payee and r.txn.is_credit
              and _prefix_of(word, r.cleaned.counterparty)]
    if not payees:
        report.leftovers.append(Leftover(ir.pattern, target, "no payer starts with this name", text_hits))
        return None
    key = merchant_key(PAYEE, word)
    payee = resolver.by_key.get(key) or resolver.new_merchant(
        key, display_name(word), is_payee=True, source="migration")
    resolver.add_alias(payee, word, PAYEE, "migration")
    conditions: dict = {"merchant_id": None, "direction": "in"}
    if sep and tail:
        conditions["text"] = {"op": "regex", "value": tail}
    if ir.amount is not None:
        conditions["amount"] = {"op": "eq", "value": str(Decimal(ir.amount))}
    report.rules.append(f"{word} -> {target}")
    return payee, conditions, {"pot_id": ir.pot_id}, ir.pattern


def seed_defaults(rows: list[Row], resolver: MerchantResolver, cats: CategoryIndex,
                  report: MigrationReport) -> None:
    """Step 2: confirmed defaults from history, per direction."""
    now = datetime.now()
    groups: dict[tuple[int, bool], list[Row]] = {}
    for row in rows:
        groups.setdefault((row.txn.merchant_id, bool(row.txn.is_credit)), []).append(row)
    other = cats.by_key.get("other")
    for (merchant_id, is_credit), members in groups.items():
        m = resolver.by_id.get(merchant_id)
        if m is None or m.always_review or len(members) < MIN_PAYMENTS:
            continue
        if is_credit and not m.is_payee:
            continue  # refunds follow the spending default
        attr = "default_in_category_id" if is_credit else "default_category_id"
        if getattr(m, attr) is not None:
            continue
        counts = Counter(
            (c.id if c else None) for c in (cats.for_legacy(r.txn.category) for r in members)
        )
        top, n = counts.most_common(1)[0]
        share = n / len(members)
        if top is None or (other and top == other.id) or share < MIN_AGREEMENT:
            continue
        if cats.by_id[top].hidden:
            continue
        kind = cats.kind(top)
        if not is_credit and kind in {"income", "salary"}:
            continue
        if m.is_payee and cats.key(top) in _STRUCTURAL_ONLY:
            continue  # only stage 3 can say money stayed yours
        if is_processor_only(m.display_name):
            continue  # "Stripe" alone could be any business
        setattr(m, attr, top)
        m.default_source = m.default_source or "history"
        m.confirmed_at = m.confirmed_at or now
        report.seeded.append(
            (m.display_name, "in" if is_credit else "out", cats.by_id[top].name, len(members), share)
        )


def assess_leftovers(leftovers: list[Leftover], rows: list[Row], labels: dict,
                     cats: CategoryIndex) -> None:
    """Count, for each leftover, the past matches the new pipeline already
    confirms in the same category, so the report can say "already handled"."""
    texts = [(row, text_for(row.txn).upper()) for row in rows]
    for lo in leftovers:
        cat = cats.by_key.get(lo.category_key) if lo.category_key else None
        if cat is None:
            continue
        try:
            if plain_words(lo.pattern) == [lo.pattern]:
                rx = re.compile(rf"(?<![A-Z0-9]){re.escape(lo.pattern)}(?![A-Z0-9])")
            else:
                rx = re.compile(lo.pattern, re.IGNORECASE)
        except re.error:
            continue
        lo.covered = sum(
            1 for row, t in texts
            if rx.search(t)
            and labels[row.txn.id].state == "confirmed"
            and labels[row.txn.id].category_id == cat.id
        )
