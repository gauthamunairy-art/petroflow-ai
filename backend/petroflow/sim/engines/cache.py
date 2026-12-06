"""Deterministic SHA-256 OPM Run Cache (Phase 1.7).

Key = SHA-256 over (all deck files + overrides + OPM version + CLI args).
If a cached result already exists, returns it without re-running OPM Flow.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any


def compute_run_cache_key(
    deck_dir: Path,
    *,
    overrides_text: str = "",
    opm_version: str = "flow",
    extra_args: list[str] | None = None,
) -> str:
    h = hashlib.sha256()
    h.update(f"opm_version={opm_version}\n".encode("utf-8"))
    h.update(f"args={' '.join(extra_args or [])}\n".encode("utf-8"))
    h.update(f"overrides={overrides_text}\n".encode("utf-8"))
    if deck_dir.exists():
        for p in sorted(deck_dir.rglob("*")):
            if p.is_file():
                rel = str(p.relative_to(deck_dir)).replace("\\", "/")
                h.update(rel.encode("utf-8"))
                h.update(b"\x00")
                h.update(p.read_bytes())
                h.update(b"\x01")
    return h.hexdigest()


class OpmRunCache:
    """Content-addressed JSON cache persisted under DATA_DIR/opm_cache."""

    def __init__(self, cache_dir: Path) -> None:
        self.cache_dir = cache_dir
        self.cache_dir.mkdir(parents=True, exist_ok=True)

    def _entry_path(self, key: str) -> Path:
        return self.cache_dir / f"{key}.json"

    def get(self, key: str) -> dict[str, Any] | None:
        p = self._entry_path(key)
        if not p.exists():
            return None
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            data["cache_hit"] = True
            return data
        except Exception:
            return None

    def put(self, key: str, result: dict[str, Any]) -> Path:
        p = self._entry_path(key)
        payload = {**result, "cache_key": key, "cache_hit": False}
        p.write_text(json.dumps(payload, indent=2, default=str), encoding="utf-8")
        return p
