"""Build backend/app/data/merchants/gb.json from the hand-kept sources in
scripts/merchant_list/*.txt (design §7). No network calls.

    python scripts/build_merchant_list.py          # build and write gb.json
    python scripts/build_merchant_list.py --check  # validate only

Source format, one merchant per line (blank lines and # comments ignored):

    id | Name | category | ALIAS; ALIAS; ... [| review]
      + category | ALIAS; ALIAS [| Variant name]

- `id` is stable: payments store it, so never rename or reuse one. Variants
  are numbered in order (tesco/1, tesco/2), so only ever add new variants at
  the end of an entry.
- Aliases match the start of a payment's cleaned name on whole words, and
  the longest wins ("TESCO PFS" beats "TESCO"). A single everyday word
  ("NEXT", "THREE") would catch unrelated businesses, so the check refuses
  the words in GENERIC: give two words instead ("NEXT RETAIL").
- `review` marks generic retailers and payment platforms: every payment is
  asked about (design §3.5).
- Businesses only, never people.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCES = ROOT / "scripts" / "merchant_list"
OUT = ROOT / "backend" / "app" / "data" / "merchants" / "gb.json"
VERSION = "0.2.0"

sys.path.insert(0, str(ROOT / "backend"))
from app.labelling.categories import SHIPPED_BY_KEY

# Single words too common to stand alone as an alias.
GENERIC = {
    "THE", "NEXT", "GAME", "VERY", "OFFICE", "PAUL", "BETTER", "NOTES", "GRIND", "ORIGIN",
    "WORKSHOP", "DREAMS", "WORKS", "RANGE", "PREMIER", "ONE", "STUDIO", "FLIGHT", "BOUNCE",
    "GRAVITY", "POD", "LIME", "MIND", "CRISIS", "SHELTER", "GO", "DICE", "NOW", "CALM", "RING",
    "BULK", "EVERYONE", "STRIP", "WISE", "CO", "STORE", "SHOP", "CAFE", "BAR", "PUB", "TAXI",
    "PARKING", "FUEL", "GARAGE", "MARKET", "KITCHEN", "PIZZA", "COFFEE", "BAKERY", "GYM",
}
ID_RE = re.compile(r"^[a-z0-9_]+$")


class SourceError(ValueError):
    pass


def _aliases(text: str, where: str) -> list[str]:
    out = []
    for raw in text.split(";"):
        alias = " ".join(raw.strip().upper().split())
        if not alias:
            continue
        if len(alias) < 2:
            raise SourceError(f"{where}: alias {alias!r} is too short")
        if alias in GENERIC:
            raise SourceError(f"{where}: {alias!r} is too common a word to stand alone")
        out.append(alias)
    if not out:
        raise SourceError(f"{where}: no aliases")
    return out


def _category(key: str, where: str) -> str:
    key = key.strip()
    if key not in SHIPPED_BY_KEY:
        raise SourceError(f"{where}: unknown category {key!r}")
    return key


def parse(path: Path) -> list[dict]:
    entries: list[dict] = []
    for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        where = f"{path.name}:{n}"
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        parts = [p.strip() for p in line.strip().split("|")]
        if line.lstrip().startswith("+"):
            if not entries:
                raise SourceError(f"{where}: a variant before any merchant")
            parts[0] = parts[0].lstrip("+").strip()
            if len(parts) not in (2, 3):
                raise SourceError(f"{where}: a variant is '+ category | ALIASES [| Name]'")
            variant = {"aliases": _aliases(parts[1], where), "category": _category(parts[0], where)}
            if len(parts) == 3 and parts[2]:
                variant["name"] = parts[2]
            entries[-1].setdefault("variants", []).append(variant)
            continue
        if len(parts) not in (4, 5):
            raise SourceError(f"{where}: expected 'id | Name | category | ALIASES [| review]'")
        mid, name, category, aliases = parts[:4]
        flags = parts[4] if len(parts) == 5 else ""
        if not ID_RE.match(mid):
            raise SourceError(f"{where}: id {mid!r} must be lowercase letters, digits and _")
        if flags not in ("", "review"):
            raise SourceError(f"{where}: unknown flag {flags!r}")
        entries.append({
            "id": mid,
            "name": name,
            "category": _category(category, where),
            "aliases": _aliases(aliases, where),
            "always_review": flags == "review",
        })
    return entries


def build() -> dict:
    files = sorted(SOURCES.glob("*.txt"))
    if not files:
        raise SourceError(f"No sources in {SOURCES}")
    merchants: list[dict] = []
    for f in files:
        merchants += parse(f)
    ids: dict[str, int] = {}
    owner: dict[str, str] = {}
    problems = []
    for m in merchants:
        if m["id"] in ids:
            problems.append(f"duplicate id {m['id']!r}")
        ids[m["id"]] = 1
        groups = [m["aliases"]] + [v["aliases"] for v in m.get("variants", [])]
        for aliases in groups:
            for a in aliases:
                if a in owner and owner[a] != m["id"]:
                    problems.append(f"alias {a!r} is in both {owner[a]!r} and {m['id']!r}")
                elif a in owner:
                    problems.append(f"alias {a!r} appears twice in {m['id']!r}")
                owner[a] = m["id"]
    if problems:
        raise SourceError("\n".join(problems))
    return {
        "version": VERSION,
        "country": "GB",
        "note": ("Built by scripts/build_merchant_list.py from scripts/merchant_list/*.txt "
                 "(hand-kept, no outside data). Business names only, never people."),
        "merchants": merchants,
    }


def main(argv: list[str]) -> None:
    try:
        data = build()
    except SourceError as exc:
        sys.exit(f"Merchant list has problems:\n{exc}")
    n = len(data["merchants"])
    aliases = sum(len(m["aliases"]) + sum(len(v["aliases"]) for v in m.get("variants", []))
                  for m in data["merchants"])
    if "--check" in argv:
        print(f"OK: {n} merchants, {aliases} aliases")
        return
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"Wrote {OUT.relative_to(ROOT)}: {n} merchants, {aliases} aliases (v{VERSION})")


if __name__ == "__main__":
    main(sys.argv[1:])
