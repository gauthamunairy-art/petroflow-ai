# PetroFlow AI — Local Run & Test Instructions

## Overview
PetroFlow is an agentic web platform for upstream oil & gas Field Development Planning. Backend = FastAPI + LangGraph state machine (INTAKE→AUDIT→DOE→SURROGATE→OPTIMIZATION→CRITIC→REPORTING→COMPLETED). Frontend = Next.js 15 (shadcn/ui, Three.js, echarts). All AI calls proxy through the FastAPI/NIM gateway — `NVIDIA_API_KEY` is never exposed to the browser.

---

## 1. Backend — run locally

From `C:\Users\gauth\Documents\Project_002\backend`:

```bash
# Copy env template (fill in your NVIDIA_API_KEY — NEVER commit .env)
cp .env.example .env
# edit .env and set NVIDIA_API_KEY=your-nvapi-key

# Install deps (if not already installed)
pip install -e .

# Run the API (port 8000)
uvicorn app.main:app --reload --port 8000
```

Endpoints:
- `GET http://localhost:8000/healthz`
- `POST http://localhost:8000/studies` (upload a `.DATA` deck or `.zip` of deck + includes)
- `GET http://localhost:8000/studies/{id}`
- `GET http://localhost:8000/studies/{id}/events` (SSE telemetry stream)

Docker alternative: `docker-compose up` from the project root (needs `NVIDIA_API_KEY` in env).

---

## 2. Frontend — run locally

From `C:\Users\gauth\Documents\Project_002\frontend`:

```bash
npm install
npm run dev        # connects to http://localhost:8000
```

The frontend calls the backend API only; it never reads `NVIDIA_API_KEY`.

---

## 3. Run the test suite

From `C:\Users\gauth\Documents\Project_002\backend`:

```bash
# Full suite
python -m pytest -p no:cacheprovider --tb=short

# Individual modules
python -m pytest tests/test_archive_security.py tests/test_intake_audit.py tests/test_economics.py tests/test_physics_guardrails.py tests/test_e2e_spe1_pipeline.py -p no:cacheprovider --tb=short
```

Expected results:
| Module | Status |
|---|---|
| test_archive_security.py | 7/7 PASS |
| test_intake_audit.py | 5/5 PASS |
| test_economics.py | 6/6 PASS |
| test_physics_guardrails.py | 5/5 PASS |
| test_e2e_spe1_pipeline.py | 1/1 PASS (COMPLETED, valid p50_npv, top3>=1, zero violations) |
| test_nim_rate_limiter.py | hangs — pre-existing `asyncio.run()` nesting conflict in sync tests, NOT caused by current changes |

Frontend checks (from `frontend/`):
```bash
npx tsc --noEmit   # zero errors
npm run build       # 4/4 static pages
```

---

## 4. Live E2E smoke test (HTTP + SSE)

```bash
# 1. Start backend: uvicorn app.main:app --reload --port 8000
# 2. In another terminal, from project root:
cd backend
curl -s -X POST http://localhost:8000/studies -F "file=@spe1_deck.zip"   # zip contains spe1.DATA + props.inc
# returns {"study_id":"...","status":"INTAKE"}
# 3. Poll: curl http://localhost:8000/studies/{study_id}   -> status COMPLETED
# 4. Stream: curl -N http://localhost:8000/studies/{study_id}/events   -> SSE status events
```

Verified outcome on a spe1-like deck: status=COMPLETED, violations=[], top3=3, p50_npv=202206581.83, best_npv=218428113.90.

---

## Security constraints (read before running)
- `NVIDIA_API_KEY` must never be committed to any file (`.env` is local-only).
- Never expose `NVIDIA_API_KEY` to the frontend — all AI calls proxy through FastAPI/NimGateway.
- Zip-slip, path-traversal, symlink, and size-bomb prevention are enforced in `archive_security.py`.
- No `shell=True` for subprocess (OPM Flow runs via safe arg-list execution).
- OPM Flow / GPU / Redis are likely absent locally → the backend degrades gracefully to in-process synthetic OPM fallback with clear errors.
