"""Barclaycard monthly PDF statements (rules v2 phase 6).

Page 2 has two columns: "Your transactions" on the left, notes on the right.
A long list carries on at the top of the right column, so each page is read
as its left column, then its right one; only lines shaped like transactions
are kept. A transaction line reads

    23 Feb Payment, Thank You £703.76
    27 Feb Corner Cafe, London e £7.70

("e" is a marker some lines carry). Lines under "Payments towards your
account" are money in; everything else (purchases, interest, charges) is
money out. Dates have no year: months after the statement's month belong to
the year before (a December payment on a January statement).
"""

from __future__ import annotations

import io
import re
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

import pdfplumber

from app.services.pdf_parser.base import BaseStatementParser, ParsedTransaction

_MONTHS = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}

# Share of the page width that holds the transactions column.
LEFT_COLUMN = 0.53

_LINE = re.compile(
    r"^(\d{1,2})\s+([A-Za-z]{3})\s+(.+?)(?:\s+e)?\s+(-)?£?\s?([\d,]+\.\d{2})(\s*CR)?$"
)
_ISSUED = re.compile(r"issued on (\d{1,2}) ([A-Za-z]+) (\d{4})", re.IGNORECASE)
_DATE_LINE = re.compile(r"^(\d{1,2}) ([A-Za-z]+) (\d{4})$")
_MONEY_IN = re.compile(r"^payments towards your account", re.IGNORECASE)
_MONEY_OUT = re.compile(
    r"^(transactions, interest and charges|how you've used your card|interest and charges"
    r"|promotional transactions|instalment plans?)",
    re.IGNORECASE,
)


def _month(name: str) -> int | None:
    return _MONTHS.get(name[:3].lower())


def statement_date(text: str) -> date | None:
    """The statement's date: the footer's "issued on", else a date on its own line."""
    m = _ISSUED.search(text)
    candidates = [m] if m else [
        d for d in (_DATE_LINE.match(line.strip()) for line in text.split("\n")) if d]
    for c in candidates:
        month = _month(c.group(2))
        if month:
            try:
                return date(int(c.group(3)), month, int(c.group(1)))
            except ValueError:
                continue
    return None


def parse_lines(lines: list[str], issued: date | None) -> list[ParsedTransaction]:
    """Transactions from the left column's lines, in order."""
    year = issued.year if issued else date.today().year
    last_month = issued.month if issued else 12
    money_in = False
    out: list[ParsedTransaction] = []
    for raw in lines:
        line = " ".join(raw.split())
        if _MONEY_IN.match(line):
            money_in = True
            continue
        if _MONEY_OUT.match(line):
            money_in = False
            continue
        m = _LINE.match(line)
        if not m:
            continue
        day, mon, description, minus, amount_text, cr = m.groups()
        month = _month(mon)
        if month is None:
            continue
        try:
            when = date(year - 1 if month > last_month else year, month, int(day))
            amount = Decimal(amount_text.replace(",", ""))
        except (ValueError, InvalidOperation):
            continue
        description = description.strip()
        out.append(ParsedTransaction(
            date=when,
            description=description,
            amount=amount,
            is_credit=money_in or bool(minus) or bool(cr),
            merchant=description.split(", ", 1)[0].upper(),
        ))
    return out


class BarclaycardParser(BaseStatementParser):
    """Parser for Barclaycard UK PDF statements."""

    @staticmethod
    def _read(pdf_bytes: bytes) -> tuple[str, list[str]]:
        """(first page's full text, every page's lines: left column, then right)."""
        lines: list[str] = []
        with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
            first = (pdf.pages[0].extract_text() or "") if pdf.pages else ""
            for page in pdf.pages:
                split = page.width * LEFT_COLUMN
                for box in ((0, 0, split, page.height), (split, 0, page.width, page.height)):
                    lines += (page.crop(box).extract_text() or "").split("\n")
        return first, lines

    def parse(self, pdf_bytes: bytes) -> list[ParsedTransaction]:
        first, lines = self._read(pdf_bytes)
        return parse_lines(lines, statement_date(first))

    def detect_period(self, pdf_bytes: bytes) -> tuple[date | None, date | None]:
        first, lines = self._read(pdf_bytes)
        end = statement_date(first)
        if end is None:
            return None, None
        # A month back from the statement date, or the earliest line if older.
        prev = end.replace(day=1) - timedelta(days=1)
        start = prev.replace(day=min(end.day, prev.day)) + timedelta(days=1)
        dates = [t.date for t in parse_lines(lines, end)]
        return min([start, *dates]), end
