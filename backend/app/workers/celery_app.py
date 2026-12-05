"""Celery app for autonomous background job execution.

When Redis is unavailable (local dev / unit tests) the eager fallback runs
tasks synchronously in-process via ``CELERY_TASK_ALWAYS_EAGER=True`` and a
simple in-process thread-pool shim so no external service is required.
"""

from __future__ import annotations

from celery import Celery

from app.config import settings

celery_app = Celery(
    "petroflow",
    broker=settings.REDIS_URL,
    backend=settings.REDIS_URL,
    include=["backend.app.workers.tasks"],  # registered task modules
)

celery_app.conf.update(
    task_always_eager=settings.CELERY_TASK_ALWAYS_EAGER,
    task_eager_propagates=True,
    worker_prefetch_multiplier=1,
    task_acks_late=True,
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    result_expires=3600,
    worker_max_tasks_per_child=1000,
)

__all__ = ["celery_app"]
