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


@lru_cache
def get_settings() -> Settings:
    return Settings()
