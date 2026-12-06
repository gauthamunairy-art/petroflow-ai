"""Runtime configuration. Every value comes from the environment (or backend/.env).

Secrets (LLM keys, session secret, admin password) are never logged or returned by the API.
"""

from __future__ import annotations

import os
import secrets
from functools import cached_property
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BACKEND_DIR / ".env"), env_file_encoding="utf-8", extra="ignore"
    )

    # --- server -----------------------------------------------------------
    ENV: str = "development"  # "production" enables Secure cookies + HSTS
    CORS_ORIGINS: str = "http://localhost:3000,http://127.0.0.1:3000"
    CORS_ORIGIN_REGEX: str = ""
    AUTO_SEED_DEMO: bool = True
    DATA_DIR: Path = BACKEND_DIR / "var"
    DATASETS_DIR: Path = REPO_DIR / "datasets"

    # --- auth ---------------------------------------------------------------
    SESSION_SECRET: str = ""  # generated + persisted under DATA_DIR if empty
    SESSION_TTL_MINUTES: int = Field(default=12 * 60, ge=5, le=7 * 24 * 60)
    ADMIN_EMAIL: str = "admin@petroflow.local"
    ADMIN_PASSWORD: str = ""  # generated on first start and written to DATA_DIR/admin_credentials.txt
    AUTH_DISABLED: bool = False  # local single-user mode; production refuses unless ALLOW_PUBLIC_DEMO_NO_AUTH=true
    ALLOW_PUBLIC_DEMO_NO_AUTH: bool = False

    # --- limits ---------------------------------------------------------------
    MAX_UPLOAD_BYTES: int = Field(default=512 * 1024 * 1024, ge=1024 * 1024)
    MAX_FILES_PER_UPLOAD: int = Field(default=200, ge=1)
    MAX_ARCHIVE_MEMBERS: int = Field(default=5000, ge=1)
    MAX_ARCHIVE_RATIO: int = Field(default=200, ge=1)
    MAX_EXTRACTED_BYTES: int = Field(default=4 * 1024 * 1024 * 1024, ge=1024 * 1024)
    RATE_LIMIT_PER_MINUTE: int = Field(default=600, ge=10)
    LOGIN_RATE_LIMIT_PER_MINUTE: int = Field(default=8, ge=1)

    # --- compute ---------------------------------------------------------------
    WORKERS: int = Field(default=0, ge=0, le=64)  # 0 = auto (cores - 1)
    MAX_SIM_CELLS: int = Field(default=250_000, ge=1000)
    OPM_FLOW_BIN: str = ""  # path to native `flow`; empty = auto-detect
    OPM_DOCKER_IMAGE: str = "openporousmedia/opmreleases:latest"
    OPM_TIMEOUT_SECONDS: int = Field(default=3600, ge=30)
    GH_ENGINE_REPO: str = "gauthamunairy-art/petroflow-ai"
    GH_DISPATCH_TOKEN: str = ""
    OPM_CALLBACK_SECRET: str = ""
    PUBLIC_API_BASE_URL: str = ""

    # --- AI (OpenAI-compatible endpoint; NVIDIA NIM by default) ---------------------
    LLM_BASE_URL: str = ""
    LLM_API_KEY: str = ""
    LLM_MODEL: str = ""
    LLM_MAX_RPM: int = Field(default=35, ge=1, le=40)
    LLM_TIMEOUT_SECONDS: float = Field(default=240.0, ge=5)
    LLM_CACHE_TTL_SECONDS: int = Field(default=24 * 3600, ge=0)
    # Legacy names kept for compatibility with the previous backend/.env
    NVIDIA_API_KEY: str = ""
    NVIDIA_BASE_URL: str = "https://integrate.api.nvidia.com/v1"
    NVIDIA_MODEL: str = "nvidia/nemotron-3.5-super-vl-120b-a12b"

    @field_validator("DATA_DIR", "DATASETS_DIR", mode="before")
    @classmethod
    def _path(cls, v: object) -> Path:
        p = Path(str(v))
        return p if p.is_absolute() else (BACKEND_DIR / p).resolve()

    # ------------------------------------------------------------------------
    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip() and o.strip() != "*"]

    @property
    def is_production(self) -> bool:
        return self.ENV.lower() == "production"

    @property
    def llm_base_url(self) -> str:
        return (self.LLM_BASE_URL or self.NVIDIA_BASE_URL).rstrip("/")

    @property
    def llm_api_key(self) -> str:
        return self.LLM_API_KEY or self.NVIDIA_API_KEY

    @property
    def llm_model(self) -> str:
        return self.LLM_MODEL or self.NVIDIA_MODEL

    @property
    def llm_configured(self) -> bool:
        return bool(self.llm_api_key and self.llm_base_url and self.llm_model)

    @property
    def worker_count(self) -> int:
        if self.WORKERS:
            return self.WORKERS
        return max(1, (os.cpu_count() or 2) - 1)

    @property
    def opm_signing_key(self) -> bytes:
        raw = self.OPM_CALLBACK_SECRET or self.GH_DISPATCH_TOKEN
        if raw:
            return raw.encode("utf-8")
        return self.session_secret

    @property
    def studies_dir(self) -> Path:
        return self.DATA_DIR / "studies"

    @property
    def db_path(self) -> Path:
        return self.DATA_DIR / "petroflow.sqlite3"

    @cached_property
    def session_secret(self) -> bytes:
        if self.SESSION_SECRET:
            return self.SESSION_SECRET.encode()
        f = self.DATA_DIR / ".session_secret"
        if f.exists():
            return f.read_bytes().strip()
        value = secrets.token_urlsafe(48).encode()
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(value)
        try:
            os.chmod(f, 0o600)
        except OSError:
            pass
        return value

    def ensure_dirs(self) -> None:
        if self.is_production and self.AUTH_DISABLED and not self.ALLOW_PUBLIC_DEMO_NO_AUTH:
            raise RuntimeError(
                "Refusing to start in ENV=production with AUTH_DISABLED=true unless ALLOW_PUBLIC_DEMO_NO_AUTH=true is explicitly set."
            )
        for p in (self.DATA_DIR, self.studies_dir):
            p.mkdir(parents=True, exist_ok=True)


settings = Settings()
settings.ensure_dirs()
