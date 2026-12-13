"""Every list of categories you pick from comes A-Z (case ignored)."""

from __future__ import annotations

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.category import Category
from tests.test_labelling_editor import live  # noqa: F401  (fixture)
from tests.test_pot_items import _headers


def _is_a_to_z(names: list[str]) -> bool:
    return names == sorted(names, key=str.lower)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "path",
    ["/api/categories", "/api/categories/full", "/api/app/categories", "/api/budgets/categories"],
)
async def test_categories_are_listed_alphabetically(
    client, live: AsyncSession, path: str
) -> None:
    # Arrange: a new category that sorts first by name but last by seed order,
    # written in lower case
    live.add(Category(key="aardvark_club", name="aardvark club", kind="spend", sort_order=999))
    await live.commit()
    headers = await _headers(live)

    # Act
    resp = await client.get(path, headers=headers)

    # Assert
    assert resp.status_code == 200, resp.text
    names = [c if isinstance(c, str) else c["name"] for c in resp.json()]
    assert names[0] == "aardvark club"
    assert _is_a_to_z(names), names
