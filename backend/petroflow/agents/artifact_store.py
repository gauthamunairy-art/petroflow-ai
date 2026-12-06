"""Immutable Content-Addressed Artifact Store per Study (§16.1 & §16.9)."""

from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path
from typing import Any

from petroflow.agents.contracts import ArtifactRef


class ArtifactStore:
    """Stores immutable hashed JSON artifacts under `<study_dir>/artifacts/`."""

    def __init__(self, study_dir: Path) -> None:
        self.dir = study_dir / "artifacts"
        self.dir.mkdir(parents=True, exist_ok=True)
        self.index_path = self.dir / "index.json"

    def _load_index(self) -> list[dict[str, Any]]:
        if not self.index_path.exists():
            return []
        try:
            return json.loads(self.index_path.read_text(encoding="utf-8"))
        except Exception:
            return []

    def put(self, kind: str, payload: dict[str, Any]) -> ArtifactRef:
        raw = json.dumps(payload, sort_keys=True, default=str).encode("utf-8")
        digest = hashlib.sha256(raw).hexdigest()
        artifact_id = f"{kind}_{digest[:12]}"
        target = self.dir / f"{artifact_id}.json"
        if not target.exists():
            target.write_bytes(raw)
        ref = ArtifactRef(artifact_id=artifact_id, kind=kind, sha256=digest, created_at=time.time())
        idx = self._load_index()
        if not any(i.get("artifact_id") == artifact_id for i in idx):
            idx.append(ref.model_dump())
            self.index_path.write_text(json.dumps(idx, indent=2), encoding="utf-8")
        return ref

    def get(self, artifact_id: str) -> dict[str, Any] | None:
        p = self.dir / f"{artifact_id}.json"
        if not p.exists():
            return None
        return json.loads(p.read_text(encoding="utf-8"))

    def list_refs(self) -> list[dict[str, Any]]:
        return self._load_index()
