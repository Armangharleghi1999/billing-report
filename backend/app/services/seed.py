"""Loads pots, labelling choices and account settings from a JSON file.

The file holds personal details (payee names, budgets), so keep it out of
git: see backend/seed.example.json for the shape. Besides `pots` and
`wallet_cards` it takes the same sections as the decisions file
(app/labelling/decisions.py): `owner_names`, `categories`, `merchants` and
`rules`, where a rule or split part can name a pot by `"pot": "Groceries"`.
"""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.labelling.categories import ensure_categories, load_category_index
from app.labelling.decisions import apply_decisions
from app.labelling.live import relabel
from app.labelling.merchant_list import bundled_list
from app.labelling.resolve import MerchantResolver
from app.models.bank_account import BankAccount
from app.models.pot import Pot, PotCategory
from app.services.taps import match_taps

_OLD_KEYS = ("income_rules", "categorisation_rules")


def _pot_ids(spec: dict, pots: dict[str, Pot]) -> dict:
    """{"pot": "Groceries"} -> {"pot_id": 3}, in a rule and its split parts."""
    def fix(d: dict) -> dict:
        d = dict(d)
        if "pot" in d:
            pot = pots.get(d.pop("pot"))
            if pot is None:
                raise ValueError(f"A rule points at unknown pot {spec.get('pot')!r}")
            d["pot_id"] = pot.id
        return d
    out = fix(spec)
    if out.get("split"):
        out["split"] = [fix(p) for p in out["split"]]
    return out


async def apply_seed(session: AsyncSession, data: dict[str, Any]) -> dict[str, int]:
    old = [k for k in _OLD_KEYS if data.get(k)]
    if old:
        raise ValueError(
            f"{', '.join(old)} are from the old rules: use 'merchants' and 'rules' "
            "instead (see seed.example.json)")
    counts = {"pots": 0, "categories": 0, "merchants": 0, "rules": 0, "cards": 0}
    await ensure_categories(session)
    cats = await load_category_index(session)

    pots_by_name: dict[str, Pot] = {
        p.name: p for p in (await session.execute(select(Pot))).scalars().all()
    }
    for order, spec in enumerate(data.get("pots", [])):
        pot = pots_by_name.get(spec["name"])
        if pot is None:
            pot = Pot(name=spec["name"], monthly_budget=Decimal(str(spec["budget"])))
            session.add(pot)
            pots_by_name[pot.name] = pot
            counts["pots"] += 1
        pot.monthly_budget = Decimal(str(spec["budget"]))
        pot.sort_order = order
        pot.is_default = bool(spec.get("default", False))
        await session.flush()
        for name in spec.get("categories", []):
            cat = cats.by_name.get(name) or cats.for_legacy(name)
            if cat is None:
                raise ValueError(f"Pot {spec['name']!r}: unknown category {name!r}")
            existing = (await session.execute(
                select(PotCategory).where(PotCategory.category == cat.name)
            )).scalar_one_or_none()
            if existing is None:
                session.add(PotCategory(pot_id=pot.id, category=cat.name))
                counts["categories"] += 1
            else:
                existing.pot_id = pot.id
    await session.flush()

    decisions = {k: data[k] for k in ("owner_names", "categories", "merchants") if k in data}
    decisions["rules"] = [_pot_ids(r, pots_by_name) for r in data.get("rules", [])]
    if any(decisions.values()):
        resolver = await MerchantResolver.load(session, bundled_list())
        report = await apply_decisions(session, decisions, resolver, cats)
        counts["merchants"], counts["rules"] = report.merchants, report.rules

    for spec in data.get("wallet_cards", []):
        accounts = (await session.execute(select(BankAccount))).scalars().all()
        for account in accounts:
            label = f"{account.institution or ''} {account.name}".lower()
            if spec["account_contains"].lower() in label:
                account.wallet_card_names = spec["card_names"]
                counts["cards"] += 1

    await session.commit()
    await match_taps(session)
    await session.commit()
    await relabel(session)
    return counts


async def apply_seed_file(session: AsyncSession, path: Path) -> dict[str, int]:
    return await apply_seed(session, json.loads(path.read_text()))
