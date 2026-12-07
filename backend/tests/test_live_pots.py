"""Tests for live bank sync, Apple Pay taps, pots and the phone API."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import date, datetime, timedelta
from decimal import Decimal

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.models.transaction import Transaction
from app.services import categoriser
from app.services.device_auth import create_device
from app.services.lunchflow import (
    LunchFlowClient,
    LunchFlowError,
    ProviderAccount,
    ProviderTransaction,
    parse_transaction,
)
from app.services.pots import compute_month
from app.services.schema_upgrade import upgrade_schema
from app.services.seed import apply_seed
from app.services.sync import sync_all
from app.services.taps import parse_amount, record_tap

TODAY = date(2026, 12, 15)
NOW = datetime(2026, 12, 15, 12, 30)

SEED = {
    "pots": [
        {
            "name": "Rent & bills",
            "budget": 2665,
            "categories": ["Housing", "Utilities"],
        },
        {"name": "Groceries", "budget": 466, "categories": ["Groceries"]},
        {
            "name": "Eating out",
            "budget": 708,
            "categories": ["Dining Out", "Coffee & Snacks"],
        },
        {"name": "Everything else", "budget": 170, "categories": [], "default": True},
    ],
    "income_rules": [
        {"pattern": "J SMITH", "amount": 906.31, "pot": "Rent & bills"},
        {"pattern": "J SMITH.*GROCER", "pot": "Groceries"},
    ],
    "categorisation_rules": [
        {"pattern": "AMERICAN EXP", "category": "Transfers"},
        {"pattern": "JPMCB", "category": "Income"},
        {"pattern": "TESCO", "category": "Groceries"},
        {"pattern": "PRET", "category": "Coffee & Snacks"},
        {"pattern": "OCTOPUS ENERGY", "category": "Utilities"},
    ],
    "wallet_cards": [{"account_contains": "chase", "card_names": "chase"}],
}


@pytest.fixture(autouse=True)
def frozen_clock(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    from app.routers import phone
    from app.services import sync, taps

    for module in (sync, taps, phone):
        monkeypatch.setattr(module, "local_today", lambda: TODAY, raising=False)
        monkeypatch.setattr(module, "local_now", lambda: NOW, raising=False)
    monkeypatch.setattr(sync, "_last_sync_finished", None)
    yield
    categoriser._rules_cache = None


class FakeProvider:
    name = "lunchflow"

    def __init__(self) -> None:
        self.accounts = [
            ProviderAccount("101", "Current account", "Chase", "GBP", "ACTIVE")
        ]
        self.txns: list[ProviderTransaction] = []
        self.calls: list[tuple[date, date]] = []

    def add(
        self,
        id: str,
        day: date,
        amount: str,
        desc: str,
        credit: bool = False,
        pending: bool = False,
    ) -> None:
        self.txns.append(
            ProviderTransaction(
                id=id,
                date=day,
                amount=Decimal(amount),
                is_credit=credit,
                currency="GBP",
                description=desc,
                merchant=None,
                pending=pending,
            )
        )

    async def list_accounts(self) -> list[ProviderAccount]:
        return self.accounts

    async def get_transactions(self, account_id, date_from, date_to):
        self.calls.append((date_from, date_to))
        return [t for t in self.txns if date_from <= t.date <= date_to]

    async def get_balance(self, account_id):
        return Decimal("1234.56")


@pytest_asyncio.fixture
async def seeded(db_session: AsyncSession) -> AsyncSession:
    await apply_seed(db_session, SEED)
    return db_session


# --- parsing -----------------------------------------------------------------


def test_parse_transaction_negative_outflow() -> None:
    t = parse_transaction(
        {
            "id": 7,
            "amount": -12.5,
            "date": "2026-12-01T00:00:00Z",
            "description": "PRET",
            "currency": "gbp",
        }
    )
    assert (t.id, t.amount, t.is_credit, t.date, t.currency) == (
        "7",
        Decimal("12.5"),
        False,
        date(2026, 12, 1),
        "GBP",
    )
    salary = parse_transaction(
        {"id": "8", "amount": 3000, "date": "2026-12-01", "description": "JPMCB"}
    )
    assert salary.is_credit


def test_parse_transaction_flipped_convention() -> None:
    t = parse_transaction(
        {"id": "1", "amount": 12.5, "date": "2026-12-01", "merchant": "Pret"},
        outflow_negative=False,
    )
    assert not t.is_credit and t.description == "Pret"


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("£12.50", (Decimal("12.50"), "GBP")),
        ("12.5", (Decimal("12.50"), "GBP")),
        ("£1,234.56", (Decimal("1234.56"), "GBP")),
        ("€1.234,56", (Decimal("1234.56"), "EUR")),
        ("-£3.20", (Decimal("3.20"), "GBP")),
        ("USD 9.99", (Decimal("9.99"), "USD")),
        (4.2, (Decimal("4.20"), "GBP")),
    ],
)
def test_parse_amount(raw, expected) -> None:
    assert parse_amount(raw) == expected


def test_parse_amount_rejects_garbage() -> None:
    with pytest.raises(ValueError):
        parse_amount("free")


@pytest.mark.asyncio
async def test_lunchflow_client_sends_key_and_parses() -> None:
    seen: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["key"] = request.headers.get("x-api-key")
        seen["params"] = dict(request.url.params)
        if request.url.path.endswith("/transactions"):
            return httpx.Response(
                200,
                json={
                    "transactions": [
                        {
                            "id": "a",
                            "amount": -5,
                            "date": "2026-12-02",
                            "description": "TESCO",
                            "isPending": True,
                        }
                    ],
                    "total": 1,
                },
            )
        if request.url.path.endswith("/balance"):
            return httpx.Response(
                200, json={"balance": {"amount": 10.5, "currency": "GBP"}}
            )
        return httpx.Response(
            200,
            json={
                "accounts": [
                    {
                        "id": 3,
                        "name": "Current",
                        "institution_name": "Chase",
                        "currency": "GBP",
                        "status": "ACTIVE",
                    }
                ],
                "total": 1,
            },
        )

    client = LunchFlowClient(api_key="k123", transport=httpx.MockTransport(handler))
    accounts = await client.list_accounts()
    assert accounts[0].id == "3" and accounts[0].institution == "Chase"
    txns = await client.get_transactions("3", date(2026, 12, 1), date(2026, 12, 3))
    assert txns[0].pending and seen["params"]["include_pending"] == "true"
    assert seen["key"] == "k123"
    assert await client.get_balance("3") == Decimal("10.5")


@pytest.mark.asyncio
async def test_lunchflow_error_does_not_leak_key() -> None:
    client = LunchFlowClient(
        api_key="secret-key",
        transport=httpx.MockTransport(
            lambda r: httpx.Response(
                401, json={"error": "Unauthorized", "message": "bad key"}
            )
        ),
    )
    with pytest.raises(LunchFlowError) as exc:
        await client.list_accounts()
    assert "secret-key" not in str(exc.value) and "401" in str(exc.value)


# --- sync --------------------------------------------------------------------


@pytest.mark.asyncio
async def test_sync_inserts_categorises_and_allocates(seeded: AsyncSession) -> None:
    p = FakeProvider()
    p.add("t1", TODAY - timedelta(days=3), "45.20", "TESCO STORES 2041")
    p.add(
        "t2",
        TODAY - timedelta(days=2),
        "906.31",
        "From J SMITH - RENT AND BILLS",
        credit=True,
    )
    p.add(
        "t3",
        TODAY - timedelta(days=2),
        "600.00",
        "To AMERICAN EXP - PB1",
    )
    p.add(
        "t4",
        TODAY - timedelta(days=1),
        "3100.00",
        "From EMPLOYER JPMCB - PAY",
        credit=True,
    )
    p.add(
        "t5", TODAY - timedelta(days=1), "20.00", "From J SMITH - GROCERIES", credit=True
    )
    p.add("t6", TODAY, "15.00", "From SOMEONE - DINNER", credit=True)

    results = await sync_all(seeded, provider=p, trigger="test")
    assert results[0].inserted == 6 and results[0].error is None
    # first sync looks back INITIAL_HISTORY_DAYS
    assert p.calls[0][0] == TODAY - timedelta(days=90)

    summary = await compute_month(seeded, 2026, 12, TODAY)
    pots = {line.name: line for line in summary.pots}
    assert pots["Groceries"].spent == Decimal("45.20")
    assert pots["Groceries"].income == Decimal("20.00")
    assert pots["Rent & bills"].income == Decimal("906.31")
    assert pots["Rent & bills"].remaining == Decimal(2665) + Decimal("906.31")
    assert summary.salary == Decimal("3100.00")
    assert summary.unallocated_income == Decimal("15.00")
    # the Amex repayment is a transfer, not spending
    assert sum(line.spent for line in summary.pots) == Decimal("45.20")

    # A second sync of the same data changes nothing and uses the overlap window
    results = await sync_all(seeded, provider=p, trigger="test")
    assert results[0].inserted == 0 and results[0].updated == 0
    assert p.calls[-1][0] == TODAY - timedelta(days=10)


@pytest.mark.asyncio
async def test_pending_replaced_by_booked_keeps_manual_pot(
    seeded: AsyncSession,
) -> None:
    p = FakeProvider()
    p.add("pend-1", TODAY - timedelta(days=1), "8.40", "PRET A MANGER", pending=True)
    await sync_all(seeded, provider=p, trigger="test")
    row = (await seeded.execute(select(Transaction))).scalars().one()
    assert row.status == "pending"
    groceries = (
        await seeded.execute(text("select id from pots where name='Groceries'"))
    ).scalar_one()
    row.pot_id, row.pot_source = groceries, "manual"
    await seeded.commit()

    p.txns.clear()
    p.add("book-1", TODAY, "8.40", "PRET A MANGER LONDON")
    results = await sync_all(seeded, provider=p, trigger="test")
    assert results[0].removed_pending == 1
    rows = (await seeded.execute(select(Transaction))).scalars().all()
    assert len(rows) == 1 and rows[0].status == "booked"
    assert rows[0].pot_id == groceries and rows[0].pot_source == "manual"


# --- taps --------------------------------------------------------------------


@pytest.mark.asyncio
async def test_chase_tap_counts_then_is_replaced_by_bank_row(
    seeded: AsyncSession,
) -> None:
    p = FakeProvider()
    await sync_all(seeded, provider=p, trigger="test")  # creates the account
    await apply_seed(seeded, SEED)  # links the "chase" wallet card to it

    tap = await record_tap(
        seeded, amount="£4.10", merchant="Pret A Manger", card="Chase Debit"
    )
    await seeded.commit()
    assert tap.account_id is not None and tap.status == "live"
    summary = await compute_month(seeded, 2026, 12, TODAY)
    eating = next(line for line in summary.pots if line.name == "Eating out")
    assert eating.spent == Decimal("4.10") and eating.pending == Decimal("4.10")

    p.add("b1", TODAY, "4.10", "PRET A MANGER")
    await sync_all(seeded, provider=p, trigger="test")
    await seeded.refresh(tap)
    assert tap.status == "matched"
    summary = await compute_month(seeded, 2026, 12, TODAY)
    eating = next(line for line in summary.pots if line.name == "Eating out")
    assert eating.spent == Decimal("4.10")  # counted once, now from the bank
    assert eating.pending == Decimal(0)


@pytest.mark.asyncio
async def test_amex_tap_stays_live(seeded: AsyncSession) -> None:
    tap = await record_tap(
        seeded, amount="£62.00", merchant="Tesco Express", card="American Express Gold"
    )
    await seeded.commit()
    assert tap.account_id is None and tap.category == "Groceries"
    summary = await compute_month(seeded, 2026, 12, TODAY)
    groceries = next(line for line in summary.pots if line.name == "Groceries")
    assert groceries.spent == Decimal("62.00")


@pytest.mark.asyncio
async def test_unmatched_chase_tap_expires(seeded: AsyncSession) -> None:
    p = FakeProvider()
    await sync_all(seeded, provider=p, trigger="test")
    await apply_seed(seeded, SEED)
    tap = await record_tap(
        seeded,
        amount="9.99",
        merchant="Declined Shop",
        card="Chase",
        occurred_at=datetime(2026, 12, 1, 9, 0),
    )
    await seeded.commit()
    await sync_all(seeded, provider=p, trigger="test")
    await seeded.refresh(tap)
    assert tap.status == "expired"


# --- schema upgrade ----------------------------------------------------------


@pytest.mark.asyncio
async def test_schema_upgrade_adds_columns_to_old_table() -> None:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "CREATE TABLE transactions (id INTEGER PRIMARY KEY, statement_id INTEGER NOT NULL, "
                "date DATE NOT NULL, description VARCHAR NOT NULL, amount NUMERIC(10,2) NOT NULL)"
            )
        )
        await conn.execute(
            text("INSERT INTO transactions VALUES (1, 1, '2026-01-01', 'x', 1)")
        )
        added = await conn.run_sync(upgrade_schema)
        assert set(added) == {
            "account_id",
            "provider_txn_id",
            "status",
            "pot_id",
            "pot_source",
        }
        assert await conn.run_sync(upgrade_schema) == []
        status = (
            await conn.execute(text("SELECT status FROM transactions"))
        ).scalar_one()
        assert status == "booked"
    await engine.dispose()


# --- phone API ---------------------------------------------------------------


@pytest.mark.asyncio
async def test_phone_api_requires_token(client, seeded: AsyncSession) -> None:
    assert (await client.get("/api/app/pots")).status_code == 401
    bad = await client.get("/api/app/pots", headers={"Authorization": "Bearer nope"})
    assert bad.status_code == 401


@pytest.mark.asyncio
async def test_phone_api_flow(client, seeded: AsyncSession) -> None:
    _, token = await create_device(seeded, "iPhone")
    await seeded.commit()
    headers = {"Authorization": f"Bearer {token}"}

    p = FakeProvider()
    p.add("i1", TODAY, "15.00", "From SOMEONE - DINNER", credit=True)
    await sync_all(seeded, provider=p, trigger="test")

    resp = await client.post(
        "/api/app/taps",
        json={"amount": "£12.50", "merchant": "Pret A Manger", "card": "Amex"},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["pot_name"] == "Eating out"
    assert body["message"] == "Eating out: £695.50 left this month"

    pots = (await client.get("/api/app/pots", headers=headers)).json()
    assert pots["month"] == "2026-12" and pots["unallocated_count"] == 1
    eating = next(x for x in pots["pots"] if x["name"] == "Eating out")
    assert Decimal(eating["remaining"]) == Decimal("695.50")

    to_sort = (await client.get("/api/app/to-sort", headers=headers)).json()
    assert [i["description"] for i in to_sort] == ["From SOMEONE - DINNER"]

    # Allocate it to Eating out and save a rule for that payer
    resp = await client.put(
        f"/api/app/transactions/{to_sort[0]['id']}/pot",
        json={"pot_id": eating["id"], "save_rule": True},
        headers=headers,
    )
    assert resp.status_code == 200
    pots = (await client.get("/api/app/pots", headers=headers)).json()
    eating = next(x for x in pots["pots"] if x["name"] == "Eating out")
    assert Decimal(eating["remaining"]) == Decimal("710.50")
    assert pots["unallocated_count"] == 0

    items = (
        await client.get(f"/api/app/pots/{eating['id']}/items", headers=headers)
    ).json()
    assert {i["kind"] for i in items} == {"tap", "transaction"}

    tap_id = next(i["id"] for i in items if i["kind"] == "tap")
    assert (
        await client.delete(f"/api/app/taps/{tap_id}", headers=headers)
    ).status_code == 204
    pots = (await client.get("/api/app/pots", headers=headers)).json()
    eating = next(x for x in pots["pots"] if x["name"] == "Eating out")
    assert Decimal(eating["remaining"]) == Decimal("723.00")

    resp = await client.put(
        f"/api/app/pots/{eating['id']}", json={"monthly_budget": 800}, headers=headers
    )
    eating = next(x for x in resp.json()["pots"] if x["name"] == "Eating out")
    assert Decimal(eating["budget"]) == Decimal(800)
