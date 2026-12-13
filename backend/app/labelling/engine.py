"""Stages 4 and 5: categorise, then choose the pot (design §3.5, §3.6).

Stage 4 takes the first of these that applies:
  1 manual    you set this payment's category, or kept   confirmed
              it when you changed the merchant's usual one
  2 transfer  matched pair, card repayment, round-up    confirmed
  3 rule      a rule with conditions matched             confirmed
  4 merchant  your default for this merchant or payee    confirmed
  5 list      the UK merchant list's category            suggested
  6 similar   a confirmed merchant with the same first word, your own name
              on a transfer, or what the line itself says (interest, fee)
                                                         suggested
  7 none                                                 unknown
"""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal

from app.labelling.categories import CategoryIndex
from app.labelling.merchant_list import MerchantList
from app.labelling.rules import RuleContext, RuleSet
from app.labelling.transfers import INTERNAL_TYPES, is_own_name
from app.models.merchant import Merchant
from app.models.rule import Rule

CONFIRMED, SUGGESTED, UNKNOWN = "confirmed", "suggested", "unknown"

# Types the line itself gives a category hint for.
_TYPE_HINTS = {"interest": "other_income", "cashback": "cashback", "fee": "fees", "cash": "cash"}
# First words too common to say two merchants are the same kind of place.
_GENERIC_FIRST_WORDS = frozenset(
    {"THE", "LONDON", "CAFE", "BAR", "RESTAURANT", "SHOP", "STORE", "UK", "MR", "MRS", "MS",
     "DR", "ST", "ROYAL", "NEW", "OLD", "GREAT", "LITTLE", "BIG", "HOUSE", "CLUB", "BRITISH",
     "WWW", "LTD", "LIMITED", "GB", "SP", "BAKERY", "COFFEE", "PIZZA", "KITCHEN", "FOOD",
     "MARKET", "STUDIO", "HOTEL", "PUB", "INTERNATIONAL", "GLOBAL", "SERVICES", "CENTRE"}
)


@dataclass
class Facts:
    """Everything stage 4 needs about one payment."""

    id: int
    is_credit: bool
    amount: Decimal
    txn_type: str
    counterparty: str
    account: str
    text: str
    merchant: Merchant
    paired: bool = False
    partner_type: str | None = None  # the other half's txn_type, when paired
    manual_category_id: int | None = None
    manual_source: str = "manual"  # manual | kept


@dataclass
class Label:
    state: str
    source: str | None
    category_id: int | None = None  # set when confirmed
    suggested_category_id: int | None = None  # set when suggested
    rule: Rule | None = None  # the rule that set the category or the pot
    why: list[str] = field(default_factory=list)

    @property
    def shown_category_id(self) -> int | None:
        return self.category_id if self.state == CONFIRMED else self.suggested_category_id


def _main_split_category(actions: dict) -> int | None:
    """A split by category is labelled with its biggest part (85% rent -> Rent)."""
    parts = [p for p in actions.get("split") or [] if p.get("category_id")]
    if not parts:
        return None
    return max(parts, key=lambda p: Decimal(str(p["percent"])))["category_id"]


def build_similar_index(merchants: list[Merchant]) -> dict[str, set[int]]:
    """First word of each confirmed business -> its default categories."""
    out: dict[str, set[int]] = {}
    for m in merchants:
        if (m.is_payee or m.always_review or m.default_category_id is None
                or m.merged_into_id is not None):
            continue
        words = m.display_name.upper().split()
        if words and len(words[0]) >= 4 and words[0] not in _GENERIC_FIRST_WORDS:
            out.setdefault(words[0], set()).add(m.default_category_id)
    return out


