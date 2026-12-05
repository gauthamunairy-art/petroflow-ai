# PetroFlow AI — Full Application Simulation Test Runbook

Test the **entire application** (backend + frontend + simulation pipeline)
on real oil and gas data (SPE1 / SPE9-style reservoir decks).

> **Prerequisites:** Backend at `http://localhost:8000`, frontend at `http://localhost:3000`.
> See `LOCAL_RUN.md` for server startup commands.

---

## 1. Test Coverage Map

| Layer | Test File | What It Validates |
|-------|-----------|-------------------|
| Backend unit | `tests/test_archive_security.py` | Zip-slip, path traversal, size bomb, symlink prevention |
| Backend unit | `tests/test_intake_audit.py` | Deck parsing, required-section detection, gap identification |
| Backend unit | `tests/test_economics.py` | NPV, recovery factor, tornado sensitivity, P10/P50/P90 |
| Backend unit | `tests/test_physics_guardrails.py` | WCT ∈ [0,1], BHP > 0, surrogate drift, resample |
| Backend unit | `tests/test_nim_rate_limiter.py` | 35 RPM token bucket, async-safe |
| **Simulation E2E** | `tests/test_simulation_full_pipeline_spe1.py` | Full pipeline on SPE1-style deck → COMPLETED |
| **Simulation E2E** | `tests/test_simulation_full_pipeline_spe9.py` | Full pipeline on SPE9-style deck → COMPLETED |
| **Simulation validation** | `tests/test_simulation_outputs_validation.py` | NPV, P10/P50/P90 ordering, tornado, top-3, guardrails, surrogate R²/RMSE |
| **Gap recovery** | `tests/test_simulation_gap_recovery.py` | AWAITING_GAPS → /gaps endpoint → resume → COMPLETED |
| Frontend E2E | `frontend/e2e.spec.ts` | Gap prompt UI, live progress to COMPLETED, Three.js + ECharts zero errors |

---

## 2. Run the Full Backend Simulation Test Suite

From `C:\Users\gauth\Documents\Project_002\backend` (no server needed):

```powershell
# PowerShell
.\run_simulation_tests.ps1
```

```bash
# Git Bash
./run_simulation_tests.sh
```

Or run pytest directly:

```bash
python -m pytest tests/ -v --tb=short -p no:cacheprovider
```

**Expected:** All tests pass. Simulation E2E tests use the synthetic OPM fallback
when `flow` is not installed, so they run without OPM Flow / Docker.

---

## 3. Run Simulation E2E Tests Individually

### SPE1-style deck (20×20×5 grid, 2 producers)

```bash
python -m pytest tests/test_simulation_full_pipeline_spe1.py -v
```

### SPE9-style deck (30×30×8 grid, 3 producers + 2 injectors)

```bash
python -m pytest tests/test_simulation_full_pipeline_spe9.py -v
```

### Simulation output validation (NPV, P10/P50/P90, tornado, top-3, guardrails)

```bash
python -m pytest tests/test_simulation_outputs_validation.py -v
```

### Gap recovery (AWAITING_GAPS → /gaps → resume)

```bash
python -m pytest tests/test_simulation_gap_recovery.py -v
```

---

## 4. Run Frontend E2E Tests (requires both servers)

Start both servers first:

```powershell
# Terminal 1 — backend
cd backend
uvicorn app.main:app --reload --port 8000

# Terminal 2 — frontend
cd frontend
npm run dev
```

Then run Playwright E2E:

```bash
# From frontend/
npx playwright test
```

**The 3 E2E tests:**

| Test | What it does |
|------|-------------|
| (a) missing-file gap prompt | Uploads `spe1_incomplete.zip` → verifies gap dialog appears |
| (b) live progress to COMPLETED | Uploads `spe1_complete.zip` → waits for `/completed/i` status |
| (c) Three.js + ECharts zero errors | Verifies ≥2 canvases, WebGL context, zero console/page errors |

---

## 5. Test Real Oil & Gas Data via the Frontend UI

