"""Loads pots, income rules and account settings from a JSON file.

The file holds personal details (payee names, budgets), so keep it out of
git: see backend/seed.example.json for the shape.
"""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bank_account import BankAccount
from app.models.categorization_rule import CategorizationRule
from app.models.category_name import CategoryName
from app.models.income_rule import IncomeRule
from app.models.pot import Pot, PotCategory
from app.models.transaction import Transaction
from app.services.categoriser import recategorise_all, reload_rules
from app.services.pots import apply_income_rules
from app.services.taps import match_taps


async def apply_seed(session: AsyncSession, data: dict[str, Any]) -> dict[str, int]:
    counts = {"pots": 0, "categories": 0, "income_rules": 0, "rules": 0, "cards": 0}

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
        for category in spec.get("categories", []):
            existing = (
                await session.execute(
                    select(PotCategory).where(PotCategory.category == category)
                )
            ).scalar_one_or_none()
            if existing is None:
                session.add(PotCategory(pot_id=pot.id, category=category))
                counts["categories"] += 1
            else:
                existing.pot_id = pot.id
            if await session.get(CategoryName, category) is None:
                session.add(CategoryName(name=category))
    await session.flush()

    for spec in data.get("income_rules", []):
        pot = pots_by_name.get(spec["pot"])
        if pot is None:
            raise ValueError(f"Income rule points at unknown pot {spec['pot']!r}")
        amount = (
            Decimal(str(spec["amount"])) if spec.get("amount") is not None else None
        )
        exists = (
            await session.execute(
                select(IncomeRule).where(
                    IncomeRule.pattern == spec["pattern"], IncomeRule.amount == amount
                )
            )
        ).scalar_one_or_none()
        if exists is None:
            session.add(
                IncomeRule(
                    pattern=spec["pattern"],
                    amount=amount,
                    pot_id=pot.id,
                    priority=int(spec.get("priority", 10 if amount is not None else 0)),
                )
            )
            counts["income_rules"] += 1
        else:
            exists.pot_id = pot.id

    for spec in data.get("categorisation_rules", []):
        exists = (
            await session.execute(
                select(CategorizationRule).where(
                    CategorizationRule.pattern == spec["pattern"]
                )
            )
        ).scalar_one_or_none()
        if exists is None:
            session.add(
                CategorizationRule(
                    pattern=spec["pattern"],
                    category=spec["category"],
                    priority=int(spec.get("priority", 100)),
                    enabled=True,
                )
            )
            counts["rules"] += 1
        else:
            exists.category = spec["category"]

    for spec in data.get("wallet_cards", []):
        accounts = (await session.execute(select(BankAccount))).scalars().all()
        for account in accounts:
            label = f"{account.institution or ''} {account.name}".lower()
            if spec["account_contains"].lower() in label:
                account.wallet_card_names = spec["card_names"]
                counts["cards"] += 1

    await session.commit()
    await reload_rules(session)
    if counts["rules"]:
        await recategorise_all(session)

    # Income rules apply to money that has already arrived, too, whether it
    # came from live bank sync or an uploaded statement.
    credits = (
        (
            await session.execute(
                select(Transaction).where(
                    Transaction.is_credit == True,
                    Transaction.pot_source.is_(None),
                )
            )
        )
        .scalars()
        .all()
    )
    await apply_income_rules(session, list(credits))
    await match_taps(session)
    await session.commit()
    return counts


async def apply_seed_file(session: AsyncSession, path: Path) -> dict[str, int]:
    return await apply_seed(session, json.loads(path.read_text()))
