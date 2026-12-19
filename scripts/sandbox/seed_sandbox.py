"""Build sandbox accounts of made-up data for trying the web app safely.

Two accounts: Alex, who owns the server and has used Pots for a year, and Sam,
who has just started and is sharing with Robin. `add-person` only adds an owner
to the first account, for trying the app on a copy of a database.

Every name, amount and person here is invented. The data goes through the real
sync path (a fake bank provider), so labelling, pots, To review and Apple Pay
taps behave as they do for real.

Run from backend/ with the sandbox environment (scripts/sandbox/run.sh does it):

    DATABASE_URL=sqlite+aiosqlite:///C:/path/outside/the/repo/sandbox.db \
        python ../scripts/sandbox/seed_sandbox.py

Refuses to touch a database inside the repository's data/ folder.
"""

from __future__ import annotations

import asyncio
import os
import random
import sys
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]


def _guard() -> Path:
    url = os.environ.get("DATABASE_URL", "")
    if not url:
        sys.exit("Set DATABASE_URL to a sandbox file first.")
    path = Path(url.split("///")[-1]).resolve()
    if (REPO / "data").resolve() in path.parents or path.parent == (REPO / "data").resolve():
        sys.exit(f"Refusing: {path} is inside data/. Use a sandbox file.")
    if os.environ.get("SYNC_ENABLED", "").lower() != "false":
        sys.exit("Set SYNC_ENABLED=false for the sandbox.")
    return path


DB_PATH = _guard()
os.environ["LUNCHFLOW_API_KEY"] = ""
sys.path.insert(0, str(REPO / "backend"))

from app.main import app  # noqa: E402
from app.accounts.databases import Databases, get_databases  # noqa: E402
from app.accounts.models import Account, Person  # noqa: E402
from app.accounts.sessions import cookie_name, start_sign_in  # noqa: E402
from app.accounts.setup import create_database, open_all  # noqa: E402
from app.config import settings  # noqa: E402
from app.services.lunchflow import ProviderAccount, ProviderTransaction  # noqa: E402
from app.services.seed import apply_seed  # noqa: E402
from app.services.sync import sync_all  # noqa: E402
from app.services.taps import record_tap  # noqa: E402

TODAY = date.today()

SEED = {
    "pots": [
        {"name": "Rent & bills", "budget": 1450,
         "categories": ["Rent & mortgage", "Bills & utilities", "Phone & internet", "Subscriptions"]},
        {"name": "Groceries", "budget": 380, "categories": ["Groceries", "Household"]},
        {"name": "Eating out", "budget": 260,
         "categories": ["Eating out", "Pubs & bars", "Takeaway", "Coffee & snacks"]},
        {"name": "Transport", "budget": 160, "categories": ["Transport"]},
        {"name": "Everything else", "budget": 300, "categories": [], "default": True},
    ],
    "owner_names": ["Alex Taylor"],
    "merchants": [
        *({"list_id": k} for k in (
            "tesco", "sainsburys", "lidl", "waitrose", "pret", "costa", "greggs", "gails",
            "deliveroo", "just_eat", "nandos", "wagamama", "dishoom", "wetherspoon", "tfl",
            "trainline", "uber", "netflix", "spotify", "amazon", "uniqlo", "argos", "boots",
            "superdrug", "vodafone", "octopus_energy", "thames_water", "council_tax")),
        {"name": "Northgate Lettings", "payee": True, "aliases": ["NORTHGATE LETTINGS"],
         "category": "housing"},
        {"name": "Acmepay", "payee": True, "aliases": ["EMPLOYER ACMEPAY"], "in_category": "salary"},
        {"name": "A Flatmate", "payee": True, "aliases": ["A FLATMATE"], "in_category": "from_people"},
    ],
    "rules": [
        {"id": "flatmate-bills", "payee": "A FLATMATE", "direction": "in",
         "amount": {"op": "eq", "value": "60.00"}, "pot": "Rent & bills"},
    ],
    "wallet_cards": [{"account_contains": "current", "card_names": "debit"}],
}

