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

from app.config import settings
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
            "budget": 2000,
            "categories": ["Housing", "Utilities"],
        },
        {"name": "Groceries", "budget": 400, "categories": ["Groceries"]},
        {
            "name": "Eating out",
            "budget": 600,
            "categories": ["Dining Out", "Coffee & Snacks"],
        },
        {"name": "Everything else", "budget": 200, "categories": [], "default": True},
    ],
    "income_rules": [
        {"pattern": "J SMITH", "amount": 900.00, "pot": "Rent & bills"},
        {"pattern": "J SMITH.*GROCER", "pot": "Groceries"},
    ],
    "categorisation_rules": [
        {"pattern": "AMERICAN EXP", "category": "Transfers"},
        {"pattern": "ACMEPAY", "category": "Income"},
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
        merchant: str | None = None,
    ) -> None:
        self.txns.append(
            ProviderTransaction(
                id=id,
                date=day,
                amount=Decimal(amount),
                is_credit=credit,
                currency="GBP",
                description=desc,
                merchant=merchant,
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
        {"id": "8", "amount": 3000, "date": "2026-12-01", "description": "ACMEPAY"}
    )
    assert salary.is_credit


def test_parse_transaction_flipped_convention() -> None:
    t = parse_transaction(
        {"id": "1", "amount": 12.5, "date": "2026-12-01", "merchant": "Pret"},
        outflow_negative=False,
    )
    assert not t.is_credit and t.description == "Pret"


def test_parse_transfer_joins_reference_like_chase_statements() -> None:
    # Arrange: Lunch Flow puts a transfer's reference in `merchant`
    raw = {
        "id": "r1",
        "amount": 940.45,
        "date": "2026-12-01",
        "description": "From J SMITH",
        "merchant": "RENT AND BILLS",
    }

    # Act
    t = parse_transaction(raw)

    # Assert: same shape as a Chase PDF line, so income rules see the reference
    assert t.description == "From J SMITH - RENT AND BILLS"
    assert t.merchant == "RENT AND BILLS"


def test_parse_card_payment_keeps_description() -> None:
    # Arrange: a card payment, not a transfer
    raw = {
        "id": "c1",
        "amount": -3.1,
        "date": "2026-12-06",
        "description": "TFL - Transport for London",
        "merchant": "TfL",
    }

    # Act
    t = parse_transaction(raw)

    # Assert
    assert t.description == "TFL - Transport for London"


async def test_redirect_body_raises_instead_of_reading_no_accounts() -> None:
    # Arrange: the bare host answers 200 with a redirect notice in the body
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, json={"redirect": "https://www.lunchflow.app/api/v1/accounts", "status": 308}
        )

    client = LunchFlowClient(
        api_key="k", base_url="https://lunchflow.app/api/v1",
        transport=httpx.MockTransport(handler),
    )

    # Act / Assert
    with pytest.raises(LunchFlowError, match="redirected"):
        await client.list_accounts()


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
        "900.00",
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
        "From EMPLOYER ACMEPAY - PAY",
        credit=True,
    )
    p.add(
        "t5", TODAY - timedelta(days=1), "20.00", "From J SMITH - GROCERIES", credit=True
    )
    p.add("t6", TODAY, "15.00", "From SOMEONE - DINNER", credit=True)

    results = await sync_all(seeded, provider=p, trigger="test")
    assert results[0].inserted == 6 and results[0].error is None
    # first sync looks back INITIAL_HISTORY_DAYS
    assert p.calls[0][0] == TODAY - timedelta(days=settings.INITIAL_HISTORY_DAYS)

    summary = await compute_month(seeded, 2026, 12, TODAY)
    pots = {line.name: line for line in summary.pots}
    assert pots["Groceries"].spent == Decimal("45.20")
    assert pots["Groceries"].income == Decimal("20.00")
    assert pots["Rent & bills"].income == Decimal("900.00")
    assert pots["Rent & bills"].remaining == Decimal(2000) + Decimal("900.00")
    assert summary.salary == Decimal("3100.00")
    assert summary.unallocated_income == Decimal("15.00")
    # the Amex repayment is a transfer, not spending
    assert sum(line.spent for line in summary.pots) == Decimal("45.20")

    # A second sync of the same data changes nothing and uses the overlap window
    results = await sync_all(seeded, provider=p, trigger="test")
    assert results[0].inserted == 0 and results[0].updated == 0
    assert p.calls[-1][0] == TODAY - timedelta(days=10)


