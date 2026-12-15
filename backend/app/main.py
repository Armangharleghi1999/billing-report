import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from sqlalchemy import func as sa_func, select, text

from app.config import settings
from app.database import async_session, engine
from app.models import Base
from app.models.category_name import CategoryName
from app.routers import (
    analytics,
    auth,
    budgets,
    categories,
    ingest,
    labelling,
    labelling_merchants,
    labelling_rules,
    merchant_notes,
    phone,
    phone_dashboard,
    pot_admin,
    transactions,
)
from app.labelling.categories import ensure_categories
from app.labelling.live import live_since, switch_if_needed
from app.services import changes
from app.services.scheduler import run_scheduler
from app.services.schema_upgrade import upgrade_schema

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    # Ensure data directory exists
    db_path = settings.db_path
    db_path.parent.mkdir(parents=True, exist_ok=True)

    # Create tables if they don't exist (dev convenience; use Alembic in prod)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # Add live-sync columns to a transactions table created before them
        await conn.run_sync(upgrade_schema)

    async with async_session() as session:
        live = await live_since(session)

    # Before switch-over only: the old category names, so the switch-over can
    # map them (and make your own categories for names it doesn't know).
    async with async_session() as session:
        count_result = await session.execute(
            select(sa_func.count()).select_from(CategoryName)
        )
        if not live and count_result.scalar() == 0:
            cats_result = await session.execute(
                text(
                    "SELECT DISTINCT category FROM categorization_rules"
                    " UNION SELECT DISTINCT category FROM transactions"
                    " ORDER BY category"
                )
            )
            for (name,) in cats_result.all():
                if name:
                    session.add(CategoryName(name=name))
            await session.commit()
            logger.info("Seeded category_names table")

    # Rules v2: the shipped categories (and custom ones for old names), then
    # the one-off switch-over, which backs the database up first.
    async with async_session() as session:
        if await ensure_categories(session):
            await session.commit()
            logger.info("Added categories for rules v2")
    async with async_session() as session:
        await switch_if_needed(session, db_path)

    # Pull from Lunch Flow on a timer (no-op until LUNCHFLOW_API_KEY is set)
    stop = asyncio.Event()
    sync_task = (
        asyncio.create_task(run_scheduler(stop)) if settings.SYNC_ENABLED else None
    )

    yield

    stop.set()
    if sync_task is not None:
        try:
            await asyncio.wait_for(sync_task, timeout=10)
        except asyncio.TimeoutError:
            sync_task.cancel()


app = FastAPI(
    title="Spending Visualiser",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_WRITES = {"POST", "PUT", "PATCH", "DELETE"}


@app.middleware("http")
async def note_changes(request: Request, call_next):
    """Any successful write moves the version open web pages watch."""
    response = await call_next(request)
    if (
        request.method in _WRITES
        and request.url.path.startswith("/api/")
        and response.status_code < 400
    ):
        changes.bump()
    return response


app.include_router(budgets.router)
app.include_router(categories.router)
app.include_router(ingest.router)
app.include_router(transactions.router)
app.include_router(labelling.router)
app.include_router(labelling_rules.router)
app.include_router(labelling_merchants.router)
app.include_router(analytics.router)
app.include_router(merchant_notes.router)
app.include_router(auth.router)
app.include_router(phone.router)
app.include_router(phone_dashboard.router)
app.include_router(pot_admin.router)


@app.get("/api/changes")
async def get_changes() -> dict:
    """The data version: web pages poll it and reload when it moves."""
    return {"version": changes.current()}


@app.get("/api/health")
async def health() -> dict:
    return {"status": "ok"}


# Serve the built web app (frontend/dist) from the same origin, so the
# container alone gives you the UI at http://localhost:8000. In development
# use the Vite dev server instead (npm run dev, port 5173).
WEB_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"


def serve_web_app(app: FastAPI, dist: Path) -> None:
    """Serve files from dist, and the app shell for any other page.

    This is a 404 handler, not a catch-all route: a catch-all would match
    /api/budgets before FastAPI could redirect it to its /api/budgets/ route.
    """
    from fastapi.exception_handlers import http_exception_handler
    from fastapi.responses import FileResponse
    from fastapi.staticfiles import StaticFiles
    from starlette.exceptions import HTTPException as StarletteHTTPException
    from starlette.requests import Request

    app.mount("/assets", StaticFiles(directory=dist / "assets", check_dir=False), name="assets")
    root = dist.resolve()

    @app.exception_handler(StarletteHTTPException)
    async def web_app_or_error(request: Request, exc: StarletteHTTPException):
        path = request.url.path.lstrip("/")
        is_api = path == "api" or path.startswith("api/")
        if exc.status_code != 404 or request.method != "GET" or is_api:
            return await http_exception_handler(request, exc)
        candidate = (root / path).resolve()
        if path and candidate.is_file() and root in candidate.parents:
            return FileResponse(candidate)
        # Client-side routes (/pots/3, /to-sort) all load the app shell.
        return FileResponse(root / "index.html")

if (WEB_DIST / "index.html").is_file():
    serve_web_app(app, WEB_DIST)
