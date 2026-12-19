"""Keep what people search for out of the access log: log the page, not the question."""

from __future__ import annotations

import logging


class WithoutQueries(logging.Filter):
    """uvicorn logs `GET /api/transactions?search=...`; this drops everything after the ?."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple) and len(record.args) == 5:
            client, method, path, version, status = record.args
            record.args = (client, method, str(path).partition("?")[0], version, status)
        return True


def keep_queries_out() -> None:
    log = logging.getLogger("uvicorn.access")
    if not any(isinstance(f, WithoutQueries) for f in log.filters):
        log.addFilter(WithoutQueries())
