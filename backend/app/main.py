import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.accounts.context import current_account
from app.accounts.databases import close_databases, get_databases
from app.accounts.models import Account
from app.accounts.setup import open_all
from app.config import settings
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
from app.services import changes
from app.services.scheduler import run_scheduler


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    dbs = get_databases()
    await open_all(dbs)

    # Pull from Lunch Flow on a timer (no-op until LUNCHFLOW_API_KEY is set)
    stop = asyncio.Event()
    sync_task = (
        asyncio.create_task(run_scheduler(stop, dbs)) if settings.SYNC_ENABLED else None
    )

    yield

    stop.set()
    if sync_task is not None:
        try:
            await asyncio.wait_for(sync_task, timeout=10)
        except asyncio.TimeoutError:
            sync_task.cancel()
    await close_databases()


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
    """Any successful write moves the version the account's open web pages watch."""
    response = await call_next(request)
    account_id = getattr(request.state, "account_id", None)
    if (
        account_id is not None
        and request.method in _WRITES
        and request.url.path.startswith("/api/")
        and response.status_code < 400
    ):
        changes.bump(account_id)
    return response


# Everything here reads or changes one account's data, so it needs an account.
for module in (
    budgets,
    categories,
    ingest,
    transactions,
    labelling,
    labelling_rules,
    labelling_merchants,
    analytics,
    merchant_notes,
    phone,
    phone_dashboard,
    pot_admin,
):
    app.include_router(module.router, dependencies=[Depends(current_account)])
app.include_router(auth.router)


@app.get("/api/changes")
async def get_changes(account: Account = Depends(current_account)) -> dict:
    """The account's data version: web pages poll it and reload when it moves."""
    return {"version": changes.current(account.id)}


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
