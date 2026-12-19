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


@pytest.mark.asyncio
async def test_pages_are_checked_for_a_new_version_and_built_files_are_kept(
    client: AsyncClient, dist: Path
) -> None:
    # Arrange: built files have their contents' hash in the name; the rest keep their names
    (dist / "assets" / "app-1a2b.js").write_text("1")
    (dist / "sw.js").write_text("1")
    (dist / "manifest.webmanifest").write_text("{}")

    # Act
    kept = {path: (await client.get(path)).headers.get("cache-control")
            for path in ("/pots", "/sw.js", "/manifest.webmanifest", "/assets/app-1a2b.js")}
    manifest = await client.get("/manifest.webmanifest")

    # Assert
    assert kept == {"/pots": "no-cache", "/sw.js": "no-cache", "/manifest.webmanifest": "no-cache",
                    "/assets/app-1a2b.js": "public, max-age=31536000, immutable"}
    assert manifest.headers["content-type"].startswith("application/manifest+json")


@pytest.mark.asyncio
async def test_pages_may_only_load_pots_own_files() -> None:
    # Arrange
    from app.main import app as pots_app

    # Act
    async with AsyncClient(transport=ASGITransport(app=pots_app), base_url="http://test") as c:
        answer = await c.get("/api/health")

    # Assert: nothing from another website runs, frames it, or learns its addresses
    policy = answer.headers["content-security-policy"]
    assert "default-src 'self'" in policy and "frame-ancestors 'none'" in policy
    assert "script-src" not in policy  # so scripts follow default-src, with no exceptions
    assert answer.headers["x-content-type-options"] == "nosniff"
    assert answer.headers["referrer-policy"] == "same-origin"
