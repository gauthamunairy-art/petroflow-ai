"""PetroFlow AI configuration — all settings driven by environment variables.

Never hard-link the NVIDIA API key: it is read from ``NVIDIA_API_KEY`` at runtime
and must never be committed to version control or shipped to the frontend.
"""

from __future__ import annotations

from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # ------------------------------------------------------------------ NVIDIA NIM
    NVIDIA_API_KEY: str = Field(default="")
    NVIDIA_BASE_URL: str = Field(default="https://integrate.api.nvidia.com/v1")
    NVIDIA_MODEL: str = Field(
        default="nvidia/nemotron-3.5-super-vl-120b-a12b",
        description="NVIDIA NIM multimodal reasoning model used by every agent.",
    )
    # Hard global ceiling from the spec: 40 RPM. We operate at 35 RPM with a
    # 5 RPM safety margin so concurrent agents/workers can never breach 40.
    NIM_MAX_RPM: int = Field(default=35, ge=1, le=40)
    NIM_CACHE_TTL_SECONDS: int = Field(default=86400)

    # ------------------------------------------------------------------ paths
    STUDY_ROOT: Path = Field(default=Path("./studies"))
    SANDBOX_ROOT: Path = Field(default=Path("./sandbox"))
    UPLOAD_ROOT: Path = Field(default=Path("./uploads"))
    OPM_FLOW_BIN: str = Field(default="flow")
    OPM_FLOW_TIMEOUT_SECONDS: int = Field(default=3600, ge=60)
    OPM_WORKER_POOL_SIZE: int = Field(default=4, ge=1, le=32)

    # ------------------------------------------------------------------ task queue
    CELERY_TASK_ALWAYS_EAGER: bool = Field(
        default=True,
        description="Run Celery tasks synchronously in dev/tests when Redis is absent.",
    )
    REDIS_URL: str = Field(default="redis://localhost:6379/0")

    # ------------------------------------------------------------------ simulation mode
    SIMULATION_MODE: str = Field(
        default="synthetic_dev",
        description="'real' for live OPM Flow / NIM calls, 'synthetic_dev' for local dev without external deps.",
    )

    # ------------------------------------------------------------------ server
    HOST: str = Field(default="0.0.0.0")
    PORT: int = Field(default=8000)
    DEBUG: bool = Field(default=False)

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @field_validator("STUDY_ROOT", "SANDBOX_ROOT", "UPLOAD_ROOT", mode="before")
    @classmethod
    def _coerce_path(cls, value: object) -> Path:
        return Path(value)


settings = Settings()


def get_settings() -> Settings:
    return settings
