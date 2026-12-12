"""Your labelling decisions, kept in a file until phase 3 gives them screens.

The file lives in the git-ignored data folder (data/labelling/decisions.json)
because it names real merchants and people. Applying it is idempotent, so
every shadow run re-applies it after the one-off migration:

{
  "owner_names": ["Sam Taylor"],
  "categories": {"education": {"hidden": true, "move_to": "shopping"}},
  "merchants": [
    {"name": "Bread Co", "aliases": ["BREAD CO"], "category": "coffee_snacks"},
    {"list_id": "kfc", "category": "takeaway"},
    {"name": "A Friend", "payee": true, "aliases": ["A FRIEND"], "in_category": "from_people"}
  ],
  "rules": [
    {"id": "friend-rent", "payee": "A FRIEND", "direction": "in",
     "text": {"op": "contains", "value": "RENT AND BILLS"},
     "split": [{"category": "housing", "percent": 85}, {"category": "bills", "percent": 15}]},
    {"id": "duo", "text": {"op": "contains", "value": "SPOTIFY DUO"}, "category": "subscriptions"}
  ],
  "disable_migrated_rules": ["A FRIEND"],
  "leftovers_decided": {"FROM": "dropped: every payee is handled on its own"}
}

`owner_names` are the names on your accounts (design §3.4): a payee with one
of them is suggested as Between my accounts. A merchant entry names a merchant (by `list_id`, or by its first alias) and
sets its usual category for money out (`category`) and in (`in_category`).
Aliases that already point at another merchant move to this one.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.labelling.categories import CategoryIndex
from app.labelling.clean.common import norm
from app.labelling.pipeline import set_owner_names
from app.labelling.resolve import MERCHANT, PAYEE, MerchantResolver, display_name, merchant_key
from app.labelling.rules import make_rule
from app.models.merchant import Merchant
from app.models.rule import Rule

SOURCE = "decision"


class DecisionError(ValueError):
    pass


@dataclass
class DecisionsReport:
    merchants: int = 0
    aliases_moved: int = 0
    rules: int = 0
    rules_disabled: int = 0
    hidden: list[str] = field(default_factory=list)
    leftovers_decided: dict[str, str] = field(default_factory=dict)


def load_decisions(path: Path) -> dict:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def _cat_id(cats: CategoryIndex, key: str | None, where: str) -> int | None:
    if key is None:
        return None
    cat = cats.by_key.get(key)
    if cat is None:
        raise DecisionError(f"{where}: unknown category {key!r}")
    return cat.id


async def apply_decisions(session: AsyncSession, decisions: dict, resolver: MerchantResolver,
                          cats: CategoryIndex) -> DecisionsReport:
    """Apply before payments are resolved, so new aliases decide their merchant."""
    report = DecisionsReport(leftovers_decided=dict(decisions.get("leftovers_decided", {})))
    now = datetime.now()
    if "owner_names" in decisions:
        await set_owner_names(session, list(decisions["owner_names"]))

    # Categories: hide, and move your merchants' defaults to another category.
    moves: dict[int, int] = {}
    for key, opts in decisions.get("categories", {}).items():
        cat = cats.by_key.get(key)
        if cat is None:
            raise DecisionError(f"categories: unknown category {key!r}")
        if opts.get("hidden") and not cat.hidden:
            cat.hidden = True
        if cat.hidden:
            report.hidden.append(cat.name)
        if opts.get("move_to"):
            moves[cat.id] = _cat_id(cats, opts["move_to"], f"categories.{key}")
    if moves:
        for m in resolver.by_key.values():
            for attr in ("default_category_id", "default_in_category_id"):
                if getattr(m, attr) in moves:
                    setattr(m, attr, moves[getattr(m, attr)])

    for n, entry in enumerate(decisions.get("merchants", [])):
        where = f"merchants[{n}]"
        m = _merchant_for(entry, resolver, where)
        ns = PAYEE if m.is_payee else MERCHANT
        for raw in entry.get("aliases", []):
            alias = norm(raw)
            if resolver.add_alias(m, alias, ns, SOURCE):
                continue
            owner = resolver._aliases[ns]._items.get(alias)
            if owner is m:
                continue
            row = next((a for a in owner.aliases if a.namespace == ns and a.alias == alias), None)
            if row is not None:
                row.merchant = m  # moves it from the other merchant's aliases
                report.aliases_moved += 1
            resolver._aliases[ns].add(alias, m)
        out_id = _cat_id(cats, entry.get("category"), where)
        in_id = _cat_id(cats, entry.get("in_category"), where)
        if out_id is not None:
            m.default_category_id = out_id
        if in_id is not None:
            m.default_in_category_id = in_id
        if "always_review" in entry:
            m.always_review = bool(entry["always_review"])
        if out_id is not None or in_id is not None:
            m.confirmed_at = m.confirmed_at or now
            m.default_source = SOURCE
        report.merchants += 1

    session.add_all(resolver.created)
    resolver.created = []
    await session.flush()
    resolver.index_ids()

    # Rules the migration made that a decision replaces.
    replaced = [norm(s) for s in decisions.get("disable_migrated_rules", [])]
    if replaced:
        for rule in (await session.execute(
            select(Rule).where(Rule.created_from == "migration", Rule.enabled.is_(True))
        )).scalars():
            if any(s in norm(rule.note) for s in replaced):
                rule.enabled = False
                report.rules_disabled += 1

    mine = {
        r.note: r for r in (await session.execute(
            select(Rule).where(Rule.created_from == SOURCE)
        )).scalars()
    }
    for n, spec in enumerate(decisions.get("rules", [])):
        where = f"rules[{n}]"
        if not spec.get("id"):
            raise DecisionError(f"{where}: needs an id")
        conditions, actions = _rule_parts(spec, resolver, cats, where)
        note = f"decision {spec['id']}"
        rule = mine.get(note)
        if rule is None:
            session.add(make_rule(conditions, actions, SOURCE, note=note))
        else:
            fresh = make_rule(conditions, actions, SOURCE, note=note)
            rule.conditions, rule.actions = fresh.conditions, fresh.actions
            rule.specificity, rule.enabled = fresh.specificity, True
        report.rules += 1
    await session.flush()
    return report


def _merchant_for(entry: dict, resolver: MerchantResolver, where: str) -> Merchant:
    list_id = entry.get("list_id")
    if list_id:
        listed = resolver.list.entries.get(list_id)
        if listed is None:
            raise DecisionError(f"{where}: {list_id!r} isn't on the merchant list")
        return resolver._list_merchant(listed)
    aliases = [norm(a) for a in entry.get("aliases", [])]
    if not aliases:
        raise DecisionError(f"{where}: needs a list_id or at least one alias")
    ns = PAYEE if entry.get("payee") else MERCHANT
    # Keep the merchant that already owns the first alias exactly, so its
    # payments and history stay together.
    owner = resolver._aliases[ns]._items.get(aliases[0])
    if owner is not None and owner.key.startswith(("m:", "p:")) and not owner.list_id:
        if entry.get("name"):
            owner.display_name = entry["name"]
        return owner
    key = merchant_key(ns, aliases[0])
    m = resolver.by_key.get(key)
    if m is None:
        m = resolver.new_merchant(key, entry.get("name") or display_name(aliases[0]),
                                  is_payee=ns == PAYEE, source=SOURCE)
    return m


def _rule_parts(spec: dict, resolver: MerchantResolver, cats: CategoryIndex,
                where: str) -> tuple[dict, dict]:
    conditions: dict = {}
    for field_, ns in (("payee", PAYEE), ("merchant", MERCHANT)):
        if spec.get(field_):
            m = resolver.find_alias(norm(spec[field_]), ns)
            if m is None or m.id is None:
                raise DecisionError(f"{where}: no {field_} called {spec[field_]!r}")
            conditions["merchant_id"] = m.id
    for k in ("text", "amount", "direction", "accounts"):
        if spec.get(k):
            conditions[k] = spec[k]
    actions: dict = {}
    if spec.get("category"):
        actions["category_id"] = _cat_id(cats, spec["category"], where)
    if spec.get("pot_id"):
        actions["pot_id"] = spec["pot_id"]
    if spec.get("split"):
        actions["split"] = [
            {"category_id": _cat_id(cats, p["category"], where), "percent": p["percent"]}
            if p.get("category") else {"pot_id": p["pot_id"], "percent": p["percent"]}
            for p in spec["split"]
        ]
    return conditions, actions
