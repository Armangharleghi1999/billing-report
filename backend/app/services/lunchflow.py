"""Client for the Lunch Flow personal API.

Docs: https://www.lunchflow.app/docs/api/personal-api-overview
Auth is an `x-api-key` header. Lunch Flow refreshes from the bank roughly
once a day, so polling it more often only picks up its latest copy.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any, Protocol

import httpx

from app.config import settings


class LunchFlowError(RuntimeError):
    def __init__(self, message: str, refused: bool = False) -> None:
        super().__init__(message)
        self.refused = refused  # the key was turned away


@dataclass(frozen=True)
class ProviderAccount:
    id: str
    name: str
    institution: str | None
    currency: str
    status: str | None


@dataclass(frozen=True)
class ProviderTransaction:
    id: str
    date: date
    amount: Decimal  # always positive
    is_credit: bool  # money in
    currency: str
    description: str
    merchant: str | None
    pending: bool


class AccountDataProvider(Protocol):
    """What the sync service needs from an aggregator. Lets us swap providers."""

    name: str

    async def list_accounts(self) -> list[ProviderAccount]: ...

    async def get_transactions(
        self, account_id: str, date_from: date, date_to: date
    ) -> list[ProviderTransaction]: ...

    async def get_balance(self, account_id: str) -> Decimal | None: ...


def _to_decimal(value: Any) -> Decimal:
    try:
        return Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise LunchFlowError(f"Unexpected amount {value!r}") from exc


def parse_transaction(
    item: dict[str, Any], outflow_negative: bool = True
) -> ProviderTransaction:
    """Turn one Lunch Flow transaction object into a ProviderTransaction."""
    signed = _to_decimal(item.get("amount", 0))
    is_outflow = signed < 0 if outflow_negative else signed > 0
    merchant = (item.get("merchant") or "").strip() or None
    description = (item.get("description") or "").strip() or merchant or "Unknown"
    # For bank transfers Lunch Flow puts the payer in `description` and the
    # payment reference in `merchant` ("From J SMITH" + "RENT AND BILLS").
    # Join them the way Chase statements do ("From J SMITH - RENT AND BILLS")
    # so categorisation and income rules can see the reference.
    if (
        merchant
        and re.match(r"(from|to) ", description, re.IGNORECASE)
        and merchant.upper() not in description.upper()
    ):
        description = f"{description} - {merchant}"
    raw_date = str(item.get("date") or "")[:10]
    try:
        txn_date = date.fromisoformat(raw_date)
    except ValueError as exc:
        raise LunchFlowError(f"Unexpected date {item.get('date')!r}") from exc
    return ProviderTransaction(
        id=str(item["id"]),
        date=txn_date,
        amount=abs(signed),
        is_credit=not is_outflow and signed != 0,
        currency=(item.get("currency") or "GBP").upper(),
        description=description,
        merchant=merchant,
        pending=bool(item.get("isPending", False)),
    )


class LunchFlowClient:
    name = "lunchflow"

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str | None = None,
        outflow_negative: bool | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._api_key = api_key if api_key is not None else settings.LUNCHFLOW_API_KEY
        if not self._api_key:
            raise LunchFlowError("There is no Lunch Flow key")
        self._base_url = (base_url or settings.LUNCHFLOW_BASE_URL).rstrip("/")
        self._outflow_negative = (
            settings.LUNCHFLOW_OUTFLOW_NEGATIVE
            if outflow_negative is None
            else outflow_negative
        )
        self._transport = transport

    async def _get(self, path: str, params: dict[str, str] | None = None) -> Any:
        async with httpx.AsyncClient(
            base_url=self._base_url,
            headers={"x-api-key": self._api_key, "accept": "application/json"},
            timeout=30.0,
            transport=self._transport,
        ) as client:
            resp = await client.get(path, params=params)
        if resp.status_code >= 400:
            # Never echo the key; Lunch Flow returns {"error", "message"}.
            try:
                body = resp.json()
                detail = f"{body.get('error')}: {body.get('message')}"
            except ValueError:
                detail = resp.text[:200]
            raise LunchFlowError(
                f"Lunch Flow {path} returned {resp.status_code} ({detail})",
                refused=resp.status_code in (401, 403),
            )
        data = resp.json()
        # Lunch Flow answers a wrong host with 200 and {"redirect", "status"}
        # in the body; reading that as "no accounts" would hide the problem.
        if isinstance(data, dict) and "redirect" in data and "status" in data:
            raise LunchFlowError(
                f"Lunch Flow redirected {path} to {data['redirect']}: "
                "set LUNCHFLOW_BASE_URL to that host"
            )
        return data

    async def list_accounts(self) -> list[ProviderAccount]:
        data = await self._get("/accounts")
        return [
            ProviderAccount(
                id=str(a["id"]),
                name=a.get("name") or "Account",
                institution=a.get("institution_name"),
                currency=(a.get("currency") or "GBP").upper(),
                status=a.get("status"),
            )
            for a in data.get("accounts", [])
        ]

    async def get_transactions(
        self, account_id: str, date_from: date, date_to: date
    ) -> list[ProviderTransaction]:
        data = await self._get(
            f"/accounts/{account_id}/transactions",
            params={
                "include_pending": "true",
                "from": date_from.isoformat(),
                "to": date_to.isoformat(),
            },
        )
        return [
            parse_transaction(t, self._outflow_negative)
            for t in data.get("transactions", [])
        ]

    async def get_balance(self, account_id: str) -> Decimal | None:
        data = await self._get(f"/accounts/{account_id}/balance")
        bal = (data or {}).get("balance") or {}
        if bal.get("amount") is None:
            return None
        return _to_decimal(bal["amount"])