class Labeller:
    def __init__(
        self,
        cats: CategoryIndex,
        rules: RuleSet,
        merchant_list: MerchantList,
        owner_names: list[str],
        similar: dict[str, set[int]],
    ) -> None:
        self.cats = cats
        self.rules = rules
        self.list = merchant_list
        self.owner_names = owner_names
        self.similar = similar

    def _applies(self, category_id: int | None, f: Facts) -> bool:
        """Income categories only apply to money in. Spending categories apply
        both ways: money in can be a refund, or someone paying you back for
        their share (which goes back to that category's pot)."""
        kind = self.cats.kind(category_id)
        if kind is None or self.cats.by_id[category_id].hidden:
            return False  # a hidden category is kept on old payments, never given to new ones
        if kind in {"salary", "income"}:
            return f.is_credit
        return True

    def _key(self, key: str) -> int | None:
        cat = self.cats.by_key.get(key)
        return cat.id if cat else None

    def merchant_default(self, m: Merchant, is_credit: bool) -> int | None:
        if m.always_review:
            return None
        if is_credit:
            if m.default_in_category_id is not None:
                return m.default_in_category_id
            return None if m.is_payee else m.default_category_id
        return m.default_category_id

    def label(self, f: Facts) -> Label:
        m = f.merchant
        # 1 manual
        if f.manual_category_id is not None:
            why = ("You set this payment's category" if f.manual_source == "manual"
                   else "Kept when you changed this merchant's usual category")
            return Label(CONFIRMED, f.manual_source, category_id=f.manual_category_id,
                         why=[why])
        # 2 transfer
        internal_key = INTERNAL_TYPES.get(f.txn_type)
        if internal_key is None and f.paired:
            # Paying a card from the current account: the card's side says so.
            internal_key = "card_repayment" if f.partner_type == "card_repayment" else "transfers"
        if internal_key is not None:
            reason = "Matched with the same amount in your other account" if f.paired else {
                "card_repayment": "A card repayment",
                "round_up": "A round-up into savings",
                "savings_move": "A move to or from your savings",
            }[f.txn_type]
            return Label(CONFIRMED, "transfer", category_id=self._key(internal_key), why=[reason])
        # 3 rule
        rule = self.rules.first_match(
            RuleContext(m.id, f.text, f.amount, f.is_credit, f.account)
        )
        if rule is not None:
            cid = rule.actions.get("category_id") or _main_split_category(rule.actions)
            if cid is not None and cid in self.cats.by_id:
                return Label(CONFIRMED, "rule", category_id=cid, rule=rule,
                             why=[f"Rule {rule.id}"])
            # Sets only a pot or split: you've said where the money goes, so the
            # payment is sorted. It keeps a category only if a stage below
            # confirms one; a mere suggestion isn't promoted.
            below = self._category_after_rules(f)
            category = below.category_id if below.state == CONFIRMED else None
            return Label(CONFIRMED, "rule", category_id=category, rule=rule,
                         why=[f"Rule {rule.id} sets the pot"] + below.why)
        return self._category_after_rules(f)

    def _category_after_rules(self, f: Facts) -> Label:
        m = f.merchant
        # 4 merchant default
        cid = self.merchant_default(m, f.is_credit)
        if cid is not None and self._applies(cid, f):
            who = "payee" if m.is_payee else "merchant"
            return Label(CONFIRMED, "merchant", category_id=cid,
                         why=[f"Your usual category for this {who}"])
        # 5 merchant list
        if m.list_id:
            entry = self.list.entries.get(m.list_id)
            cid = self._key(entry.category_key) if entry else None
            if cid is not None and self._applies(cid, f):
                why = "UK merchant list" + (" (always reviewed)" if m.always_review else "")
                return Label(SUGGESTED, "list", suggested_category_id=cid, why=[why])
        # 6 similar / hints
        if m.is_payee and is_own_name(f.counterparty, self.owner_names):
            return Label(SUGGESTED, "similar", suggested_category_id=self._key("transfers"),
                         why=["The payee has your name"])
        hint = _TYPE_HINTS.get(f.txn_type)
        if hint is not None:
            cid = self._key(hint)
            if cid is not None and self._applies(cid, f):
                return Label(SUGGESTED, "similar", suggested_category_id=cid,
                             why=[f"The line looks like {f.txn_type}"])
        if not m.is_payee:
            words = m.display_name.upper().split()
            same = self.similar.get(words[0]) if words else None
            if same and len(same) == 1:
                cid = next(iter(same))
                if self._applies(cid, f):
                    return Label(SUGGESTED, "similar", suggested_category_id=cid,
                                 why=[f"Like your other {words[0].title()} merchants"])
        else:
            # A person you haven't labelled yet: the obvious guess, never confirmed.
            key = "from_people" if f.is_credit else "to_people"
            return Label(SUGGESTED, "similar", suggested_category_id=self._key(key),
                         why=["A payment " + ("from" if f.is_credit else "to") + " a person"])
        # 7 unknown
        return Label(UNKNOWN, None, why=["Nothing recognised it yet"])


