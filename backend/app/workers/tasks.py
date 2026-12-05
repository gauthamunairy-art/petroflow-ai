"""Celery task entrypoints for autonomous background job execution.

Each task drives one LangGraph study through the full supervisor pipeline.
When ``CELERY_TASK_ALWAYS_EAGER=True`` (no Redis), these run synchronously
in-process — ideal for local dev and unit testing.
"""

from __future__ import annotations

import asyncio
import structlog

from app.workers.celery_app import celery_app
from app.agents.supervisor import run_study

logger = structlog.get_logger(__name__)


@celery_app.task(name="petroflow.run_study", bind=True)
def run_study_task(self, study_id: str) -> dict:
    """Run a complete PetroFlow study autonomously (synchronous eager fallback)."""
    logger.info("celery_task_started", study_id=study_id, task_id=self.request.id)
    try:
        result = asyncio.run(run_study(study_id))
        logger.info("celery_task_completed", study_id=study_id, status=result.get("status"))
        return result
    except Exception as exc:  # noqa: BLE001
        logger.exception("celery_task_failed", study_id=study_id, error=str(exc))
        return {"study_id": study_id, "status": "FAILED", "error": str(exc)}
