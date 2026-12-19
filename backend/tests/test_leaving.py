"""Downloading everything in an account, and deleting it for good."""

from __future__ import annotations

import csv
import io
import re
import sqlite3
import zipfile
from decimal import Decimal
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select

from app.accounts.databases import AccountGone, Databases
from app.accounts.models import Account, Invite, Passkey, Person, PhoneToken, SignIn
from app.models.statement import Statement
from app.models.transaction import Transaction
from app.services import bank_connection
from app.services.scheduler import sync_every_account
from tests.conftest import sign_in_as
from tests.test_account_databases import two  # noqa: F401  (fixture)
from tests.test_account_page import browsers  # noqa: F401  (fixture)
from tests.test_live_pots import TODAY, frozen_clock  # noqa: F401  (autouse)

DELETE = {"confirm": "delete"}


async def _delete(browser: AsyncClient, body: dict = DELETE):
    return await browser.request("DELETE", "/api/account", json=body)


def _unzip(content: bytes, folder: Path) -> tuple[sqlite3.Connection, list[dict[str, str]]]:
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        assert sorted(z.namelist()) == ["payments.csv", "pots.db"]
        z.extract("pots.db", folder)
        rows = list(csv.DictReader(io.StringIO(z.read("payments.csv").decode("utf-8-sig"))))
    return sqlite3.connect(folder / "pots.db"), rows


# --- downloading ---------------------------------------------------------------------


@pytest.mark.asyncio
async def test_the_download_has_every_payment_of_that_account_and_no_others(
    browsers, two, tmp_path: Path  # noqa: F811
) -> None:
    # Act
    alexs = await browsers["Alex"].get("/api/account/export")
    sams = await browsers["Sam"].get("/api/account/export")

    # Assert
    (tmp_path / "a").mkdir()
    (tmp_path / "s").mkdir()
    db, rows = _unzip(alexs.content, tmp_path / "a")
    sam_db, sam_rows = _unzip(sams.content, tmp_path / "s")
    assert alexs.headers["content-type"] == "application/zip"
    assert re.search(r"pots-\d{4}-\d\d-\d\d\.zip", alexs.headers["content-disposition"])
    assert rows == [{"Date": str(TODAY), "Payee": "ALEXS SECRET SHOP", "Amount": "-12.34",
                     "Currency": rows[0]["Currency"], "Category": "", "Pot": "Everything else",
                     "From": "a.pdf", "Status": "booked"}]
    assert db.execute("select count(*) from transactions").fetchone() == (1,)
    assert sam_rows == [] and sam_db.execute("select count(*) from transactions").fetchone() == (0,)
    assert b"ALEXS" not in sams.content
    db.close()
    sam_db.close()


@pytest.mark.asyncio
async def test_the_download_leaves_out_the_bank_key_and_runs_no_formulas(
    browsers, two, tmp_path: Path  # noqa: F811
) -> None:
    # Arrange: money in, from a payee that a spreadsheet would run as a formula
    dbs, alex, _ = two
    async with dbs.session(alex) as session:
        await bank_connection.save_key(session, "alex-key-1234567890")
        statement_id = await session.scalar(select(Statement.id))
        session.add(Transaction(statement_id=statement_id, date=TODAY, is_credit=True,
                                description='=HYPERLINK("http://bad")', amount=Decimal("5")))
        await session.commit()

    # Act
    answer = await browsers["Alex"].get("/api/account/export")

    # Assert
    db, rows = _unzip(answer.content, tmp_path)
    assert db.execute("select count(*) from app_settings where key like 'bank%'").fetchone() == (0,)
    assert b"gAAAA" not in (tmp_path / "pots.db").read_bytes()  # not in its empty space either
    assert [(r["Payee"], r["Amount"]) for r in rows if r["Payee"][0] == "'"] == [
        ("'=HYPERLINK(\"http://bad\")", "5.00")]
    db.close()


