from datetime import date, datetime
from zoneinfo import ZoneInfo

from app.config import settings


def local_now() -> datetime:
    """Naive local wall-clock time (the DB stores naive datetimes)."""
    return datetime.now(ZoneInfo(settings.TIMEZONE)).replace(tzinfo=None)


def local_today() -> date:
    return local_now().date()


def to_local_naive(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt
    return dt.astimezone(ZoneInfo(settings.TIMEZONE)).replace(tzinfo=None)
