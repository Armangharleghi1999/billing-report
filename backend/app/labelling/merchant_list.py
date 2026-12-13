"""The bundled UK merchant list (design §7). No network calls."""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from app.labelling.categories import SHIPPED_BY_KEY
from app.labelling.prefix_index import PrefixIndex

LIST_PATH = Path(__file__).resolve().parent.parent / "data" / "merchants" / "gb.json"


@dataclass(frozen=True)
class ListEntry:
    list_id: str  # "tesco", or "tesco/1" for its first variant
    name: str
    category_key: str
    always_review: bool


class MerchantList:
    def __init__(self, entries: list[dict], version: str = "") -> None:
        self.version = version
        self._index: PrefixIndex[ListEntry] = PrefixIndex()
        self.entries: dict[str, ListEntry] = {}
        for raw in entries:
            self._add(raw)

    def _add(self, raw: dict) -> None:
        category = raw["category"]
        if category not in SHIPPED_BY_KEY:
            raise ValueError(f"{raw['id']}: unknown category {category!r}")
        main = ListEntry(raw["id"], raw["name"], category, bool(raw.get("always_review")))
        self.entries[main.list_id] = main
        for alias in raw.get("aliases", []):
            self._index.add(alias.upper(), main)
        for n, variant in enumerate(raw.get("variants", []), start=1):
            vcat = variant["category"]
            if vcat not in SHIPPED_BY_KEY:
                raise ValueError(f"{raw['id']} variant: unknown category {vcat!r}")
            entry = ListEntry(
                f"{raw['id']}/{n}",
                variant.get("name") or f"{raw['name']} ({SHIPPED_BY_KEY[vcat].name})",
                vcat,
                bool(variant.get("always_review", main.always_review)),
            )
            self.entries[entry.list_id] = entry
            for alias in variant["aliases"]:
                self._index.add(alias.upper(), entry)

    def find(self, *names: str | None) -> ListEntry | None:
        """The entry for the first name that matches (cleaned name, then hint)."""
        hit = self.find_hit(*names)
        return hit[1] if hit else None

    def find_hit(self, *names: str | None) -> tuple[str, ListEntry] | None:
        """(matched alias, entry) for the first name that matches."""
        for name in names:
            hit = self._index.find(name)
            if hit:
                return hit
        return None

    @classmethod
    def from_file(cls, path: Path) -> MerchantList:
        data = json.loads(path.read_text(encoding="utf-8"))
        return cls(data["merchants"], version=str(data.get("version", "")))


@lru_cache(maxsize=1)
def bundled_list() -> MerchantList:
    return MerchantList.from_file(LIST_PATH)
