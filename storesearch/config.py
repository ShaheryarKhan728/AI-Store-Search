from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Process settings, read from environment variables or a .env file.

    Model choices are NOT here: they live in the database and are edited on the
    dashboard's Models screen. These are only the things the process needs to start.
    """

    model_config = SettingsConfigDict(env_prefix="STORESEARCH_", env_file=".env", extra="ignore")

    database_url: str = "postgresql://search:search@localhost:5432/storesearch"
    # Token that protects the dashboard and admin API. Change it outside local testing.
    admin_token: str = "dev-admin-token"
    data_dir: Path = Path("./var")
    # Comma separated origins allowed to call the search API from a browser. "*" = any site.
    cors_origins: str = "*"
    cache_size: int = 2000
    # Searches of this many words or fewer skip the AI filter reader (keeps short searches fast).
    llm_min_words: int = 3
    # Ollama address used by the recommended model preset (in Docker Compose: http://ollama:11434).
    ollama_url: str = "http://localhost:11434"


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    s.data_dir.mkdir(parents=True, exist_ok=True)
    return s
