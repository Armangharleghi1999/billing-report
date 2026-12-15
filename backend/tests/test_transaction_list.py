"""The transaction list says where each payment came from and whether it is pending."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bank_account import BankAccount
from app.models.statement import Statement
from app.models.transaction import Transaction
from tests.labels import confirm_old_names


@pytest.mark.asyncio
async def test_transaction_list_names_each_payments_account_and_status(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    # Arrange: a Barclaycard statement line, and a pending payment synced from a bank account
    pdf = Statement(source="barclaycard", filename="b.pdf", file_hash="b")
    live = Statement(source="lunchflow", filename="Live sync", file_hash="l")
    db_session.add_all([pdf, live])
    await db_session.flush()
    account = BankAccount(provider="lunchflow", provider_account_id="1", name="Current account",
                          institution="Chase", statement_id=live.id)
    db_session.add(account)
    await db_session.flush()
    db_session.add_all([
        Transaction(statement_id=pdf.id, date=date(2026, 9, 3), description="BOOK SHOP",
                    merchant="BOOK SHOP", amount=Decimal("12.00"), category="Shopping",
                    is_credit=False),
        Transaction(statement_id=live.id, account_id=account.id, provider_txn_id="p1",
                    status="pending", date=date(2026, 9, 4), description="CAFE",
                    merchant="CAFE", amount=Decimal("3.20"), category="Eating out",
                    is_credit=False),
    ])
    await db_session.commit()
    await confirm_old_names(db_session)

    # Act
    response = await client.get("/api/transactions", params={"sort_by": "date", "sort_order": "asc"})

    # Assert
    items = response.json()["items"]
    assert [(t["description"], t["account"], t["status"]) for t in items] == [
        ("BOOK SHOP", "Barclaycard", "booked"),
        ("CAFE", "Current account", "pending"),
    ]
