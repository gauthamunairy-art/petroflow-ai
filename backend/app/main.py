"""PetroFlow AI — FastAPI entrypoint.

Endpoints:
* GET /healthz, GET /readyz — liveness & readiness (incl. NIM RPM headroom)
* POST /studies — create a study from an uploaded zip/folder
* GET /studies/{study_id} — current study state & report
* GET /studies/{study_id}/events — SSE stream of agent telemetry
* POST /studies/{study_id}/gaps — submit missing files to unblock AWAITING_GAPS

The NVIDIA API key is never exposed to the frontend; all AI calls proxy through
NimGateway.
"""

from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from sse_starlette.sse import EventSourceResponse

from app.agents.supervisor import run_study
from app.config import settings

logger = logging.getLogger("petroflow")

# Stream uploads to disk in bounded chunks so a large body is never fully
# buffered in memory.  Aborts mid-stream once the running total exceeds
# settings.MAX_UPLOAD_BYTES (path-confinement is enforced by the caller via
# the destination path being inside settings.UPLOAD_ROOT).
UPLOAD_CHUNK_SIZE = 1024 * 1024  # 1 MiB


async def stream_upload_to_disk(file: UploadFile, dest: Path) -> int:
    """Stream ``file`` to ``dest`` in chunks, enforcing MAX_UPLOAD_BYTES.

    Returns the total number of bytes written.  Raises ValueError if the
    running total exceeds settings.MAX_UPLOAD_BYTES mid-stream.
    """
    total = 0
    dest.parent.mkdir(parents=True, exist_ok=True)
    with dest.open("wb") as fh:
        while True:
            chunk = await file.read(UPLOAD_CHUNK_SIZE)
            if not chunk:
                break
            total += len(chunk)
            if total > settings.MAX_UPLOAD_BYTES:
                # Remove the partially written file so no oversized body lingers.
                try:
                    fh.close()
                    dest.unlink(missing_ok=True)
                finally:
                    raise ValueError(
                        f"upload exceeds MAX_UPLOAD_BYTES ({settings.MAX_UPLOAD_BYTES}): "
                        f"{total} bytes received"
                    )
            fh.write(chunk)
    return total

app = FastAPI(title="PetroFlow AI", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# In-memory study registry (swap for PostgreSQL/SQLite in production).
_studies: dict[str, dict[str, Any]] = {}
_study_locks: dict[str, asyncio.Lock] = {}


def _lock_for(study_id: str) -> asyncio.Lock:
    if study_id not in _study_locks:
        _study_locks[study_id] = asyncio.Lock()
    return _study_locks[study_id]


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/readyz")
async def readyz() -> dict[str, Any]:
    from app.services.nim_gateway import NimGateway

    nim_ok = bool(settings.NVIDIA_API_KEY)
    gateway = None
    if nim_ok:
        try:
            gateway = NimGateway()
            nim_health = await gateway.health()
        except Exception as exc:  # noqa: BLE001
            nim_health = {"error": str(exc)}
    else:
        nim_health = {"configured": False}

    return {
        "status": "ready",
        "opm_flow_available": False,  # set True when `flow` is on PATH
        "nim": nim_health,
        "settings": {
            "max_rpm": settings.NIM_MAX_RPM,
            "study_root": str(settings.STUDY_ROOT),
        },
    }


@app.post("/studies")
async def create_study(file: UploadFile = File(...)) -> dict[str, str]:
    import uuid

    if not file.filename:
        raise HTTPException(status_code=400, detail="no file provided")

    settings.UPLOAD_ROOT.mkdir(parents=True, exist_ok=True)
    upload_path = settings.UPLOAD_ROOT / f"{uuid.uuid4().hex}_{file.filename}"
    try:
        await stream_upload_to_disk(file, upload_path)
    except ValueError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc

    study_id = uuid.uuid4().hex
    _studies[study_id] = {
        "study_id": study_id,
        "upload_path": str(upload_path),
        "status": "INTAKE",
        "report": None,
        "error": None,
    }

    # Fire-and-forget autonomous background run (Celery eager fallback runs inline).
    asyncio.create_task(_run_background(study_id, str(upload_path)))
    return {"study_id": study_id, "status": "INTAKE", "upload_path": str(upload_path)}


async def _run_background(study_id: str, upload_path: str) -> None:
    try:
        result = await run_study(study_id, upload_path)
        # Merge the full final state so the frontend receives every field
        # (audit_report, missing_files, surrogate_metrics, optimization_result,
        # top3, validation, ...) not just status/report/error.
        _studies[study_id].update(result)
        logger.info(
            "study_completed study_id=%s status=%s keys=%s",
            study_id,
            result.get("status"),
            list(result.keys()),
        )
    except Exception as exc:  # noqa: BLE001
        logger.exception("study_failed study_id=%s", study_id)
        _studies[study_id]["status"] = "FAILED"
        _studies[study_id]["error"] = str(exc)


@app.get("/studies/{study_id}")
async def get_study(study_id: str) -> dict[str, Any]:
    if study_id not in _studies:
        raise HTTPException(status_code=404, detail="study not found")
    return _studies[study_id]


@app.get("/studies/{study_id}/events")
async def study_events(study_id: str) -> EventSourceResponse:
    if study_id not in _studies:
        raise HTTPException(status_code=404, detail="study not found")

    async def event_publisher():
        last_status = None
        while True:
            st = _studies.get(study_id, {})
            status = st.get("status")
            if status != last_status:
                yield {
                    "event": "status",
                    "data": json.dumps(
                        {"study_id": study_id, "status": status, "report": st.get("report"), "error": st.get("error")}
                    ),
                }
                last_status = status
            if status in ("COMPLETED", "FAILED", "AWAITING_GAPS"):
                break
            await asyncio.sleep(1.0)

    return EventSourceResponse(event_publisher())


@app.post("/studies/{study_id}/gaps")
async def submit_gaps(study_id: str, files: list[UploadFile] = File(...)) -> dict[str, Any]:
    """Submit missing files to unblock a study in AWAITING_GAPS status.

    Saves uploaded gap files into the study's extracted directory and re-runs
    the intake audit so the state machine can resume (AWAITING_GAPS -> AUDIT ->
    DOE -> ... -> COMPLETED).
    """
    if study_id not in _studies:
        raise HTTPException(status_code=404, detail="study not found")

    study = _studies[study_id]
    if study["status"] != "AWAITING_GAPS":
        raise HTTPException(status_code=400, detail="study is not awaiting gaps")

    # Save gap files into the study's extracted directory so the intake agent
    # can find them when it re-walks INCLUDE references.
    study_dir = Path(settings.STUDY_ROOT) / study_id
    extracted_dir = study_dir / "extracted"
    extracted_dir.mkdir(parents=True, exist_ok=True)

    for f in files:
        dest = extracted_dir / f.filename
        contents = await f.read()
        dest.write_bytes(contents)

    # Re-run the study pointing at the extracted directory (now contains gap
    # files). The intake agent treats a directory upload_path as a plain file
    # walk, so it will discover the newly added gap files.
    study["upload_path"] = str(extracted_dir)
    asyncio.create_task(_run_background(study_id, str(extracted_dir)))

    return {
        "study_id": study_id,
        "status": "INTAKE",
        "message": "gap files submitted, study resuming",
    }
