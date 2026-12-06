"""Provenance-tagged quantities, errors and hashing helpers."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

Source = Literal[
    "measured",
    "user_input",
    "assumption",
    "correlation",
    "analytic_model",
    "screening_simulator",
    "simulator",
    "surrogate",
    "llm_extracted",
]

Tier = Literal["data", "analytic", "screening_simulator", "simulator", "surrogate", "assumption"]


class Quantity(BaseModel):
    value: float | None
    unit: str
    source: Source
    method: str = ""
    note: str = ""


def q(value: float | None, unit: str, source: Source, method: str = "", note: str = "") -> dict[str, Any]:
    """Compact dict form used in JSON results."""
    v = None if value is None else float(value)
    if v is not None and (v != v or v in (float("inf"), float("-inf"))):
        v = None
    return {"value": v, "unit": unit, "source": source, "method": method, "note": note}


class Assumption(BaseModel):
    key: str
    label: str
    value: float
    unit: str
    group: Literal["fluid", "rock", "reservoir", "economics", "development", "simulation"]
    source: Source = "assumption"
    note: str = ""
    approved: bool = False
    min: float | None = None
    max: float | None = None


class PetroFlowError(Exception):
    """Domain error with a user-facing message."""


class BlockedError(PetroFlowError):
    """Required data missing; the workflow must stop and ask for it."""

    def __init__(self, message: str, gaps: list[dict[str, Any]] | None = None):
        super().__init__(message)
        self.gaps = gaps or []


def sha256_file(path: Path, chunk: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(chunk), b""):
            h.update(block)
    return h.hexdigest()


def sha256_json(obj: Any) -> str:
    return hashlib.sha256(json.dumps(obj, sort_keys=True, default=str).encode()).hexdigest()


class Check(BaseModel):
    name: str
    passed: bool
    severity: Literal["info", "warning", "error"] = "error"
    detail: str = ""
    value: float | None = None
    limit: float | None = None


class Gap(BaseModel):
    key: str
    label: str
    why: str
    accepts: list[str] = Field(default_factory=list)
    blocks: list[str] = Field(default_factory=list)