# --- deleting ------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_deleting_an_account_removes_its_file_and_everything_that_opens_it(
    browsers, two  # noqa: F811
) -> None:
    # Arrange
    dbs, alex, sam = two
    token = (await browsers["Sam"].post("/api/account/phones", json={"name": "P"})).json()["token"]
    await browsers["Sam"].post("/api/account/invites")
    extra = dbs.folder_of(sam) / "backups" / "old.db"
    extra.parent.mkdir(parents=True)
    extra.write_text("an old copy")

    # Act
    unsure = await _delete(browsers["Sam"], {"confirm": "yes"})
    answer = await _delete(browsers["Sam"])

    # Assert: Sam's and Robin's ways in are gone, and Alex notices nothing
    assert (unsure.status_code, answer.status_code) == (422, 204)
    assert not dbs.file_of(sam).exists() and not dbs.folder_of(sam).exists()
    async with dbs.sign_in() as s:
        for table in (PhoneToken, Invite, Person, SignIn, Passkey):
            where = table.person_id == "sam" if table is Passkey else table.account_id == "sam"
            assert await s.scalar(select(func.count()).select_from(table).where(where)) == 0
    for name in ("Sam", "Robin"):
        assert (await browsers[name].get("/api/app/pots")).status_code == 401
    browsers["Sam"].cookies.clear()
    by_phone = await browsers["Sam"].get(
        "/api/app/pots", headers={"Authorization": f"Bearer {token}"})
    assert by_phone.status_code == 401
    assert (await browsers["Alex"].get("/api/app/pots")).status_code == 200
    assert dbs.file_of(alex).exists()


@pytest.mark.asyncio
async def test_a_sync_under_way_cant_bring_a_deleted_file_back(browsers, two) -> None:  # noqa: F811
    # Arrange: the timer read the list of accounts just before
    dbs, _, sam = two
    before = await dbs.accounts()
    dbs.accounts = lambda: _later(before)  # type: ignore[method-assign]

    # Act
    await _delete(browsers["Sam"])
    await sync_every_account(dbs)

    # Assert
    assert not dbs.file_of(sam).exists()
    with pytest.raises(AccountGone):
        dbs.session(sam)


async def _later(accounts: list[Account]) -> list[Account]:
    return accounts


@pytest.mark.asyncio
async def test_the_owner_cant_leave_while_others_depend_on_the_server(
    browsers, two  # noqa: F811
) -> None:
    # Arrange: Jo shares Alex's pots
    dbs, alex, _ = two
    transport = browsers["Alex"]._transport
    async with AsyncClient(transport=transport, base_url="http://test") as jo:
        await sign_in_as(dbs, jo, alex.id, "Jo", is_owner=False)

        # Act
        owner = await _delete(browsers["Alex"])
        sharer = await _delete(jo)

    # Assert
    assert (owner.status_code, sharer.status_code) == (409, 403)
    assert dbs.file_of(alex).exists()


@pytest.mark.asyncio
async def test_when_the_last_account_goes_pots_starts_afresh_with_a_new_link(
    browsers, two, capsys: pytest.CaptureFixture[str]  # noqa: F811
) -> None:
    # Arrange
    dbs, alex, _ = two
    await _delete(browsers["Sam"])

    # Act
    answer = await _delete(browsers["Alex"])

    # Assert
    [fresh] = await dbs.accounts()
    assert answer.status_code == 204 and fresh.id != alex.id
    assert "/join#" in capsys.readouterr().out
    async with dbs.session(fresh) as session:
        assert await session.scalar(select(func.count()).select_from(Transaction)) == 0


@pytest.mark.asyncio
async def test_deleting_the_first_account_keeps_the_rest_of_the_data_folder(
    tmp_path: Path
) -> None:
    # Arrange: it uses the file from before accounts, beside everyone else's
    from app.accounts.removal import remove_account
    from app.accounts.setup import ensure_first_account

    dbs = Databases(tmp_path / "spending.db")
    await ensure_first_account(dbs)
    [first] = await dbs.accounts()
    backups = tmp_path / "backups"
    backups.mkdir()
    (backups / "spending-before-rules-v2-1.db").write_text("made by Pots")
    (backups / "mine.db").write_text("made by the person who runs it")

    # Act
    await remove_account(dbs, first)

    # Assert
    [fresh] = await dbs.accounts()
    assert fresh.id != first.id
    assert [p.name for p in backups.iterdir()] == ["mine.db"]
    assert (tmp_path / "sign-in.db").exists()
    await dbs.close()


@pytest.mark.asyncio
async def test_the_bank_key_in_env_doesnt_refill_a_deleted_account(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Arrange
    from app.accounts.removal import remove_account
    from app.accounts.setup import open_all
    from app.config import settings

    monkeypatch.setattr(settings, "LUNCHFLOW_API_KEY", "a-key-from-before")
    dbs = Databases(tmp_path / "spending.db")
    await open_all(dbs)

    # Act
    await remove_account(dbs, (await dbs.accounts())[0])

    # Assert
    [fresh] = await dbs.accounts()
    async with dbs.session(fresh) as session:
        assert await bank_connection.provider_for(session) is None
    await dbs.close()
