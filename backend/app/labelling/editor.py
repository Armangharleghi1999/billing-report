"""The rule editor (design §5.1-5.3): preview a rule, save it, delete it.

The preview works on stored payments without relabelling anything, so it is
quick enough to run as you type: which past payments the rule's conditions
match, which of those it would actually decide (a payment you labelled by
hand, a transfer between your accounts, or a more specific rule comes
first), and which existing rules it overlaps, with which one wins.

Saving (or deleting) relabels every payment, like any other change.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts.state import state_of
from app.labelling.pipeline import PINNED_SOURCES, rescan
from app.labelling.rules import (
    CompiledRule,
    RuleContext,
    RuleError,
    RuleSet,
    _compile_text,
    make_rule,
    specificity,
    validate,
)
from app.labelling.text import text_for
from app.models.rule import Rule
from app.models.tap_event import TapEvent
from app.models.transaction import Transaction
from app.services.sources import countable_transactions, statement_source_by_id

_ALL = (date(1900, 1, 1), date(2999, 12, 31))
NEWEST = float("inf")  # an unsaved rule is newer than every saved one


def account_key(txn: Transaction, sources: dict[int, str]) -> str:
    if txn.account_id is not None:
        return f"account:{txn.account_id}"
    return f"pdf:{sources.get(txn.statement_id or 0)}"


async def contexts(session: AsyncSession) -> list[tuple[Transaction, RuleContext]]:
    """What a rule sees for each payment that counts, newest first."""
    sources = await statement_source_by_id(session)
    txns = await countable_transactions(session, *_ALL)
    txns.sort(key=lambda t: (t.date, t.id), reverse=True)
    return [
        (t, RuleContext(t.merchant_id, text_for(t), Decimal(t.amount), bool(t.is_credit),
                        account_key(t, sources)))
        for t in txns
    ]


@dataclass
class Match:
    """A past payment the rule's conditions match."""

    txn: Transaction
    # rule: this rule decides it. manual: you set it by hand. transfer: it's
    # between your accounts. other_rule: a more specific rule decides it.
    decided_by: str
    other_rule_id: int | None = None


@dataclass
class Overlap:
    rule_id: int
    payments: int  # payments both rules match
    this_wins: bool


@dataclass
class RulePreview:
    matches: list[Match]
    overlaps: list[Overlap]
    stops: int = 0  # editing: payments the saved version decides that this one won't
    specificity: int = 0
    follows: list[Match] = field(default_factory=list)

    @property
    def total(self) -> Decimal:
        return sum((Decimal(m.txn.amount) for m in self.follows), Decimal(0))


def _beats(spec: int, rank: float, other: Rule) -> bool:
    """Does a rule with this specificity and id rank come before `other`?"""
    return (spec, rank) > (other.specificity or 0, other.id or 0)


async def preview_rule(session: AsyncSession, conditions: dict, actions: dict,
                       rule_id: int | None = None) -> RulePreview:
    """What this rule would do, without saving it. Raises RuleError if it's invalid."""
    validate(conditions, actions)
    spec = specificity(conditions)
    rank = rule_id if rule_id is not None else NEWEST
    candidate = CompiledRule(Rule(id=rule_id, conditions=conditions, actions=actions,
                                  specificity=spec), _compile_text(conditions))
    others = RuleSet([r for r in (await session.execute(
        select(Rule).where(Rule.enabled.is_(True)))).scalars() if r.id != rule_id])
    matches: list[Match] = []
    overlaps: dict[int, Overlap] = {}
    stops = 0
    for txn, ctx in await contexts(session):
        if not candidate.matches(ctx):
            if rule_id is not None and txn.label_rule_id == rule_id:
                stops += 1
            continue
        if txn.label_source in PINNED_SOURCES and txn.category_id is not None:
            matches.append(Match(txn, "manual"))
            continue
        if txn.label_source == "transfer":
            matches.append(Match(txn, "transfer"))
            continue
        other = others.first_match(ctx)
        if other is None:
            matches.append(Match(txn, "rule"))
            continue
        wins = _beats(spec, rank, other)
        o = overlaps.setdefault(other.id, Overlap(other.id, 0, wins))
        o.payments += 1
        matches.append(Match(txn, "rule") if wins else Match(txn, "other_rule", other.id))
    return RulePreview(
        matches=matches,
        overlaps=sorted(overlaps.values(), key=lambda o: -o.payments),
        stops=stops,
        specificity=spec,
        follows=[m for m in matches if m.decided_by == "rule"],
    )


async def save_rule(session: AsyncSession, rule_id: int | None, conditions: dict,
                    actions: dict, note: str | None = None,
                    enabled: bool | None = None) -> Rule:
    """Create (rule_id None) or change a rule, then relabel and commit."""
    async with state_of(session).relabel_lock:
        try:
            if rule_id is None:
                rule = make_rule(conditions, actions, "editor", note=note)
                if enabled is not None:
                    rule.enabled = enabled
                session.add(rule)
            else:
                rule = await session.get(Rule, rule_id)
                if rule is None:
                    raise RuleError("Rule not found")
                validate(conditions, actions)
                rule.conditions = conditions
                rule.actions = actions
                rule.specificity = specificity(conditions)
                if note is not None:
                    rule.note = note or None
                if enabled is not None:
                    rule.enabled = enabled
            await session.flush()
            await rescan(session, legacy_manual=False)
        except Exception:
            await session.rollback()
            raise
        await session.commit()
    return rule


async def set_enabled(session: AsyncSession, rule_id: int, enabled: bool) -> Rule:
    async with state_of(session).relabel_lock:
        rule = await session.get(Rule, rule_id)
        if rule is None:
            raise RuleError("Rule not found")
        rule.enabled = enabled
        await session.flush()
        await rescan(session, legacy_manual=False)
        await session.commit()
    return rule


async def delete_rule(session: AsyncSession, rule_id: int) -> None:
    async with state_of(session).relabel_lock:
        rule = await session.get(Rule, rule_id)
        if rule is None:
            raise RuleError("Rule not found")
        await session.execute(update(Transaction).where(Transaction.label_rule_id == rule_id)
                              .values(label_rule_id=None))
        await session.delete(rule)
        await session.flush()
        await rescan(session, legacy_manual=False)
        await session.commit()


async def rule_usage(session: AsyncSession) -> dict[int, tuple[int, date | None]]:
    """{rule id: (payments it decides, latest of them)}, counting only payments
    that count (a statement row live sync also has is the same payment)."""
    out: dict[int, tuple[int, date | None]] = {}
    for t in await countable_transactions(session, *_ALL):
        if t.label_rule_id is None:
            continue
        n, latest = out.get(t.label_rule_id, (0, None))
        out[t.label_rule_id] = (n + 1, t.date if latest is None or t.date > latest else latest)
    return out


async def tap_accounts(session: AsyncSession) -> list[str]:
    """Card names Apple Pay taps came from, for "account is …" (tap:<card>)."""
    rows = await session.execute(select(TapEvent.card_name).distinct())
    return sorted(f"tap:{name}" for (name,) in rows.all() if name)
