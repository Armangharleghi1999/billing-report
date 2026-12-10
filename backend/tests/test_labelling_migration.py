"""Migration and shadow run end to end, on a small made-up database (design §10-11)."""

from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import select

from app.labelling.categories import ensure_categories, load_category_index
from app.labelling.evaluate import evaluate, read_gold, sample_gold
from app.labelling.pipeline import load_rows
from app.labelling.shadow import shadow_run
from app.models.categorization_rule import CategorizationRule
from app.models.category import Category
from app.models.category_name import CategoryName
from app.models.income_rule import IncomeRule
from app.models.merchant import Merchant
from app.models.pot import Pot, PotCategory
from app.models.rule import Rule
from app.models.statement import Statement
from app.models.transaction import Transaction

START = date(2026, 3, 1)


async def _seed(session) -> dict[str, int]:
    chase = Statement(source="chase", filename="c.pdf", file_hash="c")
    amex = Statement(source="amex", filename="a.pdf", file_hash="a")
    session.add_all([chase, amex])
    bills = Pot(name="Rent & bills", monthly_budget=Decimal(900), sort_order=1)
    food = Pot(name="Food", monthly_budget=Decimal(300), sort_order=2)
    other = Pot(name="Everything else", monthly_budget=Decimal(200), sort_order=3,
                is_default=True)
    session.add_all([bills, food, other])
    await session.flush()
    session.add_all([
        PotCategory(pot_id=bills.id, category="Housing"),
        PotCategory(pot_id=food.id, category="Coffee & Snacks"),
        PotCategory(pot_id=food.id, category="Groceries"),
    ])
    for name in ("Coffee & Snacks", "Groceries", "Shopping", "Housing", "Other", "Savings",
                 "Money From Friends", "Pet Care"):
        session.add(CategoryName(name=name))
    session.add_all([
        CategorizationRule(pattern="BREAD CO", category="Coffee & Snacks", priority=30),
        CategorizationRule(pattern="COFFEE|CAF[EÉ]", category="Coffee & Snacks", priority=20),
        CategorizationRule(pattern="NEVERSEEN", category="Shopping", priority=10),
    ])
    session.add(IncomeRule(pattern="J SMITH.*(RENT|BILLS)", pot_id=bills.id))

    def txn(stmt, day, desc, amount, category, is_credit=False, source="rule"):
        return Transaction(statement_id=stmt.id, date=START + timedelta(days=day),
                           description=desc, amount=Decimal(amount), category=category,
                           category_source=source, is_credit=is_credit)

    session.add_all([
        txn(amex, 0, "SUMUP*BREAD CO LONDON", "3.20", "Coffee & Snacks"),
        txn(amex, 1, "BREAD CO BAKERY LONDON", "4.10", "Coffee & Snacks"),
        txn(amex, 2, "BIGBOX MARKET LONDON", "20.00", "Groceries"),
        txn(amex, 3, "BIGBOX MARKET LONDON", "22.00", "Groceries"),
        txn(amex, 4, "BIGBOX MARKET LONDON", "18.00", "Groceries"),
        txn(amex, 5, "AMAZON.CO.UK*AB12CD34E AMAZON.CO.UK", "30.00", "Shopping"),
        txn(amex, 6, "AMAZON.CO.UK*ZZ99YY88X AMAZON.CO.UK", "12.00", "Shopping"),
        txn(amex, 7, "CORNER CAFE LONDON", "2.50", "Coffee & Snacks"),
        txn(amex, 8, "ODD SHOP LONDON", "9.00", "Other"),
        txn(chase, 9, "From J SMITH - RENT", "500.00", "Housing", is_credit=True),
        txn(chase, 10, "From J SMITH - DINNER", "25.00", "Money From Friends", is_credit=True),
        txn(chase, 11, "Round up", "0.40", "Savings"),
        txn(amex, 12, "GIFT SHOP LONDON", "15.00", "Pet Care", source="manual"),
    ])
    await session.commit()
    return {"bills": bills.id, "food": food.id, "other": other.id}


async def test_ensure_categories_is_idempotent_and_keeps_unknown_old_names(db_session) -> None:
    # Arrange
    db_session.add(CategoryName(name="Pet Care"))
    await db_session.flush()

    # Act
    first = await ensure_categories(db_session)
    second = await ensure_categories(db_session)
    cats = await load_category_index(db_session)

    # Assert
    assert first == 31 and second == 0  # 30 shipped + 1 custom
    assert cats.for_legacy("Dining Out").key == "eating_out"
    assert cats.for_legacy("Pet Care").key.startswith("custom-")


