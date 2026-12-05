from __future__ import annotations

import os
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    NVIDIA_API_KEY: str = ""
    NVIDIA_BASE_URL: str = "https://integrate.api.nvidia.com/v1"
    NVIDIA_MODEL: str = "nvidia/nemotron-3.5-super-vl-120b-a12b"
    NIM_MAX_RPM: int = Field(default=35, ge=1, le=40)
    NIM_CACHE_TTL_SECONDS: int = Field(default=86400, ge=0)

    STUDY_ROOT: Path = Path("./studies")
    SANDBOX_ROOT: Path = Path("./sandbox")
    UPLOAD_ROOT: Path = Path("./uploads")

    # "python" uses the opm-simulators Python wheel in a subprocess.
    # Any other value is treated as the Flow executable name or absolute path.
    OPM_FLOW_BIN: str = "python"
    OPM_FLOW_TIMEOUT_SECONDS: int = Field(default=3600, ge=60)
    OPM_WORKER_POOL_SIZE: int = Field(default=2, ge=1, le=32)
    OPM_RESERVED_CORES: int = Field(default=1, ge=0)
    OPM_THREADS_PER_RUN: int = Field(default=1, ge=1, le=16)

    CORS_ORIGINS: str = "http://localhost:3000"
    REDIS_URL: str = "redis://localhost:6379/0"
    MAX_UPLOAD_BYTES: int = Field(default=1_073_741_824, ge=1_048_576)
    MAX_UPLOAD_FILES: int = Field(default=2000, ge=1)
    MAX_COMPRESSION_RATIO: int = Field(default=100, ge=1)

    # "synthetic_dev" runs agents without real OPM Flow / NIM calls.
    # Any other value requires real backend services.
    SIMULATION_MODE: str = "synthetic_dev"

    HOST: str = "0.0.0.0"
    PORT: int = 8000
    DEBUG: bool = False

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @field_validator("STUDY_ROOT", "SANDBOX_ROOT", "UPLOAD_ROOT", mode="before")
    @classmethod
    def coerce_path(cls, value: object) -> Path:
        return Path(value)

    @property
    def cors_origins(self) -> list[str]:
        return [item.strip() for item in self.CORS_ORIGINS.split(",") if item.strip()]

    def create_directories(self) -> None:
        for path in (self.STUDY_ROOT, self.SANDBOX_ROOT, self.UPLOAD_ROOT):
            path.mkdir(parents=True, exist_ok=True)

    def effective_worker_count(self) -> int:
        cores = os.cpu_count() or 1
        by_cpu = max(1, (cores - self.OPM_RESERVED_CORES) // self.OPM_THREADS_PER_RUN)
        return min(self.OPM_WORKER_POOL_SIZE, by_cpu)


settings = Settings()
settings.create_directories()


def get_settings() -> Settings:
    return settings