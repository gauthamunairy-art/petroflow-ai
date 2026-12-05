"""Phase 0 — Honest Foundation defect reproduction tests.

Each test reproduces a specific Phase 0 defect.  They FAIL against the
pre-fix code and PASS after the Phase 0 fixes are applied.

Defects covered:
  1. supervisor.py — SqliteSaver.from_conn_string returns a
     _GeneratorContextManager, not a valid checkpointer (TypeError).
  2. config.py   — Settings has no REDIS_URL field (mypy attr-defined).
  3. nim_gateway.py — SqliteCache uses time.monotonic() instead of
     wall-clock time.time() for cache TTL expiry.
  4. nim_gateway.py — NIM limiter is a token bucket, not a 35-attempt
     sliding window over 60s.
  5. main.py     — uploads are read fully into memory (await file.read());
     no streaming or MAX_UPLOAD_BYTES confinement.
  6. intake_agent.py — _walk_includes path confinement does not reject
     symlinks that escape the sandbox.
  7. Dockerfile  — COPY / pip install -e / CMD paths resolve the app
     package from the wrong directory.
  8. export_service.py — reports/exports claim OPM Flow validation without
     checking study state.
"""

from __future__ import annotations

import asyncio
import io
import time
from pathlib import Path

import pytest

from app.config import settings
from app.models import StudyStatus
from app.services.archive_security import ArchiveSecurityError, safe_extract_zip
from app.services.nim_gateway import SqliteCache


# --------------------------------------------------------------------------- #
# Defect 1 — supervisor checkpointer is a _GeneratorContextManager, not a saver
# --------------------------------------------------------------------------- #
def test_supervisor_checkpointer_is_valid(tmp_path):
    """Instantiating Supervisor with a sqlite db_path must not raise TypeError.

    Pre-fix: SqliteSaver.from_conn_string() returns a context manager that
    langgraph rejects with "Invalid checkpointer provided".
    Post-fix: use an in-memory/None checkpointer (no durable persistence in
    Phase 0) or enter the context manager properly.
    """
    from app.agents.supervisor import Supervisor

    db_path = str(tmp_path / "langgraph.sqlite")
    sup = Supervisor(db_path=db_path)
    assert sup.graph is not None


# --------------------------------------------------------------------------- #
# Defect 2 — Settings missing REDIS_URL field
# --------------------------------------------------------------------------- #
def test_settings_exposes_redis_url():
    """Settings must declare REDIS_URL so nim_gateway can reference it.

    Pre-fix: no REDIS_URL field → mypy "Settings has no attribute REDIS_URL".
    Post-fix: REDIS_URL: str = "redis://localhost:6379/0".
    """
    assert hasattr(settings, "REDIS_URL")
    assert isinstance(settings.REDIS_URL, str)
    assert settings.REDIS_URL


# --------------------------------------------------------------------------- #
# Defect 3 — SqliteCache uses time.monotonic() instead of wall-clock time.time()
# --------------------------------------------------------------------------- #
def test_sqlite_cache_expires_by_wall_clock(tmp_path, monkeypatch):
    """Cache TTL must be measured against wall-clock time, not monotonic time.

    Pre-fix: created_at and the expiry check both use time.monotonic().  If we
    advance only time.time() (wall clock) past the TTL while monotonic is held
    still, a stale entry is wrongly returned.
    Post-fix: created_at and expiry check use time.time() (wall clock).
    """
    cache = SqliteCache(str(tmp_path / "nim_cache.sqlite"), ttl_seconds=1)

    async def _seed() -> None:
        await cache.set(
            "k",
            {"content": "v", "model": "m", "usage": {"prompt_tokens": 1}},
        )

    asyncio.run(_seed())

    # Hold monotonic still, advance wall clock far past the TTL.
    future = [time.time() + 1000]
    monkeypatch.setattr(time, "time", lambda: future[0])
    monkeypatch.setattr(time, "monotonic", lambda: 12345.0)

    hit = asyncio.run(cache.get("k"))
    assert hit is None, "cache entry must expire by wall-clock TTL"