# --- stage 5: pots -------------------------------------------------------------


@dataclass
class PotChoice:
    kind: str  # internal | salary | income | spend
    parts: list[tuple[int | None, Decimal]]
    unconfirmed: bool = False
    reason: str = ""
    # For each part: the confirmed category whose missing pot decided where it
    # went (no pot for money in, the default pot for spending), else None.
    no_pot_categories: list[int | None] = field(default_factory=list)


def choose_pot(
    *,
    amount: Decimal,
    is_credit: bool,
    label: Label,
    cats: CategoryIndex,
    pot_by_category: dict[int, int],
    default_pot_id: int | None,
    splits: list[tuple[int, Decimal]] | None = None,
    manual_pot_id: int | None = None,
) -> PotChoice:
    """Where the money goes: split, then pot override, then the category's pot.

    Spending that isn't confirmed counts in the default pot (as unconfirmed);
    money in that isn't confirmed waits in To review (pot None).
    """
    confirmed = label.state == CONFIRMED
    kind_of_cat = cats.kind(label.category_id) if confirmed else None
    if kind_of_cat == "internal":
        return PotChoice("internal", [], reason="between your accounts")
    if kind_of_cat == "salary" and is_credit:
        return PotChoice("salary", [], reason="salary")
    kind = "income" if is_credit else "spend"

    if splits:
        return PotChoice(kind, list(splits), reason="split")
    if manual_pot_id is not None:
        return PotChoice(kind, [(manual_pot_id, amount)], reason="pot set by you")
    actions = label.rule.actions if label.rule is not None else {}
    if actions.get("split"):
        none = default_pot_id if kind == "spend" else None
        parts, no_pot = [], []
        for (pot, share), cat in zip(
            _split_by_percent(amount, actions["split"]),
            (p.get("category_id") for p in actions["split"]),
        ):
            missing = pot is None and bool(cat) and cat not in pot_by_category
            parts.append((pot if pot is not None or not cat else pot_by_category.get(cat, none),
                          share))
            no_pot.append(cat if missing else None)
        return PotChoice(kind, parts, reason=f"rule {label.rule.id} split",
                         no_pot_categories=no_pot)
    if actions.get("pot_id"):
        return PotChoice(kind, [(actions["pot_id"], amount)], reason=f"rule {label.rule.id}")
    if confirmed:
        pot = pot_by_category.get(label.category_id)
        no_pot = [label.category_id if pot is None else None]
        if kind == "spend":
            return PotChoice(kind, [(pot if pot is not None else default_pot_id, amount)],
                             reason="category's pot" if pot is not None else "default pot",
                             no_pot_categories=no_pot)
        return PotChoice(kind, [(pot, amount)],
                         reason="category's pot" if pot is not None else "category has no pot",
                         no_pot_categories=no_pot)
    if kind == "spend":
        return PotChoice(kind, [(default_pot_id, amount)], unconfirmed=True,
                         reason="unconfirmed, default pot")
    return PotChoice(kind, [(None, amount)], unconfirmed=True, reason="to review")


def _split_by_percent(amount: Decimal, split: list[dict]) -> list[tuple[int | None, Decimal]]:
    """Percent parts of `amount`, the last part taking the rounding remainder."""
    parts: list[tuple[int | None, Decimal]] = []
    left = amount
    for i, part in enumerate(split):
        if i == len(split) - 1:
            share = left
        else:
            share = (amount * Decimal(str(part["percent"])) / 100).quantize(
                Decimal("0.01"), rounding=ROUND_HALF_UP
            )
            left -= share
        parts.append((part.get("pot_id"), share))
    return parts