# (description, low, high, times a month)
EVERYDAY = [
    ("TESCO STORES 2041", 8, 46, 5), ("SAINSBURYS S/MKTS", 12, 58, 2), ("LIDL GB LONDON", 9, 31, 2),
    ("WAITROSE 412", 14, 40, 1), ("PRET A MANGER", 3.1, 7.4, 6), ("COSTA COFFEE", 2.9, 6.2, 3),
    ("GAILS BAKERY", 3.4, 9.8, 2), ("DELIVEROO", 18, 34, 2), ("NANDOS", 22, 41, 1),
    ("WAGAMAMA", 19, 38, 1), ("JD WETHERSPOON", 9, 27, 1), ("TFL TRAVEL CHARGE", 2.8, 9.6, 8),
    ("UBER TRIP", 9, 24, 1), ("AMAZON.CO.UK", 7, 64, 2), ("BOOTS", 4, 22, 1),
    ("UNIQLO", 19, 55, 0.4), ("ARGOS", 12, 48, 0.3), ("TRAINLINE.COM", 18, 76, 0.5),
]
# Unknown to the labeller, so they land in To review.
UNKNOWN = [("CORNER SHOP LTD", 3, 14), ("SQ *RIVERSIDE MARKET", 6, 22), ("PAYPAL *VINTED", 8, 30),
           ("SUMUP *THE FOLLY", 11, 36), ("HARBOUR NEWS", 2, 7)]


class FakeBank:
    name = "lunchflow"

    def __init__(self, txns: list[ProviderTransaction]) -> None:
        self.txns = txns

    async def list_accounts(self) -> list[ProviderAccount]:
        return [ProviderAccount("201", "Current account", "Chase", "GBP", "ACTIVE")]

    async def get_transactions(self, account_id, date_from, date_to):
        return [t for t in self.txns if date_from <= t.date <= date_to]

    async def get_balance(self, account_id):
        return Decimal("1834.12")


def build_transactions() -> list[ProviderTransaction]:
    rnd = random.Random(1213)
    out: list[ProviderTransaction] = []
    n = 0

    def add(day: date, amount: float, desc: str, credit: bool = False, pending: bool = False) -> None:
        nonlocal n
        if day > TODAY:
            return
        n += 1
        out.append(ProviderTransaction(
            id=f"sb{n}", date=day, amount=Decimal(f"{amount:.2f}"), is_credit=credit,
            currency="GBP", description=desc, merchant=None, pending=pending))

    start = date(TODAY.year - 1, TODAY.month, 1)
    month = start
    while month <= TODAY:
        y, m = month.year, month.month
        last = ((month.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)).day
        busy = 1.25 if m in (8, 12) else 0.92 if m == 2 else 1.0
        add(month, 1150, "To NORTHGATE LETTINGS - RENT")
        add(month.replace(day=3), 138, "COUNCIL TAX LBH")
        add(month.replace(day=6), 72 + rnd.random() * 30, "OCTOPUS ENERGY")
        add(month.replace(day=9), 31.5, "THAMES WATER")
        add(month.replace(day=11), 22, "VODAFONE LTD")
        add(month.replace(day=14), 10.99, "NETFLIX.COM")
        add(month.replace(day=17), 11.99, "SPOTIFY")
        add(month.replace(day=25), 2840, "From EMPLOYER ACMEPAY - PAY", credit=True)
        add(month.replace(day=2), 60, "From A FLATMATE - BILLS", credit=True)
        if m % 3 == 0:
            add(month.replace(day=19), 24 + rnd.random() * 20, "From A FLATMATE - DINNER", credit=True)
        for desc, lo, hi, per in EVERYDAY:
            k = int(per * busy) + (1 if rnd.random() < (per * busy) % 1 else 0)
            for _ in range(k):
                add(month.replace(day=rnd.randint(1, last)), rnd.uniform(lo, hi), desc)
        for desc, lo, hi in UNKNOWN:
            if (y, m) == (TODAY.year, TODAY.month) or rnd.random() < 0.15:
                add(month.replace(day=rnd.randint(1, last)), rnd.uniform(lo, hi), desc)
        month = (month.replace(day=28) + timedelta(days=4)).replace(day=1)

    # A couple of pending payments from the last two days
    add(TODAY - timedelta(days=1), 18.2, "TESCO STORES 2041", pending=True)
    add(TODAY, 6.45, "PRET A MANGER", pending=True)
    return out


