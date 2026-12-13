"""Rules v2 phase 4: the rule editor and Labelling › Merchants (design §5).
Made-up merchants and people only."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.labelling.categories import load_category_index
from app.labelling.corrections import label_one
from app.labelling.live import LIVE_KEY, relabel
from app.models.app_setting import AppSetting
from app.models.merchant import Merchant
from app.models.rule import Rule
from app.models.statement import Statement
from app.models.transaction import Transaction
from app.services.seed import apply_seed

POTS = {
    "pots": [
        {"name": "Food", "budget": 300, "categories": ["Groceries", "Coffee & snacks"]},
        {"name": "Home", "budget": 200, "categories": ["Household"]},
        {"name": "Everything else", "budget": 100, "categories": [], "default": True},
    ]
}


async def _cat(session: AsyncSession, key: str) -> int:
    return (await load_category_index(session)).by_key[key].id


async def _add(session: AsyncSession, rows: list[tuple]) -> list[Transaction]:
    """rows: (date, description, amount[, is_credit]) on an Amex statement."""
    stmt = (await session.execute(select(Statement))).scalars().first()
    if stmt is None:
        stmt = Statement(source="amex", filename="a.pdf", file_hash="a")
        session.add(stmt)
        await session.flush()
    out = []
    for day, desc, amount, *rest in rows:
        t = Transaction(statement_id=stmt.id, date=day, description=desc, amount=Decimal(amount),
                        is_credit=bool(rest and rest[0]), category_source="rule")
        session.add(t)
        out.append(t)
    await session.commit()
    await relabel(session)
    return out


@pytest_asyncio.fixture
async def live(db_session: AsyncSession) -> AsyncSession:
    await apply_seed(db_session, {**POTS, "merchants": [
        {"name": "Corner Cafe", "aliases": ["CORNER CAFE"], "category": "coffee_snacks"},
    ]})
    db_session.add(AppSetting(key=LIVE_KEY, value={"switched_at": "2026-12-01T00:00:00"}))
    await db_session.commit()
    return db_session


async def _cafe(session: AsyncSession) -> list[Transaction]:
    return await _add(session, [
        (date(2026, 11, 1), "CORNER CAFE LONDON", "4.00"),
        (date(2026, 11, 2), "CORNER CAFE LONDON", "60.00"),
        (date(2026, 11, 3), "CORNER CAFE LONDON", "75.00"),
    ])


def _over_50(merchant_id: int, category_id: int) -> dict:
    return {"conditions": {"merchant_id": merchant_id, "amount": {"op": "gt", "value": "50"}},
            "actions": {"category_id": category_id}}


# --- rule editor ---------------------------------------------------------------


@pytest.mark.asyncio
async def test_preview_matches_payments_without_saving(client, live: AsyncSession) -> None:
    # Arrange: three cafe payments, two over £50
    rows = await _cafe(live)
    home = await _cat(live, "household")

    # Act
    resp = await client.post("/api/labelling/rules/preview", json=_over_50(rows[0].merchant_id, home))

    # Assert: two payments follow it, and nothing is saved or relabelled
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert (body["matches"], body["follows"], body["total"]) == (2, 2, "135.00")
    assert body["category"] == "Household"
    assert body["text"].startswith("When it's Corner Cafe and the amount is over £50")
    assert (await live.execute(select(Rule))).scalars().first() is None
    await live.refresh(rows[2])
    assert rows[2].label_source == "merchant"


@pytest.mark.asyncio
async def test_preview_leaves_out_payments_set_by_hand(client, live: AsyncSession) -> None:
    # Arrange: you labelled the £75 payment yourself
    rows = await _cafe(live)
    await label_one(live, rows[2], await _cat(live, "eating_out"))
    await live.commit()

    # Act
    body = (await client.post("/api/labelling/rules/preview",
                              json=_over_50(rows[0].merchant_id, await _cat(live, "household")))).json()

    # Assert
    assert (body["matches"], body["follows"]) == (2, 1)
    assert {i["id"]: i["decided_by"] for i in body["items"]} == {rows[2].id: "manual",
                                                                 rows[1].id: "rule"}


@pytest.mark.asyncio
async def test_more_specific_rule_wins_and_preview_says_so(client, live: AsyncSession) -> None:
    # Arrange: a rule for the cafe, then a draft that adds an amount (more specific)
    rows = await _cafe(live)
    mid = rows[0].merchant_id
    broad = await client.post("/api/labelling/rules", json={
        "conditions": {"merchant_id": mid}, "actions": {"category_id": await _cat(live, "eating_out")}})
    assert broad.status_code == 201, broad.text

    # Act
    body = (await client.post("/api/labelling/rules/preview",
                              json=_over_50(mid, await _cat(live, "household")))).json()

    # Assert: it overlaps the broad rule on 2 payments and wins them
    assert [(o["rule_id"], o["payments"], o["this_wins"]) for o in body["overlaps"]] == [
        (broad.json()["id"], 2, True)]


@pytest.mark.asyncio
async def test_pinned_rule_beats_a_more_specific_one(client, live: AsyncSession) -> None:
    # Arrange: a pinned rule for the whole merchant
    rows = await _cafe(live)
    mid = rows[0].merchant_id
    await client.post("/api/labelling/rules", json={
        "conditions": {"merchant_id": mid, "pin": True},
        "actions": {"category_id": await _cat(live, "eating_out")}})

    # Act
    body = (await client.post("/api/labelling/rules/preview",
                              json=_over_50(mid, await _cat(live, "household")))).json()

    # Assert
    assert body["follows"] == 0
    assert [o["this_wins"] for o in body["overlaps"]] == [False]


@pytest.mark.asyncio
async def test_saving_a_rule_relabels_and_deleting_it_restores(client, live: AsyncSession) -> None:
    # Arrange
    rows = await _cafe(live)
    home = await _cat(live, "household")

    # Act: save, then delete
    saved = await client.post("/api/labelling/rules", json=_over_50(rows[0].merchant_id, home))
    for t in rows:
        await live.refresh(t)
    after_save = [(t.label_source, t.category_id) for t in rows]
    listed = (await client.get("/api/labelling/rules")).json()
    deleted = await client.delete(f"/api/labelling/rules/{saved.json()['id']}")
    for t in rows:
        await live.refresh(t)

    # Assert
    assert saved.status_code == 201, saved.text
    cafe = await _cat(live, "coffee_snacks")
    assert after_save == [("merchant", cafe), ("rule", home), ("rule", home)]
    assert [(r["payments"], r["created_from"]) for r in listed] == [(2, "editor")]
    assert deleted.status_code == 200
    assert [t.label_source for t in rows] == ["merchant"] * 3


@pytest.mark.asyncio
async def test_editing_a_rule_counts_payments_it_stops_deciding(client, live: AsyncSession) -> None:
    # Arrange: a saved rule for over £50 (two payments)
    rows = await _cafe(live)
    home = await _cat(live, "household")
    rule_id = (await client.post("/api/labelling/rules",
                                 json=_over_50(rows[0].merchant_id, home))).json()["id"]

    # Act: preview raising it to over £70
    draft = _over_50(rows[0].merchant_id, home)
    draft["conditions"]["amount"]["value"] = "70"
    body = (await client.post("/api/labelling/rules/preview", json={**draft, "rule_id": rule_id})).json()

    # Assert: one payment still follows it, one stops
    assert (body["follows"], body["stops"]) == (1, 1)
    assert body["overlaps"] == []


@pytest.mark.asyncio
async def test_switching_a_rule_off_relabels(client, live: AsyncSession) -> None:
    # Arrange
    rows = await _cafe(live)
    rule_id = (await client.post("/api/labelling/rules", json=_over_50(
        rows[0].merchant_id, await _cat(live, "household")))).json()["id"]

    # Act
    resp = await client.patch(f"/api/labelling/rules/{rule_id}", json={"enabled": False})
    await live.refresh(rows[2])

    # Assert
    assert resp.json()["enabled"] is False
    assert rows[2].label_source == "merchant"


@pytest.mark.asyncio
@pytest.mark.parametrize("rule, message", [
    ({"conditions": {"amount": {"op": "gt", "value": "5"}}, "actions": {"category_id": "CAT"}},
     "needs a merchant"),
    ({"conditions": {"merchant_id": "MID"},
      "actions": {"split": [{"category_id": "CAT", "percent": 60},
                            {"category_id": "CAT2", "percent": 30}]}}, "add up to 90%"),
    ({"conditions": {"merchant_id": "MID", "direction": "out"}, "actions": {"category_id": "SALARY"}},
     "for money coming in"),
])
async def test_invalid_rules_are_refused(client, live: AsyncSession, rule, message) -> None:
    # Arrange
    rows = await _cafe(live)
    ids = {"MID": rows[0].merchant_id, "CAT": await _cat(live, "household"),
           "CAT2": await _cat(live, "groceries"), "SALARY": await _cat(live, "salary")}

    def fill(v):
        if isinstance(v, dict):
            return {k: fill(x) for k, x in v.items()}
        if isinstance(v, list):
            return [fill(x) for x in v]
        return ids.get(v, v) if isinstance(v, str) else v

    # Act
    resp = await client.post("/api/labelling/rules/preview", json=fill(rule))

    # Assert
    assert resp.status_code == 422
    assert message in resp.json()["detail"]


@pytest.mark.asyncio
async def test_options_name_accounts_and_pots(client, live: AsyncSession) -> None:
    # Arrange
    await _cafe(live)

    # Act
    body = (await client.get("/api/labelling/options")).json()

    # Assert
    assert {"key": "pdf:amex", "name": "Amex statements"} in body["accounts"]
    assert [p["name"] for p in body["pots"]] == ["Food", "Home", "Everything else"]


# --- merchants -----------------------------------------------------------------


@pytest.mark.asyncio
async def test_merchants_list_shows_usual_category_and_use(client, live: AsyncSession) -> None:
    # Arrange
    await _cafe(live)

    # Act
    body = (await client.get("/api/labelling/merchants")).json()

    # Assert
    cafe = next(m for m in body if m["name"] == "Corner Cafe")
    assert (cafe["out_category"], cafe["payments"], cafe["total"]) == ("Coffee & snacks", 3, "139.00")


@pytest.mark.asyncio
async def test_setting_and_clearing_a_usual_category(client, live: AsyncSession) -> None:
    # Arrange: a merchant nobody has labelled
    (bread,) = await _add(live, [(date(2026, 11, 5), "BREAD CO LONDON", "3.50")])
    groceries = await _cat(live, "groceries")

    # Act
    set_resp = await client.patch(f"/api/labelling/merchants/{bread.merchant_id}",
                                  json={"out_category_id": groceries})
    await live.refresh(bread)
    after_set = (bread.label_state, bread.category_id)
    clear_resp = await client.patch(f"/api/labelling/merchants/{bread.merchant_id}",
                                    json={"out_category_id": None})
    await live.refresh(bread)

    # Assert
    assert set_resp.status_code == 200, set_resp.text
    assert after_set == ("confirmed", groceries)
    assert clear_resp.json()["out_category"] is None
    assert bread.label_state != "confirmed"


@pytest.mark.asyncio
async def test_merge_moves_payments_and_catches_new_ones(client, live: AsyncSession) -> None:
    # Arrange: one bakery under two names
    a, b = await _add(live, [(date(2026, 11, 5), "BREAD CO LONDON", "3.50"),
                             (date(2026, 11, 6), "BREADCO KINGS CROSS LONDON", "4.50")])
    keep, other = a.merchant_id, b.merchant_id
    assert keep != other

    # Act: merge, then a new payment under the merged name arrives
    resp = await client.post(f"/api/labelling/merchants/{keep}/merge", json={"merge_ids": [other]})
    (c,) = await _add(live, [(date(2026, 11, 7), "BREADCO KINGS CROSS LONDON", "2.00")])
    await live.refresh(b)
    detail = (await client.get(f"/api/labelling/merchants/{keep}")).json()

    # Assert
    assert resp.json() == {"moved": 1}
    assert b.merchant_id == keep and c.merchant_id == keep
    assert detail["payments"] == 3
    assert [m["id"] for m in detail["merged"]] == [other]
    names = [m["id"] for m in (await client.get("/api/labelling/merchants")).json()]
    assert other not in names


@pytest.mark.asyncio
async def test_merging_a_list_merchant_redirects_list_matches(client, live: AsyncSession) -> None:
    # Arrange: a supermarket on the UK list, merged into your own merchant
    mine, listed = await _add(live, [(date(2026, 11, 5), "MY LOCAL GROCER LONDON", "9.00"),
                                     (date(2026, 11, 6), "TESCO STORES 6077 LONDON", "12.00")])
    tesco = await live.get(Merchant, listed.merchant_id)
    assert tesco.list_id == "tesco"

    # Act
    await client.post(f"/api/labelling/merchants/{mine.merchant_id}/merge",
                      json={"merge_ids": [listed.merchant_id]})
    (new,) = await _add(live, [(date(2026, 11, 8), "TESCO EXPRESS 1234 LONDON", "5.00")])

    # Assert: the list match lands on the merchant you kept
    assert new.merchant_id == mine.merchant_id


@pytest.mark.asyncio
async def test_unmerge_brings_the_merchant_back(client, live: AsyncSession) -> None:
    # Arrange
    a, b = await _add(live, [(date(2026, 11, 5), "BREAD CO LONDON", "3.50"),
                             (date(2026, 11, 6), "BREADCO KINGS CROSS LONDON", "4.50")])
    other = b.merchant_id
    await client.post(f"/api/labelling/merchants/{a.merchant_id}/merge", json={"merge_ids": [other]})

    # Act
    resp = await client.post(f"/api/labelling/merchants/{other}/unmerge")
    await live.refresh(b)

    # Assert
    assert resp.status_code == 200, resp.text
    assert b.merchant_id == other
    assert resp.json()["payments"] == 1


@pytest.mark.asyncio
async def test_merge_refuses_a_business_and_a_person(client, live: AsyncSession) -> None:
    # Arrange
    (shop,) = await _add(live, [(date(2026, 11, 5), "BREAD CO LONDON", "3.50")])
    person = Merchant(key="p:A FLATMATE", display_name="A Flatmate", is_payee=True)
    live.add(person)
    await live.commit()

    # Act
    resp = await client.post(f"/api/labelling/merchants/{shop.merchant_id}/merge",
                             json={"merge_ids": [person.id]})

    # Assert
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_suggested_merges_and_dismissing_them(client, live: AsyncSession) -> None:
    # Arrange: the same name written two ways
    a, b = await _add(live, [(date(2026, 11, 5), "BREAD CO LONDON", "3.50"),
                             (date(2026, 11, 6), "BREAD-CO LONDON", "4.50")])

    # Act
    before = (await client.get("/api/labelling/merchants/suggested-merges")).json()
    await client.post("/api/labelling/merchants/suggested-merges/dismiss",
                      json={"ids": [a.merchant_id, b.merchant_id]})
    after = (await client.get("/api/labelling/merchants/suggested-merges")).json()

    # Assert
    assert [sorted(m["id"] for m in s["merchants"]) for s in before] == [
        sorted([a.merchant_id, b.merchant_id])]
    assert after == []


@pytest.mark.asyncio
async def test_variants_of_one_brand_are_not_suggested_as_merges(client, live: AsyncSession) -> None:
    # Arrange: a supermarket and its petrol stations, deliberately separate on the list
    shop, fuel = await _add(live, [(date(2026, 11, 5), "TESCO STORES 6077 LONDON", "12.00"),
                                   (date(2026, 11, 6), "TESCO PFS 1234 LONDON", "40.00")])
    ids = {(await live.get(Merchant, t.merchant_id)).list_id for t in (shop, fuel)}
    assert ids == {"tesco", "tesco/1"}

    # Act
    body = (await client.get("/api/labelling/merchants/suggested-merges")).json()

    # Assert
    assert body == []
