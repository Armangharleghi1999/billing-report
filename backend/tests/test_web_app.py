"""The built web app is served by the API container next to /api."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi import APIRouter, FastAPI
from httpx import ASGITransport, AsyncClient

from app.main import serve_web_app


@pytest.fixture
def dist(tmp_path: Path) -> Path:
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<html>app shell</html>")
    (tmp_path / "favicon.svg").write_text("<svg/>")
    return tmp_path


@pytest.fixture
async def client(dist: Path):
    app = FastAPI()
    router = APIRouter(prefix="/api/budgets")

    @router.get("/")
    async def list_budgets() -> list[str]:
        return ["groceries"]

    app.include_router(router)
    serve_web_app(app, dist)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


@pytest.mark.asyncio
async def test_api_route_is_reached_without_its_trailing_slash(client: AsyncClient) -> None:
    # Arrange: the route is /api/budgets/ and the web app calls /api/budgets
    # Act
    res = await client.get("/api/budgets", follow_redirects=True)

    # Assert
    assert res.status_code == 200
    assert res.json() == ["groceries"]


@pytest.mark.asyncio
async def test_client_side_page_loads_the_app_shell(client: AsyncClient) -> None:
    # Act
    res = await client.get("/pots/3")

    # Assert
    assert res.status_code == 200
    assert "app shell" in res.text


@pytest.mark.asyncio
async def test_file_in_dist_is_served(client: AsyncClient) -> None:
    # Act
    res = await client.get("/favicon.svg")

    # Assert
    assert res.text == "<svg/>"


@pytest.mark.asyncio
async def test_unknown_api_path_is_a_404_not_the_app(client: AsyncClient) -> None:
    # Act
    res = await client.get("/api/nothing-here")

    # Assert
    assert res.status_code == 404
    assert "app shell" not in res.text