1. Open `http://localhost:3000` in your browser
2. Click **"Choose Files"** in the Field Data Intake card
3. Select one of the test data zips:
   - `backend/test_data/` — contains `spe1_simulation.DATA` + `spe1_simulation_props.inc`
   - Package them into a zip yourself, or use the existing fixtures:
     - `backend/spe1_complete.zip` — complete deck (→ COMPLETED)
     - `backend/spe1_incomplete.zip` — missing props.inc (→ AWAITING_GAPS → gap prompt)
4. Watch the **Agent Timeline** progress through:
   INTAKE → AUDIT → DOE_SAMPLING → SURROGATE_TRAINING → OPTIMIZATION → PHYSICS_VALIDATION → REPORTING → COMPLETED
5. When COMPLETED, the **Reservoir 3D View** populates with the Three.js canvas and
   the **Economics & Uncertainty** charts render with ECharts canvases.

---

## 6. Test Gap Recovery via the Frontend

1. Upload `backend/spe1_incomplete.zip` (missing `props.inc`)
2. The Agent Timeline shows `AWAITING_GAPS`
3. A **"Submit missing files"** button appears in the intake card
4. Click it → gap dialog opens showing missing files
5. Upload the missing `props.inc` file
6. Study resumes and progresses to COMPLETED

This tests the `POST /studies/{id}/gaps` endpoint end-to-end through the UI.

---

## 7. Verify Simulation Output Metrics

When a study reaches COMPLETED, check the report via:

```bash
curl http://localhost:8000/studies/{study_id} | python -m json.tool
```

Expected report fields:

| Field | Expected |
|-------|----------|
| `status` | `"COMPLETED"` |
| `doe_runs` | > 0 (e.g., 12 synthetic runs) |
| `converged_runs` | == doe_runs |
| `surrogate_metrics.r2` | dict with positive values (e.g., oil_rate ≈ 0.91) |
| `surrogate_metrics.rmse` | dict with finite non-negative values |
| `best_npv` | non-zero, positive for profitable decks |
| `p10_npv` ≤ `p50_npv` ≤ `p90_npv` | ordered Monte Carlo percentiles |
| `top3` | 1–3 candidates, ranked, descending NPV |
| `violations` | `[]` (empty — no physics guardrail breaches) |
| `drift_detected` | `false` |

---

## 8. Test Data Files

| File | Description |
|------|-------------|
| `backend/test_data/spe1_simulation.DATA` | SPE1-style deck (20×20×5, 2 producers) |
| `backend/test_data/spe1_simulation_props.inc` | PVT/rock properties for SPE1 |
| `backend/test_data/spe9_simulation.DATA` | SPE9-style deck (30×30×8, 3 producers + 2 injectors) |
| `backend/test_data/spe9_simulation_props.inc` | PVT/rock properties for SPE9 |
| `backend/spe1_complete.zip` | Pre-packaged complete SPE1 deck for frontend upload |
| `backend/spe1_incomplete.zip` | Missing props.inc (triggers AWAITING_GAPS) |
| `backend/spe1_minimal_incomplete.zip` | Missing required sections |

To package a deck for frontend upload:

```bash
cd backend/test_data
zip spe1_simulation.zip spe1_simulation.DATA spe1_simulation_props.inc
```

---

## 9. CI / Automation

For CI pipelines, run everything in order:

```bash
# 1. Backend tests (no server needed)
cd backend
python -m pytest tests/ -v --tb=short

# 2. Typecheck + build frontend
cd ../frontend
npx tsc --noEmit
npm run build

# 3. E2E (requires both servers running)
npx playwright test
```

---

## 10. Known Limitations

- **OPM Flow:** Not installed locally; `SimulationAgent` uses a deterministic
  synthetic fallback. All E2E assertions pass with synthetic data. Install
  `flow` on PATH and restart the backend to test with real OPM Flow runs.
- **Live NIM API:** Requires a valid `NVIDIA_API_KEY`. Without it, the NIM
  gateway is skipped and the pipeline runs in local-only mode. Health check
  (`GET /readyz`) reports `nim.configured: false`.
- **Docker:** `docker-compose up` is the production deployment path but
  requires Docker daemon + network access to GitHub raw content.
