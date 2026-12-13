"""Stage 2: find the merchant or payee for a cleaned payment (design §3.3).

1. Your merchants: the longest of your aliases that is a whole-word prefix.
2. The UK merchant list (businesses only), on the cleaned name, then on the
   provider's own merchant name. A list alias that matches more of the name
   than yours wins if it's a different business: your "O2" doesn't swallow
   the list's "O2 ARENA", but your "TESCO" keeps "TESCO STORES".
3. Otherwise a new merchant or payee, keyed by the cleaned name.

A merchant merged into another is a redirect: whatever finds it gets the
merchant it was merged into.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.labelling.clean import Cleaned
from app.labelling.merchant_list import MerchantList
from app.labelling.prefix_index import PrefixIndex
from app.models.merchant import Merchant, MerchantAlias

MERCHANT, PAYEE = "merchant", "payee"


def namespace_of(cleaned: Cleaned) -> str:
    return PAYEE if cleaned.is_payee else MERCHANT


def display_name(name: str) -> str:
    """'BREAD CO' -> 'Bread Co', keeping short all-caps brands like 'M&S'."""
    words = []
    for w in name.split():
        if len(w) <= 3 and not w.isalpha():
            words.append(w)
        else:
            words.append(w[:1].upper() + w[1:].lower())
    return " ".join(words)


def merchant_key(namespace: str, name: str) -> str:
    return f"{'p' if namespace == PAYEE else 'm'}:{name}"


class MerchantResolver:
    """Resolves payments to merchants, creating new ones as it goes.

    Holds everything in memory so a rescan of thousands of payments is quick;
    new merchants are added to the session and get ids at the next flush.
    """

    def __init__(self, merchants: list[Merchant], merchant_list: MerchantList) -> None:
        self.list = merchant_list
        self.by_key: dict[str, Merchant] = {m.key: m for m in merchants}
        self.by_id: dict[int, Merchant] = {m.id: m for m in merchants if m.id is not None}
        self._aliases: dict[str, PrefixIndex[Merchant]] = {
            MERCHANT: PrefixIndex(),
            PAYEE: PrefixIndex(),
        }
        for m in merchants:
            for a in m.aliases:
                self._aliases[a.namespace].add(a.alias, m)
        self.created: list[Merchant] = []

    @classmethod
    async def load(cls, session: AsyncSession, merchant_list: MerchantList) -> MerchantResolver:
        merchants = list((await session.execute(select(Merchant))).scalars())
        return cls(merchants, merchant_list)

    def add_alias(self, merchant: Merchant, alias: str, namespace: str, source: str) -> bool:
        """Point `alias` at `merchant`. False if the alias already exists."""
        if alias in self._aliases[namespace]:
            return False
        merchant.aliases.append(MerchantAlias(namespace=namespace, alias=alias, source=source))
        self._aliases[namespace].add(alias, merchant)
        return True

    def find_alias(self, name: str, namespace: str) -> Merchant | None:
        hit = self._aliases[namespace].find(name)
        return hit[1] if hit else None

    def _list_is_other_business(self, mine: tuple[str, Merchant], listed: tuple[str, object]) -> bool:
        """Does a longer list alias name a different business from your alias?"""
        if len(listed[0]) <= len(mine[0]):
            return False
        own_brand = mine[1].list_id
        if own_brand is None:
            entry = self.list.find(mine[0])
            own_brand = entry.list_id if entry else None
        def brand(list_id: str | None) -> str | None:
            return list_id.split("/")[0] if list_id else None
        return brand(own_brand) != brand(listed[1].list_id)

    @staticmethod
    def _adopt(m: Merchant, entry) -> None:
        """A merchant the pipeline made before the list knew it picks up a
        newer list entry, so its list category becomes the suggestion. Its
        name stays (several branches can share an entry; the merge
        suggestions offer to join them). Merchants you made are left alone."""
        if (m.created_from != "pipeline" or m.is_payee or m.list_id is not None
                or m.merged_into_id is not None):
            return
        m.list_id = entry.list_id
        if m.default_category_id is None and m.checked_at is None:
            m.always_review = entry.always_review

    def _list_merchant(self, entry) -> Merchant:
        key = f"m:list:{entry.list_id}"
        existing = self.by_key.get(key)
        if existing is not None:
            return existing
        return self.new_merchant(
            key,
            entry.name,
            is_payee=False,
            source="list",
            list_id=entry.list_id,
            always_review=entry.always_review,
        )

    def new_merchant(self, key: str, name: str, *, is_payee: bool, source: str,
                     list_id: str | None = None, always_review: bool = False) -> Merchant:
        m = Merchant(
            key=key,
            display_name=name,
            is_payee=is_payee,
            list_id=list_id,
            always_review=always_review,
            created_from=source,
        )
        m.aliases = []
        self.by_key[key] = m
        self.created.append(m)
        return m

    def follow(self, m: Merchant) -> Merchant:
        """The merchant `m` was merged into, if it was (following chains)."""
        seen = set()
        while m.merged_into_id is not None and m.id not in seen:
            seen.add(m.id)
            target = self.by_id.get(m.merged_into_id)
            if target is None:
                break
            m = target
        return m

    def resolve(self, cleaned: Cleaned) -> Merchant:
        return self.follow(self._resolve(cleaned))

    def _resolve(self, cleaned: Cleaned) -> Merchant:
        ns = namespace_of(cleaned)
        name = cleaned.counterparty
        mine = self._aliases[ns].find(name)
        listed = self.list.find_hit(name, cleaned.hint_name) if ns == MERCHANT else None
        if mine is not None and (listed is None or not self._list_is_other_business(mine, listed)):
            if listed is not None:
                self._adopt(mine[1], listed[1])
            return mine[1]
        if listed is not None:
            return self._list_merchant(listed[1])
        key = merchant_key(ns, name)
        existing = self.by_key.get(key)
        if existing is not None:
            return existing
        m = self.new_merchant(key, display_name(name), is_payee=ns == PAYEE, source="pipeline")
        self.add_alias(m, name, ns, "pipeline")
        return m

    def index_ids(self) -> None:
        """Call after a flush so new merchants can be found by id."""
        self.by_id = {m.id: m for m in self.by_key.values() if m.id is not None}