@pytest.mark.asyncio
async def test_rescan_keeps_category_matched_on_merchant_field(
    seeded: AsyncSession,
) -> None:
    # Arrange: Lunch Flow sends salary as "Credit" with the payroll reference
    # in `merchant`; only a rule on that reference recognises it.
    from app.models.categorization_rule import CategorizationRule

    seeded.add(
        CategorizationRule(
            pattern=r"0123456700\d+ \| CREDIT", category="Income", priority=900, enabled=True
        )
    )
    await seeded.commit()
    await categoriser.reload_rules(seeded)
    p = FakeProvider()
    p.add("s1", TODAY - timedelta(days=1), "3500.00", "Credit", credit=True,
          merchant="0801 0123456700012")
    await sync_all(seeded, provider=p, trigger="test")

    # Act: the Rules page's rescan and setup both re-run every rule
    await categoriser.recategorise_all(seeded)

    # Assert: still salary, not "Other" waiting to be sorted
    row = (await seeded.execute(select(Transaction))).scalars().one()
    assert row.category == "Income"
    summary = await compute_month(seeded, 2026, 12, TODAY)
    assert summary.salary == Decimal("3500.00")
    assert summary.unallocated_income == 0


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
            # rules v2 labelling
            "counterparty",
            "reference",
            "processor",
            "txn_type",
            "merchant_id",
            "category_id",
            "suggested_category_id",
            "label_state",
            "label_source",
            "label_rule_id",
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
    assert body["message"] == "Eating out: £587.50 left this month"

    pots = (await client.get("/api/app/pots", headers=headers)).json()
    assert pots["month"] == "2026-12" and pots["unallocated_count"] == 1
    eating = next(x for x in pots["pots"] if x["name"] == "Eating out")
    assert Decimal(eating["remaining"]) == Decimal("587.50")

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
    assert Decimal(eating["remaining"]) == Decimal("602.50")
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
    assert Decimal(eating["remaining"]) == Decimal("615.00")

    resp = await client.put(
        f"/api/app/pots/{eating['id']}", json={"monthly_budget": 800}, headers=headers
    )
    eating = next(x for x in resp.json()["pots"] if x["name"] == "Eating out")
    assert Decimal(eating["budget"]) == Decimal(800)


# --- statements in pots --------------------------------------------------------


async def _statement_with(
    session: AsyncSession, source: str, period: tuple[date, date], rows: list[tuple]
) -> None:
    """rows: (date, description, amount, category, is_credit)"""
    from app.models.statement import Statement

    stmt = Statement(
        source=source, filename=f"{source}-{period[0]}.pdf", file_hash=f"{source}{period[0]}",
        period_start=period[0], period_end=period[1],
    )
    session.add(stmt)
    await session.flush()
    for day, desc, amount, category, credit in rows:
        session.add(
            Transaction(
                statement_id=stmt.id, date=day, description=desc, amount=Decimal(amount),
                category=category, category_source="rule", is_credit=credit,
            )
        )
    await session.commit()


def _pot(summary, name: str):
    return next(line for line in summary.pots if line.name == name)


@pytest.mark.asyncio
async def test_statement_spending_counts_in_pots(client, seeded: AsyncSession) -> None:
    # Arrange: an Amex statement, no live link for Amex
    await _statement_with(
        seeded, "amex", (date(2026, 10, 20), date(2026, 11, 19)),
        [(date(2026, 11, 5), "TESCO STORES", "40.00", "Groceries", False)],
    )
    _, token = await create_device(seeded, "web")
    await seeded.commit()

    # Act
    summary = await compute_month(seeded, 2026, 11, TODAY)
    groceries = _pot(summary, "Groceries")
    items = await client.get(
        f"/api/app/pots/{groceries.id}/items?month=2026-11",
        headers={"Authorization": f"Bearer {token}"},
    )

    # Assert
    assert groceries.spent == Decimal("40.00")
    assert [(i["description"], i["origin"]) for i in items.json()] == [
        ("TESCO STORES", "amex statement")
    ]


@pytest.mark.asyncio
async def test_live_sync_overrides_chase_statement_from_its_first_day(
    seeded: AsyncSession,
) -> None:
    # Arrange: Lunch Flow's Chase data starts on 10 Nov
    p = FakeProvider()
    p.add("b1", date(2026, 11, 10), "20.00", "TESCO STORES 2041")
    await sync_all(seeded, provider=p, trigger="test")
    await _statement_with(
        seeded, "chase", (date(2026, 11, 1), date(2026, 11, 30)),
        [
            (date(2026, 11, 3), "TESCO STORES", "5.00", "Groceries", False),  # before: counts
            (date(2026, 11, 10), "TESCO STORES", "20.00", "Groceries", False),  # same as bank
            (date(2026, 11, 12), "TESCO STORES", "7.00", "Groceries", False),  # bank is the record
        ],
    )

    # Act
    summary = await compute_month(seeded, 2026, 11, TODAY)

    # Assert: £5 from the statement + £20 from the bank, nothing twice
    assert _pot(summary, "Groceries").spent == Decimal("25.00")