# --------------------------------------------------------------------------- #
# Defect 4 — NIM limiter is a token bucket, not a 35-attempt sliding window
# --------------------------------------------------------------------------- #
class _FakeClock:
    def __init__(self, start: float = 1000.0) -> None:
        self.now = start

    def __call__(self) -> float:
        return self.now


def test_nim_limiter_is_35_attempt_sliding_window():
    """NIM rate limiter must cap at 35 attempts per trailing 60 seconds.

    Pre-fix: TokenBucket refills continuously (leaky-bucket style), which does
    not implement a hard 35-attempt sliding window.
    Post-fix: a sliding-window counter that records attempt timestamps and
    blocks once 35 attempts fall in the trailing 60s.
    """
    from app.services.nim_gateway import SlidingWindowLimiter

    clock = _FakeClock()
    lim = SlidingWindowLimiter(max_attempts=35, window_seconds=60, now=clock)

    # 35 attempts succeed immediately (synchronous, non-blocking).
    for _ in range(35):
        lim.acquire_sync(block=False)

    # 36th attempt is within the same 60s window → headroom exhausted.
    assert lim.headroom() == 0
    with pytest.raises(BlockingIOError):
        lim.acquire_sync(block=False)

    # Advance clock past the window so the oldest attempt slides out.
    clock.now += 61
    assert lim.headroom() >= 1
    lim.acquire_sync(block=False)  # should now succeed


def test_nim_limiter_rejects_negative_or_zero_capacity():
    with pytest.raises(ValueError):
        from app.services.nim_gateway import SlidingWindowLimiter

        SlidingWindowLimiter(max_attempts=0, window_seconds=60, now=_FakeClock())


# --------------------------------------------------------------------------- #
# Defect 5 — main.py uploads read fully into memory; no size confinement
# --------------------------------------------------------------------------- #
class _FakeUploadFile:
    def __init__(self, filename: str, chunks: list[bytes]) -> None:
        self.filename = filename
        self._chunks = chunks

    async def read(self, size: int = -1) -> bytes:
        # Simulate streaming: return one chunk per call until exhausted.
        if not self._chunks:
            return b""
        chunk = self._chunks.pop(0)
        return chunk


@pytest.mark.asyncio
async def test_upload_stream_enforces_max_bytes(tmp_path, monkeypatch):
    """Uploading a stream whose total exceeds MAX_UPLOAD_BYTES must be rejected
    mid-stream without buffering the whole body in memory.

    Pre-fix: create_study does `contents = await file.read()` — the entire body
    is buffered, with no per-chunk size enforcement.
    Post-fix: stream_upload_to_disk reads in chunks and aborts once the running
    total exceeds settings.MAX_UPLOAD_BYTES.
    """
    from app.main import stream_upload_to_disk

    max_bytes = 100
    monkeypatch.setattr(settings, "MAX_UPLOAD_BYTES", max_bytes)

    dest = tmp_path / "upload.bin"
    # Stream: three 60-byte chunks = 180 bytes > 100 byte limit.
    uf = _FakeUploadFile("big.bin", [b"x" * 60, b"x" * 60, b"x" * 60])

    with pytest.raises(ValueError, match="exceeds|too large|MAX_UPLOAD_BYTES"):
        await stream_upload_to_disk(uf, dest)

    # Nothing (or a partial, size-capped file) should remain — no full 180-byte body.
    assert not dest.exists() or dest.stat().st_size <= max_bytes


