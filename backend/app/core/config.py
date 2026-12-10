"""Application settings loaded from environment variables (prefix ``PREDICTLY_``)."""

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="PREDICTLY_", env_file=".env", extra="ignore")

    app_name: str = "Predictly API"
    environment: str = "development"
    database_url: str = f"sqlite:///{(BACKEND_DIR / 'predictly.db').as_posix()}"
    data_dir: Path = BACKEND_DIR / "data"
    artifacts_dir: Path = BACKEND_DIR / "artifacts"
    max_upload_mb: int = 20
    timezone: str = "Asia/Kuala_Lumpur"

    # Auth -- override PREDICTLY_SECRET_KEY in any non-development environment.
    secret_key: str = "dev-insecure-change-me-not-for-production-use"
    access_token_minutes: int = 60 * 24
    cors_origins: list[str] = ["*"]
    # OAuth client IDs whose Google ID tokens we accept (the Web client ID the app passes as webClientId).
    # Empty = "Continue with Google" is turned off. Env: PREDICTLY_GOOGLE_CLIENT_IDS='["123-abc.apps.googleusercontent.com"]'
    google_client_ids: list[str] = []

    # Where the app's web build is served, for the customer feedback link and its QR code (/f/<token>).
    # Must be reachable from customers' phones: set it to the public address when deployed.
    public_web_url: str = "http://localhost:8080"

    # Per-business training (lighter than scripts/train.py so it can run in the API)
    train_in_background: bool = True

    def validate_for_production(self) -> None:
        if self.environment != "development" and self.secret_key == "dev-insecure-change-me-not-for-production-use":
            raise RuntimeError("PREDICTLY_SECRET_KEY must be set outside development.")


@lru_cache
def get_settings() -> Settings:
    return Settings()
