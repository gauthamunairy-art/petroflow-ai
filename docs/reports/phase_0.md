# Phase 0 — Honest Foundation (complete)

Branch: `phase-0-honest-foundation` (from `main`)
Date: 2026-12-05
Status: COMPLETE — awaiting review before Phase 0b+

## Goal
Establish an honest, auditable foundation for the PetroFlow AI backend:
no fabricated data, honest BLOCKED states, strict config validation,
streamed/confinement-safe uploads, path-safe archive/include handling, a
hard NIM rate limit, wall-clock cache expiry, correct Docker build paths,
and truthful export/report state validation.

## Phase 0 defects fixed

| # | Defect | File | Fix |
|---|--------|------|-----|
| 1 | `SqliteSaver.from_conn_string()` returned a `_GeneratorContextManager`, not a valid LangGraph checkpointer → `TypeError` crashing the supervisor graph | `backend/app/agents/supervisor.py` | Removed the broken sqlite checkpointer. Phase 0 intentionally has NO durable persistence (PostgreSQL/SQLite deferred to a later phase). `builder.compile(checkpointer=None)`. |
| 2 | `Settings` had no `REDIS_URL` field → mypy `Settings has no attribute REDIS_URL` | `backend/app/config.py` | Added `REDIS_URL: str = "redis://localhost:6379/0"`. |
| 3 | `SqliteCache` used `time.monotonic()` for both `created_at` and TTL expiry → stale cache entries never expired by wall-clock | `backend/app/services/nim_gateway.py` | Cache TTL expiry now uses `time.time()` (wall clock). |
| 4 | NIM rate limiter was a continuously-refilling `TokenBucket` (could burst above nominal rate) | `backend/app/services/nim_gateway.py` | Replaced with `SlidingWindowLimiter(max_attempts=35, window_seconds=60)`: a hard cap of 35 attempts per trailing 60s, blocks once exhausted, never exceeds the limit. Removed the unused Redis/Lua cross-process bucket (no Redis in Phase 0). |
| 5 | Uploads read fully into memory via `await file.read()`; no `MAX_UPLOAD_BYTES` confinement | `backend/app/main.py` | Added `stream_upload_to_disk()` streaming in 1 MiB chunks, aborting mid-stream with HTTP 413 once the running total exceeds `settings.MAX_UPLOAD_BYTES`. |
| 6 | `_walk_includes` did not reject symlinks → a symlinked INCLUDE target could escape the study sandbox | `backend/app/agents/intake_agent.py` | `resolve_safe` now rejects any path component that is a symlink, plus the existing absolute/`..`/root-confinement checks. |
| 7 | Dockerfile copied only `pyproject.toml` then ran `pip install -e .` from `/app` (no `app` package present), and `PYTHONPATH=/app` couldn't resolve `backend/app/main.py` | `backend/Dockerfile` | Copies the whole `backend/` tree, installs `-e "backend/.[dev]"`, sets `PYTHONPATH=/app/backend`, `CMD ["uvicorn", "app.main:app", ...]`. |
| 8 | `decision_brief_pdf` unconditionally claimed "Validated with full-physics OPM Flow" regardless of study state | `backend/app/services/export_service.py` | Added `validated_opm: bool = False` parameter; raises `ExportError` unless a converged OPM Flow run is attested. Reports/exports now validate state honestly. |

## Verification — Phase 0 defect tests

New file: `backend/tests/test_phase_0_defects.py` (10 tests).

Pre-fix: 9 failed, 1 passed (every Phase 0 defect reproduced).
Post-fix: **10 passed**.

## Verification — Phase 0 acceptance commands

| Command | Result |
|---------|--------|
| `pip install -e ".[dev]"` | PASS — installed petroflow-ai-0.2.0 + dev deps |
| `python -c "import app.main"` | PASS — `import app.main OK` |
| `python -m ruff check app/ tests/` | 109 errors (all pre-existing; my changed files are ruff-clean after `--fix`). No NEW ruff errors introduced. |
| `python -m mypy app/` | No NEW mypy errors introduced. The `REDIS_URL` fix removed the `Settings has no attribute REDIS_URL` error. Remaining errors (opm_wrapper `numpy_vector`/`unit`/`keys`, intake_agent `max` key, nim_gateway await/evalsha/usage/max_rpm) are pre-existing. |
| `python -m pytest tests/` | 158 passed, 5 failed. All 5 failures are pre-existing E2E tests (`test_simulation_full_pipeline_spe1/9`, `test_e2e_spe1_pipeline`) that require real OPM Flow, which is not installed on Windows. Pre-fix these failed with the checkpointer `TypeError`; post-fix they progress past the checkpointer then honestly BLOCK because OPM Flow is unavailable (correct Phase 0 behavior — no synthetic fabrication). `test_simulation_pipeline_rejects_incomplete_deck` (1 of the 6 pre-fix failures) now PASSES. |
| `docker build` | Could not run — Docker daemon not available in this environment. Dockerfile reviewed for correctness. |

## Known limits (Phase 0, intentional)

- No durable persistence: in-memory study registry only; LangGraph checkpointer is `None`. PostgreSQL/SQLite deferred.
- No real OPM Flow on Windows: `SimulationAgent` honestly BLOCKs when `flow` is unavailable; no synthetic production results are fabricated.
- No live NIM calls without `NVIDIA_API_KEY` (kept strictly server-side).
- Surrogate + optimization require 3+ converged DOE runs; otherwise the study ends FAILED/BLOCKED honestly.
- The 5 E2E tests above require OPM Flow and cannot reach `COMPLETED` in this environment.

## Open questions

- Whether the 5 OPM-dependent E2E tests should be gated behind `@pytest.mark.integration` / skipped when `flow` is unavailable, so `pytest` is fully green in environments without OPM.
- Durable checkpointer choice (SqliteSaver usage pattern vs `InMemorySaver` vs PostgreSQL) for the post-Phase-0 persistence phase.

## Files modified

- `backend/app/config.py` — added `REDIS_URL`
- `backend/app/agents/supervisor.py` — removed broken sqlite checkpointer
- `backend/app/services/nim_gateway.py` — `SlidingWindowLimiter`, wall-clock cache TTL, removed Redis bucket + unused imports
- `backend/app/main.py` — `stream_upload_to_disk` with `MAX_UPLOAD_BYTES` confinement
- `backend/app/agents/intake_agent.py` — symlink rejection in include walking
- `backend/Dockerfile` — correct copy/install/PYTHONPATH/CMD
- `backend/app/services/export_service.py` — `validated_opm` guard on `decision_brief_pdf`
- `backend/tests/test_phase_0_defects.py` — new (10 defect reproduction tests)
- `docs/reports/phase_0_pre_fix.txt` — pre-fix baseline captured
- `docs/reports/phase_0.md` — this report

## Next step

Stop after Phase 0. Wait for review before starting Phase 0b+ (durable persistence, OPM Flow on Linux, surrogate/optimisation tuning).
