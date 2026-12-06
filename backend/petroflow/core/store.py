"""SQLite durable persistence for users, studies, uploaded files, runs, approvals, and audit events."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from petroflow.core.config import settings
from petroflow.core.security import ensure_default_admin_password, hash_password

SCHEMA = """
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'engineer',
    password_hash TEXT NOT NULL,
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS studies (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    name TEXT NOT NULL,
    field_name TEXT NOT NULL DEFAULT '',
    asset_type TEXT NOT NULL DEFAULT 'waterflood',
    unit_system TEXT NOT NULL DEFAULT 'METRIC',
    status TEXT NOT NULL DEFAULT 'CREATED',
    solver_tier TEXT NOT NULL DEFAULT 'none',
    data_kind TEXT NOT NULL DEFAULT 'unknown',
    assumptions_json TEXT NOT NULL DEFAULT '[]',
    qc_json TEXT NOT NULL DEFAULT '{}',
    summary_json TEXT NOT NULL DEFAULT '{}',
    results_json TEXT NOT NULL DEFAULT '{}',
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS study_files (
    id TEXT PRIMARY KEY,
    study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
    rel_path TEXT NOT NULL,
    stored_path TEXT NOT NULL,
    kind TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
    workflow TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'QUEUED',
    progress REAL NOT NULL DEFAULT 0.0,
    steps_json TEXT NOT NULL DEFAULT '[]',
    logs_json TEXT NOT NULL DEFAULT '[]',
    error TEXT,
    started_at REAL,
    finished_at REAL,
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS approvals (
    id TEXT PRIMARY KEY,
    study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING',
    decided_by TEXT,
    decided_at REAL,
    comment TEXT DEFAULT '',
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    study_id TEXT,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    detail_json TEXT NOT NULL DEFAULT '{}',
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_messages (
    id TEXT PRIMARY KEY,
    study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    reasoning_trace TEXT DEFAULT '',
    tool_steps_json TEXT NOT NULL DEFAULT '[]',
    scenario_delta_json TEXT,
    popup_json TEXT,
    navigate_route TEXT,
    source TEXT DEFAULT '',
    critic_verdict_json TEXT,
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_eval_runs (
    id TEXT PRIMARY KEY,
    suite_version TEXT NOT NULL,
    total_cases INTEGER NOT NULL,
    passed_cases INTEGER NOT NULL,
    score_pct REAL NOT NULL,
    metrics_json TEXT NOT NULL DEFAULT '{}',
    results_json TEXT NOT NULL DEFAULT '[]',
    created_at REAL NOT NULL
);
"""


class Store:
    def __init__(self, db_path: Path | None = None):
        self.db_path = db_path or settings.db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._init_db()

    @contextmanager
    def _conn(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._lock, self._conn() as conn:
            conn.executescript(SCHEMA)
            # Recover any orphaned RUNNING jobs left behind by a server reload/restart
            conn.execute(
                "UPDATE runs SET status = 'FAILED', error = 'Interrupted by server restart — click Run Simulation to retry', finished_at = ? WHERE status = 'RUNNING'",
                (time.time(),),
            )
            conn.execute(
                "UPDATE studies SET status = 'READY' WHERE status = 'RUNNING'"
            )
            row = conn.execute(
                "SELECT id FROM users WHERE email = ?", (settings.ADMIN_EMAIL,)
            ).fetchone()
            if not row:
                pw = ensure_default_admin_password()
                conn.execute(
                    "INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (
                        "usr_admin",
                        settings.ADMIN_EMAIL,
                        "Lead Reservoir Engineer",
                        "admin",
                        hash_password(pw),
                        time.time(),
                    ),
                )

    # --- Users ------------------------------------------------------------
    def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM users WHERE email = ?", (email.lower(),)).fetchone()
            return dict(row) if row else None

    def get_user(self, user_id: str) -> dict[str, Any] | None:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            return dict(row) if row else None

    def create_user(self, email: str, name: str, password: str, role: str = "engineer") -> dict[str, Any]:
        uid = f"usr_{uuid.uuid4().hex[:10]}"
        now = time.time()
        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (uid, email.lower(), name, role, hash_password(password), now),
            )
        return {"id": uid, "email": email.lower(), "name": name, "role": role, "created_at": now}

    # --- Studies ----------------------------------------------------------
    def create_study(
        self,
        owner_id: str,
        name: str,
        field_name: str = "",
        asset_type: str = "waterflood",
        unit_system: str = "METRIC",
    ) -> dict[str, Any]:
        sid = f"st_{uuid.uuid4().hex[:10]}"
        now = time.time()
        with self._lock, self._conn() as conn:
            conn.execute(
                """INSERT INTO studies
                   (id, owner_id, name, field_name, asset_type, unit_system, status, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, 'CREATED', ?, ?)""",
                (sid, owner_id, name, field_name or name, asset_type, unit_system, now, now),
            )
        return self.get_study(sid)  # type: ignore[return-value]

    def _hydrate_study(self, row: sqlite3.Row) -> dict[str, Any]:
        d = dict(row)
        for col in ("assumptions_json", "qc_json", "summary_json", "results_json"):
            key = col.replace("_json", "")
            try:
                d[key] = json.loads(d.pop(col) or "{}")
            except Exception:
                d[key] = {} if col != "assumptions_json" else []
        return d

    def list_studies(self, owner_id: str | None = None) -> list[dict[str, Any]]:
        with self._conn() as conn:
            if owner_id:
                rows = conn.execute(
                    "SELECT * FROM studies WHERE owner_id = ? ORDER BY updated_at DESC",
                    (owner_id,),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM studies ORDER BY updated_at DESC").fetchall()
            out = []
            for r in rows:
                s = self._hydrate_study(r)
                # Strip heavy 3D grid arrays from list response
                s.pop("results", None)
                out.append(s)
            return out

    def get_study(self, study_id: str) -> dict[str, Any] | None:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM studies WHERE id = ?", (study_id,)).fetchone()
            if not row:
                return None
            study = self._hydrate_study(row)
            files = conn.execute(
                "SELECT id, rel_path, kind, size_bytes, sha256, metadata_json, created_at FROM study_files WHERE study_id = ? ORDER BY created_at ASC",
                (study_id,),
            ).fetchall()
            study["files"] = [
                {**dict(f), "metadata": json.loads(f["metadata_json"] or "{}")}
                for f in files
            ]
            for f in study["files"]:
                f.pop("metadata_json", None)
            return study

    def update_study(self, study_id: str, **fields: Any) -> dict[str, Any] | None:
        allowed_plain = {"name", "field_name", "asset_type", "unit_system", "status", "solver_tier", "data_kind"}
        allowed_json = {"assumptions": "assumptions_json", "qc": "qc_json", "summary": "summary_json", "results": "results_json"}
        sets: list[str] = []
        vals: list[Any] = []
        for k, v in fields.items():
            if k in allowed_plain:
                sets.append(f"{k} = ?")
                vals.append(v)
            elif k in allowed_json:
                sets.append(f"{allowed_json[k]} = ?")
                vals.append(json.dumps(v, default=str))
        if not sets:
            return self.get_study(study_id)
        sets.append("updated_at = ?")
        vals.append(time.time())
        vals.append(study_id)
        with self._lock, self._conn() as conn:
            conn.execute(f"UPDATE studies SET {', '.join(sets)} WHERE id = ?", vals)
        return self.get_study(study_id)

    def delete_study(self, study_id: str) -> bool:
        with self._lock, self._conn() as conn:
            cur = conn.execute("DELETE FROM studies WHERE id = ?", (study_id,))
            return cur.rowcount > 0

    # --- Files ------------------------------------------------------------
    def add_file(
        self,
        study_id: str,
        rel_path: str,
        stored_path: Path,
        kind: str,
        size_bytes: int,
        sha256: str,
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        fid = f"fl_{uuid.uuid4().hex[:10]}"
        now = time.time()
        with self._lock, self._conn() as conn:
            conn.execute(
                """INSERT INTO study_files
                   (id, study_id, rel_path, stored_path, kind, size_bytes, sha256, metadata_json, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (fid, study_id, rel_path, str(stored_path), kind, size_bytes, sha256, json.dumps(metadata or {}), now),
            )
            conn.execute("UPDATE studies SET updated_at = ? WHERE id = ?", (now, study_id))
        return {"id": fid, "rel_path": rel_path, "kind": kind, "size_bytes": size_bytes, "sha256": sha256}

    def get_study_files(self, study_id: str) -> list[dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM study_files WHERE study_id = ? ORDER BY created_at ASC", (study_id,)
            ).fetchall()
            return [
                {**dict(r), "metadata": json.loads(r["metadata_json"] or "{}")}
                for r in rows
            ]

    # --- Runs -------------------------------------------------------------
    def create_run(self, study_id: str, workflow: str, steps: list[dict[str, Any]]) -> dict[str, Any]:
        rid = f"run_{uuid.uuid4().hex[:10]}"
        now = time.time()
        with self._lock, self._conn() as conn:
            conn.execute(
                """INSERT INTO runs (id, study_id, workflow, status, progress, steps_json, logs_json, created_at, started_at)
                   VALUES (?, ?, ?, 'RUNNING', 0.0, ?, '[]', ?, ?)""",
                (rid, study_id, workflow, json.dumps(steps), now, now),
            )
        return self.get_run(rid)  # type: ignore[return-value]

    def get_run(self, run_id: str) -> dict[str, Any] | None:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone()
            if not row:
                return None
            d = dict(row)
            d["steps"] = json.loads(d.pop("steps_json") or "[]")
            d["logs"] = json.loads(d.pop("logs_json") or "[]")
            return d

    def list_runs(self, study_id: str) -> list[dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM runs WHERE study_id = ? ORDER BY created_at DESC", (study_id,)
            ).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["steps"] = json.loads(d.pop("steps_json") or "[]")
                d["logs"] = json.loads(d.pop("logs_json") or "[]")
                out.append(d)
            return out

    def update_run(
        self,
        run_id: str,
        status: str | None = None,
        progress: float | None = None,
        steps: list[dict[str, Any]] | None = None,
        logs: list[dict[str, Any]] | None = None,
        error: str | None = None,
        finished: bool = False,
    ) -> dict[str, Any] | None:
        sets: list[str] = []
        vals: list[Any] = []
        if status is not None:
            sets.append("status = ?")
            vals.append(status)
        if progress is not None:
            sets.append("progress = ?")
            vals.append(progress)
        if steps is not None:
            sets.append("steps_json = ?")
            vals.append(json.dumps(steps))
        if logs is not None:
            sets.append("logs_json = ?")
            vals.append(json.dumps(logs[-200:]))
        if error is not None:
            sets.append("error = ?")
            vals.append(error)
        if finished:
            sets.append("finished_at = ?")
            vals.append(time.time())
        if not sets:
            return self.get_run(run_id)
        vals.append(run_id)
        with self._lock, self._conn() as conn:
            conn.execute(f"UPDATE runs SET {', '.join(sets)} WHERE id = ?", vals)
        return self.get_run(run_id)

    # --- Approvals --------------------------------------------------------
    def create_approval(
        self, study_id: str, category: str, title: str, payload: dict[str, Any]
    ) -> dict[str, Any]:
        aid = f"apr_{uuid.uuid4().hex[:10]}"
        now = time.time()
        with self._lock, self._conn() as conn:
            conn.execute(
                """INSERT INTO approvals (id, study_id, category, title, payload_json, status, created_at)
                   VALUES (?, ?, ?, ?, ?, 'PENDING', ?)""",
                (aid, study_id, category, title, json.dumps(payload, default=str), now),
            )
        return self.get_approval(aid)  # type: ignore[return-value]

    def get_approval(self, approval_id: str) -> dict[str, Any] | None:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM approvals WHERE id = ?", (approval_id,)).fetchone()
            if not row:
                return None
            d = dict(row)
            d["payload"] = json.loads(d.pop("payload_json") or "{}")
            return d

    def list_approvals(self, study_id: str) -> list[dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM approvals WHERE study_id = ? ORDER BY created_at DESC", (study_id,)
            ).fetchall()
            return [{**dict(r), "payload": json.loads(r["payload_json"] or "{}")} for r in rows]

    def decide_approval(
        self, approval_id: str, status: str, decided_by: str, comment: str = ""
    ) -> dict[str, Any] | None:
        now = time.time()
        with self._lock, self._conn() as conn:
            conn.execute(
                "UPDATE approvals SET status = ?, decided_by = ?, decided_at = ?, comment = ? WHERE id = ?",
                (status, decided_by, now, comment, approval_id),
            )
        return self.get_approval(approval_id)

    # --- Audit ------------------------------------------------------------
    def log_audit(self, actor: str, action: str, study_id: str | None = None, detail: dict[str, Any] | None = None) -> None:
        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT INTO audit_events (study_id, actor, action, detail_json, created_at) VALUES (?, ?, ?, ?, ?)",
                (study_id, actor, action, json.dumps(detail or {}, default=str), time.time()),
            )

    # --- Agent Messages (Persistent Multi-Turn Memory) --------------------
    def add_agent_message(
        self,
        study_id: str,
        role: str,
        content: str,
        reasoning_trace: str = "",
        tool_steps: list[dict[str, Any]] | None = None,
        scenario_delta: dict[str, Any] | None = None,
        popup: dict[str, Any] | None = None,
        navigate_route: str | None = None,
        source: str = "",
        critic_verdict: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        mid = f"msg_{uuid.uuid4().hex[:10]}"
        now = time.time()
        with self._lock, self._conn() as conn:
            conn.execute(
                """INSERT INTO agent_messages
                   (id, study_id, role, content, reasoning_trace, tool_steps_json, scenario_delta_json,
                    popup_json, navigate_route, source, critic_verdict_json, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    mid,
                    study_id,
                    role,
                    content,
                    reasoning_trace,
                    json.dumps(tool_steps or [], default=str),
                    json.dumps(scenario_delta, default=str) if scenario_delta else None,
                    json.dumps(popup, default=str) if popup else None,
                    navigate_route,
                    source,
                    json.dumps(critic_verdict, default=str) if critic_verdict else None,
                    now,
                ),
            )
        return {
            "id": mid,
            "study_id": study_id,
            "role": role,
            "content": content,
            "reasoning_trace": reasoning_trace,
            "tool_steps": tool_steps or [],
            "scenario_delta": scenario_delta,
            "popup": popup,
            "navigate_route": navigate_route,
            "source": source,
            "critic_verdict": critic_verdict,
            "created_at": now,
        }

    def list_agent_messages(self, study_id: str, limit: int = 50) -> list[dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM agent_messages WHERE study_id = ? ORDER BY created_at ASC LIMIT ?",
                (study_id, limit),
            ).fetchall()
            out: list[dict[str, Any]] = []
            for r in rows:
                d = dict(r)
                d["tool_steps"] = json.loads(d.pop("tool_steps_json") or "[]")
                sd = d.pop("scenario_delta_json")
                d["scenario_delta"] = json.loads(sd) if sd else None
                pp = d.pop("popup_json")
                d["popup"] = json.loads(pp) if pp else None
                cv = d.pop("critic_verdict_json")
                d["critic_verdict"] = json.loads(cv) if cv else None
                out.append(d)
            return out

    def clear_agent_messages(self, study_id: str) -> None:
        with self._lock, self._conn() as conn:
            conn.execute("DELETE FROM agent_messages WHERE study_id = ?", (study_id,))

    # --- Agent Eval Runs --------------------------------------------------
    def save_eval_run(
        self,
        suite_version: str,
        total_cases: int,
        passed_cases: int,
        score_pct: float,
        metrics: dict[str, Any],
        results: list[dict[str, Any]],
    ) -> dict[str, Any]:
        eid = f"eval_{uuid.uuid4().hex[:10]}"
        now = time.time()
        with self._lock, self._conn() as conn:
            conn.execute(
                """INSERT INTO agent_eval_runs
                   (id, suite_version, total_cases, passed_cases, score_pct, metrics_json, results_json, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    eid,
                    suite_version,
                    total_cases,
                    passed_cases,
                    score_pct,
                    json.dumps(metrics, default=str),
                    json.dumps(results, default=str),
                    now,
                ),
            )
        return {
            "id": eid,
            "suite_version": suite_version,
            "total_cases": total_cases,
            "passed_cases": passed_cases,
            "score_pct": score_pct,
            "metrics": metrics,
            "results": results,
            "created_at": now,
        }

    def get_latest_eval_run(self) -> dict[str, Any] | None:
        with self._conn() as conn:
            row = conn.execute(
                "SELECT * FROM agent_eval_runs ORDER BY created_at DESC LIMIT 1"
            ).fetchone()
            if not row:
                return None
            d = dict(row)
            d["metrics"] = json.loads(d.pop("metrics_json") or "{}")
            d["results"] = json.loads(d.pop("results_json") or "[]")
            return d


store = Store()