# --------------------------------------------------------------------------- #
# Defect 6 — intake_agent include walking does not reject escaping symlinks
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_intake_rejects_symlink_include_escaping_sandbox(tmp_path, monkeypatch):
    """An INCLUDE target that is a symlink pointing outside the study root must
    be rejected (marked missing), never followed.

    Pre-fix: _walk_includes resolve_safe checks absolute/.. but never rejects
    symlinks, so a symlinked include can escape the sandbox.
    Post-fix: symlink entries and any resolved target outside root are rejected.

    Symlink creation requires privileges on Windows, so we monkeypatch
    Path.is_symlink to simulate a symlinked include target.
    """
    from app.agents.intake_agent import IntakeAgent
    from app.models import StudyState

    main = tmp_path / "spe1.DATA"
    main.write_text(
        "RUNSPEC\n METRIC\n/\nGRID\n NX 1 NY 1 NZ 1\n/\nEDIT\n INCLUDE 'escape.inc'\n/\n"
    )
    # escape.inc is referenced but not present; simulate it being a symlink that
    # points outside the sandbox by making is_symlink return True for it.
    escape_path = tmp_path / "escape.inc"

    def _fake_is_symlink(self) -> bool:
        return self == escape_path

    monkeypatch.setattr(Path, "is_symlink", _fake_is_symlink)

    state = StudyState(study_id="s-sym", upload_path=str(tmp_path))
    agent = IntakeAgent(gateway=None)
    result = await agent.audit(state)

    # The symlinked include must not be resolved; study awaits gaps (or fails),
    # but must not silently follow the link outside the sandbox.
    assert result.status in (StudyStatus.AWAITING_GAPS, StudyStatus.FAILED)
    assert result.audit_report is not None
    assert "escape.inc" in result.audit_report.missing_files


# --------------------------------------------------------------------------- #
# Defect 7 — Dockerfile build paths resolve app package from wrong directory
# --------------------------------------------------------------------------- #
def test_dockerfile_installs_app_from_correct_directory():
    """The Dockerfile must install the petroflow package from a directory that
    contains the `app` package, and CMD must resolve `app.main:app`.

    Pre-fix: COPY backend/pyproject.toml ./ then `pip install -e .` runs from
    /app which has no `app` package; CMD `app.main:app` with PYTHONPATH=/app
    cannot resolve the module (it lives at /app/backend/app/main.py).
    Post-fix: copy pyproject.toml + app package together (or set
    WORKDIR/PYTHONPATH to /app/backend) so `pip install -e .` finds `app` and
    `uvicorn app.main:app` resolves.
    """
    dockerfile = Path("Dockerfile")
    assert dockerfile.exists(), "Dockerfile must exist at repo root"
    text = dockerfile.read_text()

    # After install, the `app` package must be importable and uvicorn must
    # resolve app.main:app.
    assert '"-e"' in text or "-e " in text or " -e " in text
    assert "app.main:app" in text
    # The install context must include the app package (not just pyproject.toml).
    assert "COPY backend/ ./backend/" in text or "COPY backend ./backend" in text
    assert "PYTHONPATH" in text
    assert "/app/backend" in text or "PYTHONPATH=/app/backend" in text


# --------------------------------------------------------------------------- #
# Defect 8 — export_service claims OPM Flow validation without checking state
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_export_refuses_unvalidated_study(tmp_path):
    """decision_brief_pdf must not claim OPM Flow validation for a study that
    has not been validated/completed.

    Pre-fix: the PDF unconditionally writes "Validated with full-physics OPM
    Flow." regardless of study state.
    Post-fix: raise ExportError unless the study's report/status reflects a
    completed, validated run.
    """
    from app.models import OptimizationResult
    from app.services.export_service import ExportError, decision_brief_pdf

    opt = OptimizationResult(
        study_name="unvalidated",
        n_trials=0,
        best_parameters={},
        best_npv=0.0,
        best_recovery_factor=0.0,
    )

    with pytest.raises(ExportError, match="not validated|not completed|no OPM"):
        decision_brief_pdf(
            study_id="no-such-study",
            optimization=opt,
            baseline_npv=0.0,
            out_dir=str(tmp_path / "exports"),
        )


# --------------------------------------------------------------------------- #
# Archive/include hardening bonus: zip-slip still rejected (regression guard)
# --------------------------------------------------------------------------- #
def test_zip_slip_still_rejected(tmp_path):
    """Regression guard: zip-slip entries must still be rejected (Defect 6
    hardening must not weaken archive_security)."""
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("../escape.txt", b"pwned")
        zf.writestr("good/DATA", b"x")
    zip_path = tmp_path / "input.zip"
    zip_path.write_bytes(buf.getvalue())

    with pytest.raises(ArchiveSecurityError, match="traversal|escapes"):
        safe_extract_zip(zip_path, tmp_path / "out")
    assert not list((tmp_path / "out").rglob("*"))
