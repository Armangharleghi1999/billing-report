import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse

from app.accounts.context import WRITES, current_account
from app.accounts.databases import close_databases, get_databases
from app.accounts.invites import first_start_link
from app.accounts.models import Account
from app.accounts.setup import open_all
from app.config import settings
from app.logs import keep_queries_out
from app.routers import (
    account,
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
    settings.check()
    keep_queries_out()
    dbs = get_databases()
    await open_all(dbs)
    if link := await first_start_link(dbs):
        # Printed, not logged, so it shows whatever the log level is.
        print("\nNobody can sign in to Pots yet. Open this link to set it up. "
              f"It works once, for 24 hours:\n\n  {link}\n", flush=True)

    # Pull each account's payments from its own bank connection, on a timer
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


@app.middleware("http")
async def only_from_pots(request: Request, call_next):
    """Refuse a write that another website sends with someone's cookie."""
    origin = request.headers.get("origin")
    if (
        request.method in WRITES
        and request.url.path.startswith("/api/")
        and origin is not None
        and origin.lower() != settings.public_origin
    ):
        return JSONResponse(
            {"detail": f"Open Pots at {settings.public_origin} to make changes"}, 403)
    return await call_next(request)


# Pages load only Pots' own files. Charts set styles as they draw.
_POLICY = (
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
    "font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; "
    "frame-ancestors 'none'"
)


@app.middleware("http")
async def safe_pages(request: Request, call_next):
    response = await call_next(request)
    # The API docs at /docs load their viewer from a CDN.
    if not request.url.path.startswith(("/docs", "/redoc")):
        response.headers["Content-Security-Policy"] = _POLICY
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    return response


@app.middleware("http")
async def note_changes(request: Request, call_next):
    """Any successful write moves the version the account's open web pages watch."""
    response = await call_next(request)
    account_id = getattr(request.state, "account_id", None)
    if (
        account_id is not None
        and request.method in WRITES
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
app.include_router(account.router)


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

    class BuiltFiles(StaticFiles):
        """Their names change with their contents, so a browser can keep them."""

        def file_response(self, *args, **kwargs):
            response = super().file_response(*args, **kwargs)
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            return response

    app.mount("/assets", BuiltFiles(directory=dist / "assets", check_dir=False), name="assets")
    root = dist.resolve()
    # The same names every version: always ask whether they changed.
    ask_first = {"Cache-Control": "no-cache"}

    @app.exception_handler(StarletteHTTPException)
    async def web_app_or_error(request: Request, exc: StarletteHTTPException):
        path = request.url.path.lstrip("/")
        is_api = path == "api" or path.startswith("api/")
        if exc.status_code != 404 or request.method != "GET" or is_api:
            return await http_exception_handler(request, exc)
        candidate = (root / path).resolve()
        if path and candidate.is_file() and root in candidate.parents:
            kind = "application/manifest+json" if candidate.suffix == ".webmanifest" else None
            return FileResponse(candidate, media_type=kind, headers=ask_first)
        # Client-side routes (/pots/3, /to-sort) all load the app shell.
        return FileResponse(root / "index.html", headers=ask_first)

if (WEB_DIST / "index.html").is_file():
    serve_web_app(app, WEB_DIST)
