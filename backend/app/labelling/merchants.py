"""Labelling › Merchants (design §5.3): every merchant and payee, its usual
category, and merging ("TESCO EXPRESS" + "TESCO STORES" → Tesco).

A merge moves the merged merchant's aliases to the one you keep and leaves
the merged merchant as a redirect (`merged_into_id`), so a payment that
finds it, through the UK merchant list or its old key, lands on the one you
kept. Each moved alias remembers where it came from (`merge:<id>`), so a
merge can be undone.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.state import state_of
from app.labelling.corrections import checked_every_time, set_usual
from app.labelling.pipeline import rescan
from app.models.app_setting import AppSetting
from app.models.merchant import Merchant, MerchantAlias
from app.models.rule import Rule
from app.models.transaction import Transaction

DISMISSED = "merge_dismissed"


class MerchantError(ValueError):
    pass


@dataclass
class Usage:
    payments: int = 0
    total: Decimal = Decimal(0)
    latest: date | None = None


async def usage_by_merchant(session: AsyncSession) -> dict[int, Usage]:
    rows = await session.execute(
        select(Transaction.merchant_id, func.count(), func.sum(Transaction.amount),
               func.max(Transaction.date))
        .where(Transaction.merchant_id.is_not(None))
        .group_by(Transaction.merchant_id))
    out = {}
    for mid, n, total, latest in rows.all():
        out[mid] = Usage(n, Decimal(str(total or 0)), latest)
    return out


async def live_merchants(session: AsyncSession) -> list[Merchant]:
    """Merchants and payees, without the ones merged into others."""
    return list((await session.execute(
        select(Merchant).where(Merchant.merged_into_id.is_(None))
        .order_by(Merchant.display_name))).scalars())


def rules_by_merchant(rules: list[Rule]) -> dict[int, list[Rule]]:
    out: dict[int, list[Rule]] = {}
    for r in rules:
        mid = (r.conditions or {}).get("merchant_id")
        if mid:
            out.setdefault(mid, []).append(r)
    return out


# --- changing one merchant ---------------------------------------------------


async def update_merchant(session: AsyncSession, merchant: Merchant, *,
                          name: str | None = None,
                          out_category: tuple[bool, int | None] = (False, None),
                          in_category: tuple[bool, int | None] = (False, None),
                          always_review: bool | None = None) -> None:
    """Rename, set or clear the usual categories, or ask every time; then
    relabel. `out_category` / `in_category` are (change it?, new id or None)."""
    async with state_of(session).relabel_lock:
        try:
            if name is not None:
                name = name.strip()
                if not name:
                    raise MerchantError("Give it a name")
                merchant.display_name = name
            if always_review is True:
                merchant.always_review = True
                merchant.default_category_id = None
                merchant.default_in_category_id = None
                merchant.default_source = "review"
                merchant.checked_at = datetime.now()
            elif always_review is False:
                merchant.always_review = False
            for is_credit, (change, cid) in ((False, out_category), (True, in_category)):
                if change:
                    set_usual(merchant, is_credit, cid, "correction" if cid else "review")
            await session.flush()
            await rescan(session, legacy_manual=False)
        except Exception:
            await session.rollback()
            raise
        await session.commit()


# --- merging -----------------------------------------------------------------


async def merge(session: AsyncSession, keep: Merchant, others: list[Merchant]) -> int:
    """Merge `others` into `keep`. Returns how many payments moved."""
    if not others:
        raise MerchantError("Choose the merchants to merge")
    for m in others:
        if m.id == keep.id:
            raise MerchantError("A merchant can't be merged into itself")
        if bool(m.is_payee) != bool(keep.is_payee):
            raise MerchantError("A business and a person can't be merged")
        if m.merged_into_id is not None:
            raise MerchantError(f"{m.display_name} is already merged")
    usage = await usage_by_merchant(session)
    moved = sum(usage.get(m.id, Usage()).payments for m in others)
    async with state_of(session).relabel_lock:
        try:
            ids = {m.id for m in others}
            for m in others:
                for alias in list(m.aliases):
                    alias.merchant = keep  # moves it between the two collections
                    alias.source = f"merge:{m.id}"
                # Defaults the kept merchant lacks come from the merged one.
                if not checked_every_time(keep):
                    if keep.default_category_id is None and m.default_category_id is not None:
                        keep.default_category_id = m.default_category_id
                        keep.default_source = keep.default_source or m.default_source
                    if keep.default_in_category_id is None and m.default_in_category_id is not None:
                        keep.default_in_category_id = m.default_in_category_id
                m.merged_into_id = keep.id
            # Earlier merges into these now point at the one kept.
            for m in (await session.execute(
                    select(Merchant).where(Merchant.merged_into_id.in_(ids)))).scalars():
                m.merged_into_id = keep.id
            for rule in (await session.execute(select(Rule))).scalars():
                if (rule.conditions or {}).get("merchant_id") in ids:
                    rule.conditions = {**rule.conditions, "merchant_id": keep.id}
            await session.flush()
            await rescan(session, legacy_manual=False)
        except Exception:
            await session.rollback()
            raise
        await session.commit()
    return moved


async def unmerge(session: AsyncSession, merged: Merchant) -> None:
    """Undo a merge: the merchant and the aliases it brought come back."""
    if merged.merged_into_id is None:
        raise MerchantError(f"{merged.display_name} isn't merged")
    async with state_of(session).relabel_lock:
        try:
            for alias in (await session.execute(select(MerchantAlias).where(
                    MerchantAlias.source == f"merge:{merged.id}"))).scalars():
                alias.merchant = merged
                alias.source = "merge-undone"
            merged.merged_into_id = None
            await session.flush()
            await rescan(session, legacy_manual=False)
        except Exception:
            await session.rollback()
            raise
        await session.commit()


# --- suggested merges --------------------------------------------------------


def _norm(name: str) -> str:
    """'Sainsbury's' and 'SAINSBURYS' -> 'SAINSBURY'."""
    letters = re.sub(r"[^A-Z0-9]", "", name.upper())
    return letters[:-1] if letters.endswith("S") and len(letters) > 4 else letters