async def test_shadow_run_migrates_labels_and_reports(db_session, tmp_path) -> None:
    # Arrange
    pots = await _seed(db_session)

    # Act
    result = await shadow_run(db_session, tmp_path)
    await db_session.commit()

    # Assert: labels by description
    cats = await load_category_index(db_session)
    by_desc = {}
    for t in (await db_session.execute(select(Transaction))).scalars():
        by_desc.setdefault(t.description, t)

    def label(desc):
        t = by_desc[desc]
        shown = t.category_id if t.label_state == "confirmed" else t.suggested_category_id
        return t.label_state, t.label_source, cats.key(shown)

    # A plain-word rule became a merchant name with a confirmed default.
    assert label("SUMUP*BREAD CO LONDON") == ("confirmed", "merchant", "coffee_snacks")
    assert label("BREAD CO BAKERY LONDON") == ("confirmed", "merchant", "coffee_snacks")
    # History seeded a default: 3 payments, all Groceries.
    assert label("BIGBOX MARKET LONDON") == ("confirmed", "merchant", "groceries")
    # Amazon is always reviewed: suggested, never a default, even with agreeing history.
    assert label("AMAZON.CO.UK*AB12CD34E AMAZON.CO.UK") == ("suggested", "list", "shopping")
    # A keyword regex isn't converted; a one-off merchant stays unknown.
    assert label("CORNER CAFE LONDON")[0] == "unknown"
    assert label("ODD SHOP LONDON")[0] == "unknown"
    # Structural: round-ups are savings.
    assert label("Round up") == ("confirmed", "transfer", "savings")
    # Your manual label survives, mapped to its new category.
    assert label("GIFT SHOP LONDON")[:2] == ("confirmed", "manual")
    # "J SMITH.*(RENT|BILLS)" became payer + description rule -> Rent & bills pot.
    assert label("From J SMITH - RENT")[:2] == ("confirmed", "rule")
    rules = (await db_session.execute(select(Rule))).scalars().all()
    assert len(rules) == 1
    assert rules[0].conditions["text"] == {"op": "regex", "value": "(RENT|BILLS)"}
    assert rules[0].actions == {"pot_id": pots["bills"]}
    assert label("From J SMITH - DINNER") == ("suggested", "similar", "from_people")

    # The old labels the app reads are untouched.
    assert by_desc["CORNER CAFE LONDON"].category == "Coffee & Snacks"

    # The report says what changed and why.
    leftovers = {lo.pattern: lo for lo in result.migration.leftovers}
    assert leftovers["COFFEE|CAF[EÉ]"].reason == "uses regex features"
    assert leftovers["NEVERSEEN"].past_matches == 0
    pot_of = {d.row.txn.description: (d.old_pot, d.new_pot) for d in result.diffs}
    assert pot_of["From J SMITH - RENT"] == ("Rent & bills", "Rent & bills")
    assert pot_of["CORNER CAFE LONDON"] == ("Food", "Everything else [unconfirmed]")
    assert result.report_path.exists() and result.csv_path.exists()
    assert "Leftovers that need a decision" in result.report_path.read_text(encoding="utf-8")


async def test_second_shadow_run_does_not_migrate_again(db_session, tmp_path) -> None:
    await _seed(db_session)
    await shadow_run(db_session, None)
    merchants = len((await db_session.execute(select(Merchant))).scalars().all())

    again = await shadow_run(db_session, None)

    assert not again.migrated_now
    assert len((await db_session.execute(select(Merchant))).scalars().all()) == merchants
    assert again.migration.leftovers  # loaded back from the first run


async def test_gold_set_round_trip_scores_precision(db_session, tmp_path) -> None:
    # Arrange
    await _seed(db_session)
    await shadow_run(db_session, None)
    await db_session.commit()
    cats = await load_category_index(db_session)
    rows = await load_rows(db_session)
    path = tmp_path / "gold" / "gold-set.csv"

    # Act: sample, then "correct" the BigBox rows to Household by hand
    n = sample_gold(rows, cats, path, size=50)
    text = path.read_text(encoding="utf-8-sig").splitlines()
    fixed = [line[: line.rfind(",")] + ",Household" if "BIGBOX" in line else line for line in text]
    path.write_text("\n".join(fixed) + "\n", encoding="utf-8-sig")
    scores = evaluate(rows, cats, read_gold(path))

    # Assert
    assert n == len(rows)  # small database: everything is sampled
    assert scores.confirmed_checked > 0
    assert scores.pot_only == 1  # J Smith's rent: the rule sets the pot, not a category
    assert scores.confirmed_right == scores.confirmed_checked - 3
    assert {w[3] for w in scores.wrong} == {"Household"}
    assert (tmp_path / "gold" / "category-names.txt").exists()


async def test_categories_table_has_all_kinds(db_session) -> None:
    await ensure_categories(db_session)
    kinds = {c.kind for c in (await db_session.execute(select(Category))).scalars()}
    assert kinds == {"spend", "income", "salary", "internal"}
