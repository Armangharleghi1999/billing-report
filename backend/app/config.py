from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    APP_ENV: str = "development"
    SECRET_KEY: str = "change-me-in-production"

    DATABASE_URL: str = "sqlite+aiosqlite:///./data/spending.db"

    AUTH_ENABLED: bool = False

    # --- Live pots (phone app) -------------------------------------------
    # Lunch Flow personal API (https://www.lunchflow.app/docs/api/personal-api-overview)
    LUNCHFLOW_API_KEY: str = ""
    # The bare lunchflow.app host answers API calls with a 308 to www.
    LUNCHFLOW_BASE_URL: str = "https://www.lunchflow.app/api/v1"
    # Lunch Flow does not document its sign convention. True means money
    # leaving the account arrives as a negative number. Check with
    # `python -m app.cli lunchflow-check` and flip if your spending shows positive.
    LUNCHFLOW_OUTFLOW_NEGATIVE: bool = True

    # How often the server pulls from Lunch Flow (Lunch Flow itself refreshes
    # from the bank about once a day; Apple Pay taps fill the gap).
    SYNC_INTERVAL_MINUTES: int = 60
    SYNC_ENABLED: bool = True
    # Re-fetch this many days before the newest booked transaction, to catch
    # late postings and pending -> booked changes.
    SYNC_OVERLAP_DAYS: int = 10
    # How far back the first sync of a newly linked account reaches. Later
    # syncs only re-read recent days, so history missed here is never fetched.
    INITIAL_HISTORY_DAYS: int = 730
    # Minimum gap between syncs triggered from the phone.
    REFRESH_DEBOUNCE_SECONDS: int = 120

    # Apple Pay taps for a card that is linked to a bank account are replaced
    # by the bank's version once it arrives; a tap that never matches (for
    # example a declined payment) stops counting after this many days.
    TAP_MATCH_EXPIRY_DAYS: int = 7

    # Phone endpoints require a device token (create one with
    # `python -m app.cli create-device`).
    DEVICE_AUTH_ENABLED: bool = True

    TIMEZONE: str = "Europe/London"

    @property
    def db_path(self) -> Path:
        """Return the resolved path to the SQLite file."""
        url = self.DATABASE_URL
        # strip the driver prefix to get the file path
        path_str = url.split("///")[-1]
        return Path(path_str)


settings = Settings()