def _pair_key(a: int, b: int) -> str:
    return f"{min(a, b)}-{max(a, b)}"


@dataclass
class Suggestion:
    merchants: list[Merchant]
    reason: str
    key: str = ""
    ids: list[int] = field(default_factory=list)


async def dismissed(session: AsyncSession) -> set[str]:
    setting = await session.get(AppSetting, DISMISSED)
    return set(setting.value or []) if setting and isinstance(setting.value, list) else set()


async def dismiss(session: AsyncSession, ids: list[int]) -> None:
    """Not the same: don't suggest merging these again."""
    keys = await dismissed(session)
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            keys.add(_pair_key(a, b))
    setting = await session.get(AppSetting, DISMISSED)
    if setting is None:
        session.add(AppSetting(key=DISMISSED, value=sorted(keys)))
    else:
        setting.value = sorted(keys)
    await session.commit()


async def suggested_merges(session: AsyncSession) -> list[Suggestion]:
    """Merchants that look like one business: the same name once spaces,
    punctuation and a trailing S are ignored, or the same brand on the UK
    merchant list. Only merchants with payments, and never a pair you said
    aren't the same."""
    usage = await usage_by_merchant(session)
    merchants = [m for m in await live_merchants(session) if m.id in usage]
    skip = await dismissed(session)
    groups: dict[tuple, list[Merchant]] = {}
    for m in merchants:
        groups.setdefault(("name", bool(m.is_payee), _norm(m.display_name)), []).append(m)
        # The same list entry, not just the same brand: "Uber" and "Uber Eats"
        # are variants on purpose (different categories).
        if m.list_id and not m.is_payee:
            groups.setdefault(("list", False, m.list_id), []).append(m)
    out: list[Suggestion] = []
    seen: set[frozenset[int]] = set()
    for (how, _, _), members in groups.items():
        if len(members) < 2:
            continue
        # Leave out any member you've said differs from all the others.
        keep = [m for m in members
                if any(_pair_key(m.id, o.id) not in skip for o in members if o.id != m.id)]
        ids = frozenset(m.id for m in keep)
        if len(keep) < 2 or ids in seen:
            continue
        seen.add(ids)
        keep.sort(key=lambda m: -usage[m.id].payments)
        reason = ("Same name, written differently" if how == "name"
                  else "The same business on the UK merchant list")
        out.append(Suggestion(keep, reason, "-".join(str(i) for i in sorted(ids)),
                              [m.id for m in keep]))
    out.sort(key=lambda s: -sum(usage[m.id].payments for m in s.merchants))
    return out
