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
from fastapi.responses import JSONResponse, StreamingResponse
from sse_starlette.sse import EventSourceResponse

from app.agents.supervisor import run_study
from app.config import settings
from app.services.nim_gateway import NIMError

logger = logging.getLogger("petroflow")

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
    contents = await file.read()
    upload_path.write_bytes(contents)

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
        _studies[study_id]["status"] = result.get("status", "UNKNOWN")
        _studies[study_id]["report"] = result.get("report")
        _studies[study_id]["error"] = result.get("error")
        logger.info("study_completed", study_id=study_id, status=result.get("status"))
    except Exception as exc:  # noqa: BLE001
        logger.exception("study_failed", study_id=study_id)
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
