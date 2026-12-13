"""Longest whole-word prefix lookup, shared by your aliases and the merchant list.

`TESCO PFS 1234` finds `TESCO PFS` before `TESCO`; `GROUNDED COFFEE` never
finds `ROUND`, because an alias must end at a word boundary of the name and
start at its first character.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Generic, TypeVar

T = TypeVar("T")


def _cut_points(name: str) -> Iterator[int]:
    """End positions where a whole-word prefix of `name` could stop, longest first."""
    yield len(name)
    for i in range(len(name) - 1, 0, -1):
        if not name[i].isalnum() and name[i - 1].isalnum():
            yield i


class PrefixIndex(Generic[T]):
    def __init__(self) -> None:
        self._items: dict[str, T] = {}

    def add(self, alias: str, value: T) -> None:
        alias = alias.strip()
        if alias:
            self._items[alias] = value

    def __contains__(self, alias: str) -> bool:
        return alias in self._items

    def __len__(self) -> int:
        return len(self._items)

    def find(self, name: str | None) -> tuple[str, T] | None:
        """(matched alias, value) for the longest alias that prefixes `name`."""
        if not name:
            return None
        for cut in _cut_points(name):
            prefix = name[:cut].rstrip()
            if prefix in self._items:
                return prefix, self._items[prefix]
        return None
