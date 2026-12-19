"""Rules v2 after switch-over: the switch itself, corrections, To review and
"Check what we learned" (design §5.3, §6, §10.5). Made-up merchants only."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
import pytest_asyncio
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.labelling.categories import ensure_categories, load_category_index
from app.labelling.corrections import correct
from app.labelling.live import LIVE_KEY, backup_database, live_since, relabel, switch_over
from app.labelling.shadow import shadow_run
from app.models.app_setting import AppSetting
from app.models.budget import Budget
from app.models.budget_category import BudgetCategory
from app.models.category_name import CategoryName
from app.models.merchant import Merchant
from app.models.pot import Pot, PotCategory
from app.models.statement import Statement
from app.models.transaction import Transaction
from app.services.analytics import monthly_spend_by_category
from app.services.pots import compute_month
from app.services.seed import apply_seed

POTS = {
    "pots": [
        {"name": "Food", "budget": 300, "categories": ["Groceries", "Coffee & snacks"]},
        {"name": "Fun", "budget": 100, "categories": ["Entertainment"]},
        {"name": "Everything else", "budget": 100, "categories": [], "default": True},
    ]
}


async def _cat(session: AsyncSession, key: str) -> int:
    return (await load_category_index(session)).by_key[key].id


async def _add(session: AsyncSession, rows: list[tuple], category: str | None = None) -> list[Transaction]:
    """rows: (date, description, amount[, is_credit]) on an Amex statement."""
    stmt = (await session.execute(select(Statement))).scalars().first()
    if stmt is None:
        stmt = Statement(source="amex", filename="a.pdf", file_hash="a")
        session.add(stmt)
        await session.flush()
    out = []
    for row in rows:
        day, desc, amount, *rest = row
        t = Transaction(statement_id=stmt.id, date=day, description=desc,
                        amount=Decimal(amount), is_credit=bool(rest and rest[0]),
                        category=category, category_source="rule")
        session.add(t)
        out.append(t)
    await session.commit()
    return out


async def _live(session: AsyncSession) -> None:
    session.add(AppSetting(key=LIVE_KEY, value={"switched_at": "2026-12-01T00:00:00"}))
    await session.commit()


@pytest_asyncio.fixture
async def live(db_session: AsyncSession) -> AsyncSession:
    await apply_seed(db_session, {**POTS, "merchants": [
        {"name": "Corner Cafe", "aliases": ["CORNER CAFE"], "category": "coffee_snacks"},
    ]})
    await _live(db_session)
    return db_session


# --- switch-over ---------------------------------------------------------------


@pytest.mark.asyncio
async def test_switch_over_renames_pot_and_budget_categories(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    # Arrange: pots and a budget using old names, two of which become one
    pot = Pot(name="Bills", monthly_budget=Decimal(100))
    db_session.add(pot)
    await db_session.flush()
    db_session.add_all([PotCategory(pot_id=pot.id, category="Utilities"),
                        PotCategory(pot_id=pot.id, category="Rent and Bills")])
    budget = Budget(name="Plan", currency="GBP")
    db_session.add(budget)
    await db_session.flush()
    db_session.add_all([
        BudgetCategory(budget_id=budget.id, category="Utilities", projected_total=Decimal(50)),
        BudgetCategory(budget_id=budget.id, category="Rent and Bills", projected_total=Decimal(70)),
    ])
    db_session.add_all([CategoryName(name="Utilities"), CategoryName(name="Rent and Bills")])
    await db_session.commit()
    await ensure_categories(db_session)

    # Act
    report = await switch_over(db_session, None, tmp_path)
    await db_session.commit()

    # Assert
    pot_names = list((await db_session.execute(select(PotCategory.category))).scalars())
    lines = list((await db_session.execute(select(BudgetCategory))).scalars())
    assert pot_names == ["Bills & utilities"]
    assert [(b.category, b.projected_total) for b in lines] == [("Bills & utilities", Decimal(120))]
    assert await live_since(db_session) is not None
    assert report.pot_renames and report.budget_renames


@pytest.mark.asyncio
async def test_switch_over_copies_old_manual_labels_and_drops_income_rule_pots(
    db_session: AsyncSession, tmp_path: Path
) -> None:
    # Arrange: one payment you labelled by hand, one an old income rule potted
    await apply_seed(db_session, POTS)
    manual, potted = await _add(db_session, [
        (date(2026, 11, 2), "ODD SHOP", "9.00"),
        (date(2026, 11, 3), "From A PERSON - X", "50.00", True),
    ])
    manual.category, manual.category_source = "Entertainment", "manual"
    potted.pot_id = (await db_session.execute(text("select id from pots where name='Fun'"))).scalar()
    potted.pot_source = "rule"
    await db_session.commit()

    # Act
    report = await switch_over(db_session, None, tmp_path)
    await db_session.commit()
    await relabel(db_session)

    # Assert: the hand label lives in the new columns and survives relabelling
    assert (manual.label_source, manual.category_id) == ("manual", await _cat(db_session, "entertainment"))
    assert (potted.pot_id, potted.pot_source) == (None, None)
    assert report.rule_pots_cleared == 1


@pytest.mark.asyncio
async def test_shadow_run_refuses_once_live(live: AsyncSession) -> None:
    with pytest.raises(RuntimeError, match="already uses rules v2"):
        await shadow_run(live)


def test_backup_copies_the_database(tmp_path: Path) -> None:
    # Arrange
    import sqlite3

    db = tmp_path / "spending.db"
    con = sqlite3.connect(db)
    con.execute("create table t (x)")
    con.execute("insert into t values (1)")
    con.commit()
    con.close()

    # Act
    copy = backup_database(db, tmp_path / "backups")

    # Assert
    assert copy is not None and copy.parent.name == "backups"
    assert sqlite3.connect(copy).execute("select x from t").fetchone() == (1,)


# --- corrections ---------------------------------------------------------------


async def _three_cafe_payments(session: AsyncSession) -> list[Transaction]:
    rows = await _add(session, [
        (date(2026, 11, 1), "CORNER CAFE LONDON", "3.00"),
        (date(2026, 11, 8), "CORNER CAFE LONDON", "4.00"),
        (date(2026, 11, 15), "CORNER CAFE LONDON", "5.00"),
    ])
    await relabel(session)
    return rows


@pytest.mark.asyncio
async def test_this_and_future_keeps_earlier_payments(live: AsyncSession) -> None:
    # Arrange: three coffee payments; the last one was really a cinema snack
    first, second, last = await _three_cafe_payments(live)
    fun = await _cat(live, "entertainment")
    coffee = await _cat(live, "coffee_snacks")

    # Act
    await correct(live, last, fun, "future")
    await relabel(live)

    # Assert: earlier ones keep Coffee & snacks; this one and new ones follow
    assert [t.category_id for t in (first, second, last)] == [coffee, coffee, fun]
    assert [t.label_source for t in (first, second, last)] == ["kept", "kept", "merchant"]
    newer, = await _add(live, [(date(2026, 11, 20), "CORNER CAFE LONDON", "6.00")])
    await relabel(live)
    assert newer.category_id == fun


@pytest.mark.asyncio
async def test_past_and_future_relabels_all_but_unticked(live: AsyncSession) -> None:
    # Arrange
    first, second, last = await _three_cafe_payments(live)
    fun = await _cat(live, "entertainment")
    coffee = await _cat(live, "coffee_snacks")

    # Act: untick the first payment in the preview
    preview = await correct(live, last, fun, "past_and_future", keep_ids={first.id}, preview=True)
    for t in (first, second, last):
        await live.refresh(t)
    await correct(live, last, fun, "past_and_future", keep_ids={first.id})
    await relabel(live)

    # Assert
    assert {c.txn_id for c in preview} == {second.id, last.id}
    assert [t.category_id for t in (first, second, last)] == [coffee, fun, fun]


@pytest.mark.asyncio
async def test_preview_changes_nothing(live: AsyncSession) -> None:
    # Arrange
    _, _, last = await _three_cafe_payments(live)
    fun = await _cat(live, "entertainment")

    # Act
    changes = await correct(live, last, fun, "past_and_future", preview=True)

    # Assert
    await live.refresh(last)
    merchant = await live.get(Merchant, last.merchant_id)
    await live.refresh(merchant)
    assert len(changes) == 3
    assert merchant.default_category_id == await _cat(live, "coffee_snacks")
    rows = (await live.execute(select(Transaction.category_id).distinct())).scalars().all()
    assert rows == [await _cat(live, "coffee_snacks")]


@pytest.mark.asyncio
async def test_just_this_one_survives_relabel(live: AsyncSession) -> None:
    # Arrange
    _, second, _ = await _three_cafe_payments(live)
    fun = await _cat(live, "entertainment")

    # Act
    await correct(live, second, fun, "one")
    await relabel(live)

    # Assert
    assert (second.category_id, second.label_source) == (fun, "manual")


@pytest.mark.asyncio
async def test_an_unpinned_old_manual_label_stays_unpinned(live: AsyncSession) -> None:
    # Arrange: a payment labelled by hand under the old rules, now corrected
    # with "this and future" (which unpins it)
    first, _, _ = await _three_cafe_payments(live)
    first.category, first.category_source = "Groceries", "manual"
    await live.commit()
    fun = await _cat(live, "entertainment")

    # Act
    await correct(live, first, fun, "future")
    await relabel(live)

    # Assert: the old column no longer pins it
    assert first.category_id == fun


# --- To review and confirming ------------------------------------------------


@pytest.mark.asyncio
async def test_review_groups_spending_by_merchant(client, live: AsyncSession) -> None:
    # Arrange: two unknown payments at one shop, one at an always-reviewed
    # platform, and money in from a person
    await apply_seed(live, {"merchants": [
        {"name": "Big Platform", "aliases": ["BIG PLATFORM"], "always_review": True}]})
    await _add(live, [
        (date(2026, 11, 1), "NEW BAKERY LONDON", "2.00"),
        (date(2026, 11, 9), "NEW BAKERY LONDON", "3.00"),
        (date(2026, 11, 3), "BIG PLATFORM PURCHASE", "20.00"),
        (date(2026, 11, 4), "From A PERSON - DINNER", "15.00", True),
    ])
    await relabel(live)

    # Act
    body = (await client.get("/api/labelling/review")).json()

    # Assert
    assert [(g["name"], g["count"], g["total"]) for g in body["groups"]] == [("New Bakery", 2, "5.00")]
    assert [i["description"] for i in body["each"]] == ["BIG PLATFORM PURCHASE"]
    assert [i["description"] for i in body["money_in"]] == ["From A PERSON - DINNER"]
    assert Decimal(body["unconfirmed_spend"]) == Decimal("25.00")


@pytest.mark.asyncio
async def test_confirming_a_group_confirms_its_payments(client, live: AsyncSession) -> None:
    # Arrange
    rows = await _add(live, [
        (date(2026, 11, 1), "NEW BAKERY LONDON", "2.00"),
        (date(2026, 11, 9), "NEW BAKERY LONDON", "3.00"),
    ])
    await relabel(live)
    coffee = await _cat(live, "coffee_snacks")

    # Act
    resp = await client.post("/api/labelling/review/confirm",
                             json={"merchant_id": rows[0].merchant_id, "category_id": coffee})
    summary = await compute_month(live, 2026, 11, date(2026, 11, 30))

    # Assert: both confirmed and counted in Food, no longer unconfirmed
    assert resp.status_code == 200, resp.text
    assert [t.label_state for t in rows] == ["confirmed", "confirmed"]
    food = next(p for p in summary.pots if p.name == "Food")
    assert (food.spent, food.unconfirmed, summary.unconfirmed_spend) == (Decimal("5.00"), 0, 0)
    assert (await client.get("/api/labelling/review")).json()["groups"] == []


@pytest.mark.asyncio
async def test_always_reviewed_merchant_has_no_usual_category(client, live: AsyncSession) -> None:
    # Arrange
    await apply_seed(live, {"merchants": [
        {"name": "Big Platform", "aliases": ["BIG PLATFORM"], "always_review": True}]})
    row, = await _add(live, [(date(2026, 11, 3), "BIG PLATFORM PURCHASE", "20.00")])
    await relabel(live)

    # Act
    resp = await client.post(f"/api/labelling/payments/{row.id}/label",
                             json={"category_id": await _cat(live, "shopping"), "scope": "future"})

    # Assert
    assert resp.status_code == 422
    assert "Just this one" in resp.json()["detail"]


@pytest.mark.asyncio
async def test_unconfirmed_spending_is_its_own_chart_category(live: AsyncSession) -> None:
    # Arrange
    await _add(live, [(date(2026, 11, 1), "NEW BAKERY LONDON", "2.00"),
                      (date(2026, 11, 2), "CORNER CAFE LONDON", "3.00")])
    await relabel(live)

    # Act
    rows = await monthly_spend_by_category(live)

    # Assert
    assert {(r.category, r.total) for r in rows} == {
        ("To review", Decimal("2.00")), ("Coffee & snacks", Decimal("3.00"))}


# --- check what we learned ---------------------------------------------------


@pytest.mark.asyncio
async def test_learned_lists_defaults_from_old_rules_until_checked(client, live: AsyncSession) -> None:
    # Arrange: a usual category learned from an old rule, and one you decided
    learned = Merchant(key="m:OLD SHOP", display_name="Old Shop",
                       default_category_id=await _cat(live, "shopping"), default_source="rule")
    live.add(learned)
    await live.commit()

    # Act
    before = (await client.get("/api/labelling/learned")).json()
    await client.post("/api/labelling/learned", json={"actions": [
        {"merchant_id": learned.id, "direction": "out", "action": "ok"}]})
    after = (await client.get("/api/labelling/learned")).json()

    # Assert: only the learned one, and gone once checked
    assert [i["name"] for i in before] == ["Old Shop"]
    assert after == []


@pytest.mark.asyncio
async def test_learned_ask_every_time_sends_payments_to_review(client, live: AsyncSession) -> None:
    # Arrange
    rows = await _three_cafe_payments(live)
    merchant = await live.get(Merchant, rows[0].merchant_id)
    merchant.default_source = "rule"
    await live.commit()

    # Act
    resp = await client.post("/api/labelling/learned", json={"actions": [
        {"merchant_id": merchant.id, "direction": "out", "action": "ask"}]})

    # Assert
    assert resp.status_code == 200, resp.text
    assert merchant.always_review and merchant.default_category_id is None
    assert {t.label_state for t in rows} == {"unknown"}  # not on the UK list: no guess


@pytest.mark.asyncio
async def test_list_recognised_merchants_are_checked_in_one_go(client, live: AsyncSession) -> None:
    # Arrange: two brands from the bundled UK list, one asked about every time
    bakery, market = await _add(live, [
        (date(2026, 11, 2), "GREGGS 1234 LONDON", "2.50"),
        (date(2026, 11, 3), "EBAY O*12-34567-89012", "20.00"),
    ])
    await relabel(live)
    coffee = await _cat(live, "coffee_snacks")

    # Act
    before = {i["name"]: i for i in (await client.get("/api/labelling/learned")).json()}
    resp = await client.post("/api/labelling/learned", json={"actions": [
        {"merchant_id": bakery.merchant_id, "direction": "out", "action": "ok"},
        {"merchant_id": market.merchant_id, "direction": "out", "action": "ok"}]})
    after = (await client.get("/api/labelling/learned")).json()

    # Assert: offered with the list's category; ticking confirms it as the usual
    assert resp.status_code == 200, resp.text
    assert (before["Greggs"]["source"], before["Greggs"]["category_id"]) == ("list", coffee)
    assert before["eBay"]["source"] == "list_review"
    assert after == []
    greggs = await live.get(Merchant, bakery.merchant_id)
    ebay = await live.get(Merchant, market.merchant_id)
    assert greggs.default_category_id == coffee and greggs.default_source == "list"
    assert (bakery.label_state, bakery.category_id) == ("confirmed", coffee)
    assert ebay.always_review and ebay.default_category_id is None
    assert market.label_state == "suggested"  # still asked about each time


@pytest.mark.asyncio
async def test_unticked_list_merchant_leaves_the_check_and_stays_a_suggestion(
    client, live: AsyncSession
) -> None:
    # Arrange
    (bakery,) = await _add(live, [(date(2026, 11, 2), "GREGGS 1234 LONDON", "2.50")])
    await relabel(live)

    # Act
    before = (await client.get("/api/labelling/learned")).json()
    await client.post("/api/labelling/learned", json={"actions": [
        {"merchant_id": bakery.merchant_id, "direction": "out", "action": "forget"}]})

    # Assert: offered once, then gone; its payment is still only a suggestion
    assert [i["name"] for i in before] == ["Greggs"]
    assert (await client.get("/api/labelling/learned")).json() == []
    assert bakery.label_state == "suggested"


# --- categories ----------------------------------------------------------------


@pytest.mark.asyncio
async def test_hiding_a_category_keeps_old_payments_and_moves_merchants(
    client, live: AsyncSession
) -> None:
    # Arrange
    rows = await _three_cafe_payments(live)
    coffee = await _cat(live, "coffee_snacks")
    groceries = await _cat(live, "groceries")

    # Act
    resp = await client.patch(f"/api/categories/{coffee}", json={"hidden": True, "move_to": groceries})
    newer, = await _add(live, [(date(2026, 11, 20), "CORNER CAFE LONDON", "6.00")])
    await relabel(live)

    # Assert: old payments keep it, the merchant's new payments get Groceries
    assert resp.status_code == 200, resp.text
    assert {t.category_id for t in rows} == {coffee}
    assert newer.category_id == groceries
    assert "Coffee & snacks" not in (await client.get("/api/categories")).json()


@pytest.mark.asyncio
async def test_choosing_a_categorys_pot(client, live: AsyncSession) -> None:
    # Arrange
    rows = await _add(live, [(date(2026, 11, 1), "HOUSE STUFF", "8.00")])
    await relabel(live)
    household = await _cat(live, "household")
    await correct(live, rows[0], household, "one")
    fun = (await live.execute(text("select id from pots where name='Fun'"))).scalar()

    # Act
    resp = await client.patch(f"/api/categories/{household}", json={"pot_id": fun})
    summary = await compute_month(live, 2026, 11, date(2026, 11, 30))

    # Assert
    assert resp.status_code == 200 and resp.json()["pot_id"] == fun
    assert next(p for p in summary.pots if p.name == "Fun").spent == Decimal("8.00")


@pytest.mark.asyncio
async def test_preview_endpoint_lists_the_changes(client, live: AsyncSession) -> None:
    # Arrange
    _, _, last = await _three_cafe_payments(live)
    fun = await _cat(live, "entertainment")

    # Act
    resp = await client.post(f"/api/labelling/payments/{last.id}/preview",
                             json={"category_id": fun, "scope": "past_and_future"})

    # Assert
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert (body["count"], body["total"]) == (3, "12.00")
    assert {(c["old_category"], c["new_category"]) for c in body["changes"]} == {
        ("Coffee & snacks", "Entertainment")}


@pytest.mark.asyncio
async def test_bare_processor_is_reviewed_one_payment_at_a_time(client, live: AsyncSession) -> None:
    # Arrange: two unrelated businesses both bill as just "STRIPE"
    rows = await _add(live, [(date(2026, 11, 1), "STRIPE", "30.00"),
                             (date(2026, 11, 2), "STRIPE", "900.00")])
    await relabel(live)

    # Act
    body = (await client.get("/api/labelling/review")).json()
    resp = await client.post("/api/labelling/review/confirm", json={
        "merchant_id": rows[0].merchant_id, "category_id": await _cat(live, "shopping")})

    # Assert: no group, and no usual category for "Stripe"
    assert body["groups"] == [] and len(body["each"]) == 2
    assert resp.status_code == 422


# --- the phone's To review -------------------------------------------------------


@pytest.mark.asyncio
async def test_phone_to_review_shows_and_confirms_the_same_groups(
    client, live: AsyncSession
) -> None:
    # Arrange: two payments from a list brand, waiting as a suggestion
    from tests.phones import create_device

    first, second = await _add(live, [
        (date(2026, 11, 2), "GREGGS 1234 LONDON", "2.50"),
        (date(2026, 11, 9), "GREGGS 1234 LONDON", "3.10"),
    ])
    await relabel(live)
    _, token = await create_device(live, "iPhone")
    await live.commit()
    headers = {"Authorization": f"Bearer {token}"}
    coffee = await _cat(live, "coffee_snacks")

    # Act
    web = (await client.get("/api/labelling/review")).json()
    client.cookies.clear()  # only the token lets a phone in
    refused = await client.get("/api/app/review")
    before = (await client.get("/api/app/review", headers=headers)).json()
    cats = (await client.get("/api/app/categories", headers=headers)).json()
    confirmed = await client.post("/api/app/review/confirm", headers=headers,
                                  json={"merchant_id": first.merchant_id, "category_id": coffee})
    after = (await client.get("/api/app/review", headers=headers)).json()

    # Assert: same answer as the web's To review, behind the device token
    assert refused.status_code == 401
    assert before == web
    assert [(g["name"], g["count"], g["suggested_category_id"]) for g in before["groups"]] == [
        ("Greggs", 2, coffee)]
    assert any(c["id"] == coffee for c in cats) and not any(c["hidden"] for c in cats)
    assert confirmed.status_code == 200, confirmed.text
    assert after["count"] == 0
    assert (first.label_state, second.label_state) == ("confirmed", "confirmed")
