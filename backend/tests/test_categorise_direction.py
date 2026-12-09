"""Rules for money coming in must not categorise your own purchases."""

from __future__ import annotations

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.categorization_rule import CategorizationRule
from app.services import categoriser


@pytest.fixture
async def rules(db_session: AsyncSession) -> None:
    db_session.add_all([
        # A friend paying you back for KFC, and a KFC purchase of your own
        CategorizationRule(pattern="KFC", category="Money From Friends", priority=500, enabled=True),
        CategorizationRule(pattern="KFC", category="Takeaway", priority=100, enabled=True),
        CategorizationRule(pattern="SALARY", category="Income", priority=500, enabled=True),
    ])
    await db_session.commit()
    await categoriser.reload_rules(db_session)


@pytest.mark.asyncio
async def test_purchase_skips_money_from_friends_rule(rules: None) -> None:
    # Act
    category, _ = categoriser.categorise("KFC - BARKING | KFC - Barking, London", is_credit=False)

    # Assert
    assert category == "Takeaway"


@pytest.mark.asyncio
async def test_money_in_still_matches_money_from_friends_rule(rules: None) -> None:
    # Act
    category, _ = categoriser.categorise("From Sam - KFC", is_credit=True)

    # Assert
    assert category == "Money From Friends"


@pytest.mark.asyncio
async def test_purchase_is_never_income(rules: None) -> None:
    # Act: a payment out that happens to mention salary
    category, _ = categoriser.categorise("SALARY SACRIFICE CYCLE SCHEME", is_credit=False)

    # Assert
    assert category == categoriser.DEFAULT_CATEGORY