async def add_owner(dbs: Databases, name: str) -> tuple[Account, Person]:
    """The first account's owner, without a passkey: use "Sandbox: sign in as"."""
    [account, *_] = await dbs.accounts()
    async with dbs.sign_in() as sign_in_db:
        person = Person(account_id=account.id, name=name, is_owner=True)
        first = await sign_in_db.get(Account, account.id)
        first.name = name
        sign_in_db.add(person)
        await sign_in_db.commit()
    return account, person


async def sign_in(dbs: Databases, person: Person) -> str:
    async with dbs.sign_in() as sign_in_db:
        secret = await start_sign_in(sign_in_db, person)
        await sign_in_db.commit()
    return secret


async def add_sam(dbs: Databases) -> None:
    """A second account with other pots and a fortnight of payments."""
    sam = Account(name="Sam", database_file="accounts/sandbox-sam.db")
    async with dbs.sign_in() as sign_in_db:
        sign_in_db.add(sam)
        await sign_in_db.flush()
        sign_in_db.add_all([Person(account_id=sam.id, name=n) for n in ("Sam", "Robin")])
        await sign_in_db.commit()
    await create_database(dbs, sam)
    recent = [t for t in build_transactions() if (TODAY - t.date).days < 14][::3]
    async with dbs.session(sam) as session:
        await apply_seed(session, {"pots": [{"name": "Groceries", "budget": 240},
                                            {"name": "Transport", "budget": 90}]})
        await sync_all(session, provider=FakeBank(recent), trigger="sandbox")
    print("Second account: Sam and Robin,", len(recent), "payments")


async def add_person() -> None:
    dbs = get_databases()
    await open_all(dbs)
    await add_owner(dbs, "You")
    await dbs.close()


async def main() -> None:
    for old in (DB_PATH, DB_PATH.with_name("sign-in.db"), *DB_PATH.parent.glob("accounts/*")):
        old.unlink(missing_ok=True)
    async with app.router.lifespan_context(app):
        dbs = get_databases()
        account, alex = await add_owner(dbs, "Alex")
        cookies = {cookie_name(): await sign_in(dbs, alex)}
        async with dbs.session(account) as session:
            counts = await apply_seed(session, SEED)
            print("Seeded:", counts)
        async with dbs.session(account) as session:
            results = await sync_all(session, provider=FakeBank(build_transactions()), trigger="sandbox")
            print("Synced:", [(r.inserted, r.error) for r in results])
        # As someone who has used the app for a while: most merchants confirmed, older
        # payments cleared, and a handful left waiting in To review.
        import httpx

        waiting = {"Pret A Manger", "Deliveroo", "Amazon", "Octopus Energy"}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://sb", cookies=cookies,
                                     headers={"Origin": settings.public_origin}) as api:
            review = (await api.get("/api/labelling/review")).json()
            for g in review["groups"]:
                if g["suggested_category_id"] and g["name"] not in waiting:
                    await api.post("/api/labelling/review/confirm",
                                   json={"merchant_id": g["merchant_id"], "category_id": g["suggested_category_id"]})
            cut = TODAY.replace(day=1) if TODAY.day > 5 else (TODAY.replace(day=1) - timedelta(days=1)).replace(day=1)
            r = await api.post("/api/labelling/review/dismiss", json={"before": cut.isoformat()})
            print("Cleared before", cut, r.json())
            print("Waiting:", (await api.get("/api/labelling/status")).json())
        async with dbs.session(account) as session:
            now = datetime.now().replace(second=0, microsecond=0)
            await record_tap(session, amount="£2.80", merchant="Pret A Manger", card="Debit",
                             occurred_at=now - timedelta(hours=2))
            await record_tap(session, amount="£12.40", merchant="The Folly", card="Debit",
                             occurred_at=now - timedelta(hours=1))
            await session.commit()
            print("Taps: 2")
        await add_sam(dbs)
    print("Sandbox ready:", DB_PATH)


if __name__ == "__main__":
    asyncio.run(add_person() if sys.argv[1:] == ["add-person"] else main())
