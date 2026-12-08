#!/usr/bin/env python3
"""Pre-commit check: stop personal financial data reaching this public repo.

Blocks the commit (it never rewrites anything) when the staged changes:
  - add a data file (databases, statements, exports, seed or env files), or
  - add a line that looks like a card number, sort code, IBAN, National
    Insurance number or email address, or
  - add a line matching one of your own terms in .personal-terms
    (git-ignored: names, payroll and account references, one regex a line).

Fix the line (use a made-up value in tests and docs) and commit again.
Install once per clone:  git config core.hooksPath .githooks
Bypass for a false alarm: git commit --no-verify
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(
    subprocess.run(
        ["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=True
    ).stdout.strip()
)
TERMS_FILE = ROOT / ".personal-terms"

# Files that hold data rather than code
BLOCKED_SUFFIXES = {".db", ".sqlite", ".sqlite3", ".csv", ".ofx", ".qif", ".qfx", ".xls", ".xlsx", ".pdf"}
BLOCKED_PATHS = [
    re.compile(p)
    for p in (
        r"(^|/)Statements/",
        r"^data/",
        r"^backend/data/",
        r"(^|/)seed\.json$",
        r"(^|/)categorisation_rules\.json$",
        r"(^|/)\.env($|\.(?!example$))",
        r"(^|/)\.personal-terms$",
    )
]
# Generated files full of hashes and version numbers
SKIP_CONTENT = re.compile(r"(^|/)(uv\.lock|package-lock\.json|poetry\.lock|yarn\.lock)$")

PATTERNS = {
    "card number": re.compile(r"(?<![\d.])(?:\d[ -]?){12,18}\d(?![\d.])"),
    "sort code": re.compile(r"(?<![\d-])\d{2}-\d{2}-\d{2}(?![\d-])"),
    "IBAN": re.compile(r"\bGB\d{2}[A-Z]{4}\d{14}\b"),
    "National Insurance number": re.compile(r"\b[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]\b"),
    "email address": re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+"),
}
ALLOWED_EMAILS = re.compile(r"noreply@|@example\.|@test\b|@localhost", re.I)


def luhn_ok(digits: str) -> bool:
    total = 0
    for i, ch in enumerate(reversed(digits)):
        d = int(ch)
        if i % 2:
            d = d * 2 - 9 if d > 4 else d * 2
        total += d
    return total % 10 == 0


def load_terms() -> list[re.Pattern[str]]:
    if not TERMS_FILE.exists():
        return []
    terms = []
    for line in TERMS_FILE.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            terms.append(re.compile(line, re.I))
    return terms


def git(*args: str) -> str:
    return subprocess.run(
        ["git", *args], capture_output=True, text=True, encoding="utf-8",
        errors="replace", check=True, cwd=ROOT,
    ).stdout


def added_lines() -> list[tuple[str, int, str]]:
    """(file, line number, text) for every line the commit adds."""
    out = []
    path, line_no = None, 0
    for line in git("diff", "--cached", "-U0", "--no-color", "--no-ext-diff").splitlines():
        if line.startswith("+++ "):
            path = line[6:] if line.startswith("+++ b/") else None
        elif line.startswith("@@"):
            m = re.search(r"\+(\d+)", line)
            line_no = int(m.group(1)) if m else 0
        elif line.startswith("+") and path:
            out.append((path, line_no, line[1:]))
            line_no += 1
    return out


def problems_in_line(text: str, terms: list[re.Pattern[str]]) -> list[str]:
    found = []
    for label, pattern in PATTERNS.items():
        for m in pattern.finditer(text):
            value = m.group(0)
            if label == "card number" and not luhn_ok(re.sub(r"\D", "", value)):
                continue
            if label == "email address" and ALLOWED_EMAILS.search(value):
                continue
            found.append(f"looks like {'an' if label[0] in 'aeiouAEIOU' else 'a'} {label}")
            break
    for term in terms:
        if term.search(text):
            found.append(f"matches personal term /{term.pattern}/")
    return found


def main() -> int:
    staged = [p for p in git("diff", "--cached", "--name-only", "--diff-filter=ACMR").splitlines() if p]
    errors = []
    for path in staged:
        if Path(path).suffix.lower() in BLOCKED_SUFFIXES or any(p.search(path) for p in BLOCKED_PATHS):
            errors.append(f"{path}: data file, keep it out of git (add it to .gitignore)")

    terms = load_terms()
    for path, line_no, text in added_lines():
        if SKIP_CONTENT.search(path) or Path(path).suffix.lower() in BLOCKED_SUFFIXES:
            continue
        for problem in problems_in_line(text, terms):
            errors.append(f"{path}:{line_no}: {problem}")

    if not errors:
        return 0
    print("Personal data check: commit blocked.\n", file=sys.stderr)
    for e in errors:
        print(f"  {e}", file=sys.stderr)
    print(
        "\nUse made-up values in tests and docs, or git-ignore the file."
        "\nFalse alarm? git commit --no-verify",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    sys.exit(main())
