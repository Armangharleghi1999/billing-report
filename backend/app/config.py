from pathlib import Path
from urllib.parse import urlsplit

from pydantic_settings import BaseSettings, SettingsConfigDict


_DEFAULT_SECRET = "change-me-in-production"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    APP_ENV: str = "development"
    # Locks the bank keys people save. Make one with:
    #   python -c "import secrets; print(secrets.token_urlsafe(32))"
    # Keep it: if it changes, every saved bank key has to be added again.
    SECRET_KEY: str = _DEFAULT_SECRET

    DATABASE_URL: str = "sqlite+aiosqlite:///./data/spending.db"

    # The address people open Pots at. Passkeys belong to it and work nowhere
    # else, so set it before anyone signs up. Use https, except on localhost.
    PUBLIC_URL: str = "http://localhost:8000"
    # Development only: sign in without a passkey. Refused unless PUBLIC_URL
    # is on this computer.
    DEV_SIGN_IN: bool = False

    # --- Live pots (phone app) -------------------------------------------
    # Lunch Flow personal API (https://www.lunchflow.app/docs/api/personal-api-overview)
    # Bank keys are added on Setup & accounts. One here is for the first account
    # only, from before there were accounts.
    LUNCHFLOW_API_KEY: str = ""
    # Let everyone connect a bank with a Lunch Flow key of their own, not just
    # the owner. Check Lunch Flow's terms allow it before turning this on.
    LUNCHFLOW_FOR_EVERYONE: bool = False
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

    TIMEZONE: str = "Europe/London"

    @property
    def public_origin(self) -> str:
        """PUBLIC_URL as a browser writes it in an Origin header."""
        url = urlsplit(self.PUBLIC_URL.strip())
        return f"{url.scheme}://{url.netloc}".lower()

    @property
    def public_host(self) -> str:
        """The name passkeys are tied to."""
        return urlsplit(self.public_origin).hostname or ""

    @property
    def is_https(self) -> bool:
        return self.public_origin.startswith("https://")

    @property
    def can_keep_secrets(self) -> bool:
        return self.SECRET_KEY != _DEFAULT_SECRET and len(self.SECRET_KEY) >= 12

    def check(self) -> None:
        """Stop the server from starting with settings that aren't safe."""
        local = self.public_host == "localhost"
        if not self.public_host or not (self.is_https or local):
            raise RuntimeError(
                "PUBLIC_URL must be a full https:// address, or http://localhost with a port. "
                f"It is {self.PUBLIC_URL!r}."
            )
        if self.DEV_SIGN_IN and not local:
            raise RuntimeError("DEV_SIGN_IN lets anyone in, so it only works on localhost.")

    @property
    def db_path(self) -> Path:
        """Return the resolved path to the SQLite file."""
        url = self.DATABASE_URL
        # strip the driver prefix to get the file path
        path_str = url.split("///")[-1]
        return Path(path_str)


settings = Settings()