@pytest.mark.asyncio
async def test_live_sync_overrides_amex_statement_from_its_first_day(
    seeded: AsyncSession,
) -> None:
    # Arrange: Lunch Flow names the bank "American Express", not "Amex"
    p = FakeProvider()
    p.accounts = [
        ProviderAccount("201", "Platinum Cashback", "American Express", "GBP", "ACTIVE")
    ]
    p.add("a1", date(2026, 11, 10), "20.00", "TESCO STORES 2041")
    await sync_all(seeded, provider=p, trigger="test")
    await _statement_with(
        seeded, "amex", (date(2026, 10, 20), date(2026, 11, 19)),
        [
            (date(2026, 11, 3), "TESCO STORES", "5.00", "Groceries", False),  # before: counts
            (date(2026, 11, 10), "TESCO STORES", "20.00", "Groceries", False),  # same as bank
            (date(2026, 11, 12), "TESCO STORES", "7.00", "Groceries", False),  # bank is the record
        ],
    )

    # Act
    summary = await compute_month(seeded, 2026, 11, TODAY)

    # Assert: £5 from the statement + £20 from the bank, nothing twice
    assert _pot(summary, "Groceries").spent == Decimal("25.00")


@pytest.mark.asyncio
async def test_amex_tap_stops_counting_once_statement_covers_it(
    seeded: AsyncSession,
) -> None:
    # Arrange: an Apple Pay tap on Amex (no live link) today
    await record_tap(seeded, amount="£12.50", merchant="Pret A Manger", card="Amex Gold")
    await seeded.commit()
    before = _pot(await compute_month(seeded, 2026, 12, TODAY), "Eating out").spent

    # Act: the Amex statement covering today arrives with the real payment
    await _statement_with(
        seeded, "amex", (date(2026, 11, 20), date(2026, 12, 19)),
        [(TODAY, "PRET A MANGER", "12.50", "Coffee & Snacks", False)],
    )
    after = _pot(await compute_month(seeded, 2026, 12, TODAY), "Eating out").spent

    # Assert: counted once before and once after, never twice
    assert before == Decimal("12.50") and after == Decimal("12.50")


@pytest.mark.asyncio
async def test_income_rule_applies_to_uploaded_statement(
    client, seeded: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Arrange: a Chase statement with the flatmate's standing order
    from app.routers import ingest
    from app.services.pdf_parser.base import ParsedTransaction

    line = ParsedTransaction(
        date(2026, 11, 1), "From J SMITH - RENT AND BILLS", Decimal("900.00"), True
    )
    monkeypatch.setattr(ingest, "_detect_source", lambda _b: "chase")
    monkeypatch.setattr(ingest.ChaseParser, "parse", lambda self, _b: [line])
    monkeypatch.setattr(
        ingest.ChaseParser, "detect_period",
        lambda self, _b: (date(2026, 11, 1), date(2026, 11, 30)),
    )

    # Act
    resp = await client.post("/api/ingest/statement", files={"file": ("n.pdf", b"x")})
    summary = await compute_month(seeded, 2026, 11, TODAY)

    # Assert: it lands in Rent & bills, not in To sort
    assert resp.status_code == 200, resp.text
    assert _pot(summary, "Rent & bills").income == Decimal("900.00")
    assert summary.unallocated_count == 0


@pytest.mark.asyncio
async def test_money_paid_back_reduces_the_pots_net_spend(seeded: AsyncSession) -> None:
    # Arrange: a £60 team lunch, and a friend paying £60 back for it
    p = FakeProvider()
    p.add("d1", TODAY - timedelta(days=2), "60.00", "PRET A MANGER")
    p.add("d2", TODAY - timedelta(days=1), "60.00", "From Sam - PRET lunch", credit=True)
    await sync_all(seeded, provider=p, trigger="test")

    # Act
    pot = _pot(await compute_month(seeded, TODAY.year, TODAY.month, TODAY), "Eating out")

    # Assert: the pot has used nothing, so all of it is left
    assert (pot.spent, pot.income, pot.net_spent) == (Decimal("60.00"), Decimal("60.00"), 0)
    assert pot.remaining == pot.budget
