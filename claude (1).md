# CLAUDE.md — Autonomous Upstream Oil & Gas Reservoir Surrogate & Field Development Copilot

> **Role for Claude Code:** You are the lead systems architect, petroleum simulation engineer, and full-stack builder for **PetroFlow AI**, an autonomous, agentic web platform for upstream oil and gas **Field Development Planning (FDP)**, **Well Placement Optimization**, and **AI-Accelerated Reservoir Simulation**. Read this entire specification before writing code. Build cleanly, test rigorously, analyze all outputs, and fix any failures autonomously before declaring completion.

---

## 1. Project Mission & Core Problem

Traditional full-physics finite-volume reservoir simulators (Eclipse, CMG, OPM Flow) take **hours to days per run**, bottlenecking well placement optimization, history matching, and uncertainty quantification.

**What you are building:**
An autonomous, hands-off **"Drop Data → Audit → Optimize → Validate → Decide"** web application that:

1. Presents a clear required-data checklist to the reservoir engineer.
2. Accepts bulk field data uploads (`.zip` or folder of `.DATA`, `.INC`, `.GRDECL`, CSV/Excel production history, PDF well/geology reports).
3. **Autonomously audits completeness** (checking `INCLUDE` trees, grid/PVT/saturation tables, `METRIC`/`FIELD` unit systems, and economics). If critical physics files are missing, it **blocks and prompts only for the missing items**—never silently inventing rock or fluid properties.
4. Once complete, runs **hands-off in the background** using a multi-agent architecture:
   * Generates Design-of-Experiments (DOE) perturbations via `pycopm` / Python and runs **OPM Flow** samples.
   * Trains a fast **AI Surrogate** (NVIDIA PhysicsNeMo / PyTorch FNO on GPU, with automatic lightweight PyTorch/XGBoost proxy fallback on CPU-only machines).
   * Runs **1,000+ Bayesian optimization iterations** in seconds to maximize **NPV** and **Recovery Factor** under water-cut and bottom-hole pressure (BHP) constraints.
   * Validates the **top 3 candidates** back inside full-physics **OPM Flow**.
   * Delivers an interactive **3D WebGL + Charting Decision Dashboard** with **P10/P50/P90** uncertainty bands, **tornado sensitivity charts**, a **post-run "What-If" Q&A copilot**, and **exportable `.DATA` schedule patches + PDF decision briefs**.

---

## 2. True Multi-Agent Architecture

Implement a **Supervisor–Worker Agentic Architecture** using **LangGraph** (with persistent SQLite/PostgreSQL state checkpointing) so the system can dynamically spawn, coordinate, and retry specialized sub-agents without user interference:

1. **Supervisor / Orchestrator Agent**
   * Manages the study state machine (`INTAKE` → `AUDIT` → `AWAITING_GAPS` → `DOE_SAMPLING` → `SURROGATE_TRAINING` → `OPTIMIZATION` → `PHYSICS_VALIDATION` → `REPORTING` → `COMPLETED`).
   * Spawns parallel or sequential worker agents, tracks job telemetry, and emits real-time WebSocket/SSE events to the frontend.
2. **Data Intake & Audit Agent**
   * Unpacks uploads safely, walks `.DATA` `INCLUDE` references, validates `RUNSPEC`/`GRID`/`PROPS`/`SOLUTION`/`SCHEDULE` keywords, detects unit systems (`METRIC` vs `FIELD` vs `LAB`), and calls the NVIDIA NIM multimodal model (`nvidia/nemotron-3.5-super-vl-120b-a12b`) on uploaded PDFs/images (well logs, geological maps, completion diagrams) to extract constraints.
   * Outputs a structured `AuditReport` JSON: `{is_complete, unit_system, missing_files, warnings, extracted_constraints, economics_defaults_used}`.
3. **DOE & Simulation Runner Agent**
   * Uses Latin Hypercube Sampling (LHS) to generate parameter/well-location perturbations in `.DATA` decks.
   * Executes **OPM Flow** subprocesses in a bounded worker pool, parses `.SMSPEC`/`.UNSMRY` summary outputs, normalizes units, and flags non-convergent runs.
4. **Surrogate Modeling Agent**
   * Trains a Fourier Neural Operator (FNO) surrogate (using `physicsnemo` / `torch` when CUDA GPU is available, or a fast CPU-compatible PyTorch MLP/UNet + XGBoost proxy when running on CPU) on the OPM Flow dataset.
   * Logs held-out validation metrics (`R²`, `RMSE`, relative L2 error on oil rate, water cut, and pressure).
5. **Optimization & Economics Agent**
   * Uses `Optuna` (TPE / GP-BO) over the sub-second surrogate to explore 1,000+ well configurations and injection/production controls.
   * Computes **NPV**, **CAPEX/OPEX payback**, **Recovery Factor**, **P10/P50/P90** Monte Carlo distributions, and **Tornado Sensitivity** drivers (oil price, CAPEX, permeability, water-handling cost).
   * Dispatches the top 3 configurations back to the **Simulation Runner Agent** for full-physics OPM Flow verification.
6. **QA / Self-Healing Critic Agent**
   * Enforces **petroleum physics guardrails** (rejects/flags negative pressures, water cut outside `[0, 1]`, or material-balance violations).
   * Monitors solver divergence and surrogate drift (if top-3 OPM Flow validation diverges >10% from surrogate prediction, triggers active-learning re-sampling).

---

## 3. Production Upstream O&G Standards & Guardrails

To make the platform credible for real subsurface engineering teams, enforce these domain standards:

* **Strict Unit Normalization (`RUNSPEC` Detection):** Automatically detect `FIELD` (`stb/d`, `psia`, `ft`) vs `METRIC` (`sm³/d`, `barsa`, `m`) from the `.DATA` deck. Store canonical SI/internal units in the backend and display explicit unit badges on every chart axis and KPI card. Never silently mix units.
* **Physics & Material-Balance Sanity Checks:** Validate that predicted cumulative oil + water + gas respects reservoir voidage and physical bounds (`0 <= WCT <= 1`, `P_bhp > 0`). Flag any surrogate extrapolation outside the DOE hull.
* **Reproducibility & Audit Manifest (`study_manifest.json`):** Every completed study must persist an immutable manifest containing random seeds, OPM Flow version, `.DATA` SHA-256 hashes, surrogate validation `R²`/`RMSE`, economic assumptions, and NIM reasoning traces—essential for reserves/FDP peer reviews.
* **Actionable Engineering Exports:** Provide one-click downloads for:
  1. **Optimized `SCHEDULE` `.INC` / `.DATA` patch** (ready to drop into Eclipse, OPM Flow, or ResInsight).
  2. **Executive FDP Decision Brief (PDF)** summarizing baseline vs. optimized NPV, P10/P50/P90, and well coordinates.
  3. **Time-Series & Economics CSV**.

---

## 4. NVIDIA NIM API Integration & Strict 40 RPM Rate Limiter

All LLM, vision-language (PDF/diagram reading), and reasoning calls must use the **NVIDIA NIM OpenAI-compatible API** with a **hard global rate limit of 40 requests per minute (RPM)**.

### Exact Client Configuration

```python
import os
from openai import AsyncOpenAI

client = AsyncOpenAI(
    base_url="https://integrate.api.nvidia.com/v1",
    api_key=os.environ["NVIDIA_API_KEY"],
)

# Standard call pattern with thinking enabled & streaming
completion = await client.chat.completions.create(
    model="nvidia/nemotron-3.5-super-vl-120b-a12b",
    messages=messages,
    temperature=1,
    top_p=0.95,
    max_tokens=16384,
    parallel_tool_calls=True,
    seed=42,
    extra_body={"chat_template_kwargs": {"enable_thinking": True}},
    stream=True,
)
```

### Mandatory Rate-Limiting & Resilience Rules (`<= 40 RPM`)

Because multiple spawned agents share one `NVIDIA_API_KEY`, **never call the API directly**. Route every call through a centralized `NimGateway` service (`backend/app/services/nim_gateway.py`):

* **Global Token-Bucket Limiter:** Cap at **35 RPM** (5 RPM safety margin below 40 RPM) using Redis (or an in-process `asyncio` token bucket when running single-node tests) so concurrent Celery workers and spawned sub-agents cannot exceed 40 RPM.
* **Retry & Backoff:** Automatically handle HTTP `429` and `5xx` with exponential backoff + jitter and `Retry-After` respect.
* **Prompt & Response Caching:** Hash `(model, messages, tools)` in Redis/SQLite so repeated audit/schema queries or retries do not burn RPM quota.
* **Batching:** Combine multi-page PDF/image analysis into batched multimodal messages where feasible rather than firing 1 request per page.
* **Thinking Trace Handling:** Capture `delta.reasoning_content` separately from `delta.content`, store reasoning traces for auditability, and stream concise status updates to the UI.

---

## 5. Tech Stack (High-End Smooth UI + Robust Secure Backend)

### Frontend (Smooth 60 FPS Simulation UI + Security)

* **Framework:** **Next.js 15 (App Router)** + **TypeScript (strict mode)** + **Tailwind CSS** + **shadcn/ui** (dark-first precision engineering aesthetic, clean typography, zero clutter).
* **Smooth, Non-Laggy Visualizations (WebGL / Canvas — NO heavy DOM/SVG for large data):**
  * **3D Reservoir Grid & Saturation Plume Viewer:** **Three.js / `@react-three/fiber`** using **`THREE.InstancedMesh` or custom BufferGeometry shaders** so rendering 50,000–200,000 active grid cells and scrubbing timesteps runs smoothly at 60 FPS without freezing the browser. Include layer slicing (`K`-index), property toggle (Porosity / Permeability / Water Saturation / Pressure), and well trajectory pins.
  * **High-Density Engineering Charts:** **Apache ECharts (`echarts` with `renderer: 'canvas'`)** or **Plotly WebGL (`scattergl`)** for production curves, water cut, optimization convergence (1,000+ points), tornado sensitivity bars, and P10/P50/P90 fan charts.
  * **Post-Run "What-If" Copilot Drawer:** Allows engineers to ask follow-up questions (*"What if oil drops to $55/bbl?"* or *"Why did well P-4 move?"*) backed by cached surrogate + economics calculations.
  * **Real-Time Agentic Telemetry:** Native **Server-Sent Events (SSE)** or **WebSockets** displaying live spawned agents, OPM Flow progress, and current NIM RPM headroom.
* **Frontend Security:**
  * Never expose `NVIDIA_API_KEY` to the client; all AI calls proxy through FastAPI.
  * Validate file extensions and sizes client-side and server-side; sanitize all rendered LLM markdown/output (no raw `dangerouslySetInnerHTML`).

### Backend (Robust, Scalable, Sandboxed)

* **API Server:** **FastAPI** + **Pydantic v2** (strict input/output validation) + `/healthz` & `/readyz` endpoints + `structlog` JSON logging.
* **Task Queue & Orchestration:** **Celery + Redis** (with a local `CELERY_TASK_ALWAYS_EAGER=true` / `ThreadPool` dev fallback if Redis is absent during unit testing) + **LangGraph** for agent state persistence.
* **Simulation & ML Engine:** `opm` / `opm-simulators` (**OPM Flow**), `pycopm`, `resdata` (or `opm.io`), `torch`, `optuna`, `numpy`, `scipy`, `pandas`, `pypdf` / `pdf2image` (for feeding PDF pages to `nemotron-3.5-super-vl-120b-a12b`).
* **Backend Security Hardening:**
  * **Zip-Slip & Path Traversal Prevention:** Validate every archive entry path with `Path.resolve()` inside the study sandbox directory before extraction; reject symlinks, `..`, and oversized bombs.
  * **Subprocess Isolation:** Never use `shell=True` when invoking `flow` (OPM Flow). Pass explicit argument lists, enforce per-run timeouts and memory/CPU caps, and sanitize `.DATA` filenames.

---

## 6. Claude Code Project Skills (Create in `.claude/commands/`)

Create these reusable Claude Code slash-command skills inside `.claude/commands/` during Phase 1 so you (and the user) can invoke them anytime during development and maintenance:

1. **`.claude/commands/audit-deck.md` (`/audit-deck`)**
   * Runs the `intake_agent` validator against any target `.DATA` deck, reports `RUNSPEC` unit system, missing `INCLUDE` files, well counts, and active grid cell count.
2. **`.claude/commands/benchmark-surrogate.md` (`/benchmark-surrogate`)**
   * Runs a benchmark comparing OPM Flow runtime vs. surrogate inference + top-3 validation on `spe1` or `spe9`, printing `R²`, relative L2 error, material-balance check, and speedup factor.
3. **`.claude/commands/verify-all.md` (`/verify-all`)**
   * Executes backend `pytest`, frontend `typecheck` + `lint` + `build`, and Playwright E2E tests (including WebGL canvas + SSE + zero console error checks), automatically summarizing failures and fixing root causes.

---

## 7. Public Data Sources & Testing Strategy

You do **not** need proprietary operator data. Use these open-licensed industry benchmarks, and include a `scripts/fetch_datasets.py` script to download them automatically:

1. **`spe1` (Fast Smoke & CI Test — seconds per run)**
   * Source: `https://github.com/OPM/opm-data/tree/master/spe1`
   * 2-well gas-injection black-oil model. Use for CI/CD, intake validation tests, and end-to-end pipeline verification.
2. **`spe9` (Core Optimization Benchmark)**
   * Source: `https://github.com/OPM/opm-data/tree/master/spe9`
   * 26-well waterflooding black-oil model. Use to test well-placement/control optimization and surrogate accuracy.
3. **`norne` (Real-Field 3D Surrogate Benchmark)**
   * Source: `https://github.com/OPM/opm-data/tree/master/norne` (see `https://opm-project.org/?page_id=559`)
   * Real faulted corner-point reservoir model from the Norwegian Sea with heterogeneous permeability and history-matching controls.
4. **Equinor Volve Field Dataset (Full End-to-End Validation + PDFs)**
   * Source: `https://www.equinor.com/energy/volve-data-sharing` and Eclipse model mirror `https://github.com/f0nzie/volve_eclipse_reservoir`
   * Real production history (2008–2016), PDF reports (ideal for testing the NIM multimodal PDF reader), and a 183,545-active-cell Eclipse model.

---

## 8. Repository Structure

Scaffold the project with this clean separation of concerns:

```text
petroflow-ai/
├── CLAUDE.md
├── .claude/
│   └── commands/
│       ├── audit-deck.md
│       ├── benchmark-surrogate.md
│       └── verify-all.md
├── docker-compose.yml              # FastAPI, Celery worker, Redis, Next.js, OPM Flow
├── scripts/
│   └── fetch_datasets.py           # Downloads spe1, spe9, norne from OPM/opm-data
├── backend/
│   ├── pyproject.toml
│   ├── app/
│   │   ├── main.py                 # FastAPI entrypoint, /healthz, CORS, SSE/WS endpoints
│   │   ├── config.py               # Env vars, RPM limits, sandbox paths
│   │   ├── agents/
│   │   │   ├── supervisor.py       # LangGraph orchestrator spawning worker agents
│   │   │   ├── intake_agent.py     # .DATA INCLUDE tree auditor + unit check + NIM PDF
│   │   │   ├── simulation_agent.py # LHS DOE + OPM Flow runner & parser
│   │   │   ├── surrogate_agent.py  # PhysicsNeMo FNO / PyTorch proxy trainer
│   │   │   ├── optimizer_agent.py  # Optuna BO + NPV/P10-P50-P90 + Tornado + Top-3
│   │   │   └── critic_agent.py     # Physics guardrails, drift detection & re-sampling
│   │   ├── services/
│   │   │   ├── nim_gateway.py      # AsyncOpenAI + 35 RPM token bucket + cache + retry
│   │   │   ├── archive_security.py # Zip-slip & path traversal safe extractor
│   │   │   ├── opm_wrapper.py      # Subprocess-safe OPM Flow & deck perturber
│   │   │   └── export_service.py   # .DATA schedule patch, PDF brief & CSV exporter
│   │   └── workers/
│   │       └── celery_app.py       # Background autonomous job execution
│   └── tests/
│       ├── test_nim_rate_limiter.py
│       ├── test_archive_security.py
│       ├── test_intake_audit.py
│       ├── test_physics_guardrails.py
│       ├── test_e2e_spe1_pipeline.py
│       └── test_e2e_spe9_optimization.py
└── frontend/
    ├── package.json
    ├── src/
    │   ├── app/                    # Next.js App Router pages
    │   ├── components/
    │   │   ├── DropZoneAudit.tsx   # Checklist + drag-drop + gap-prompting modal
    │   │   ├── AgentTimeline.tsx   # Live SSE multi-agent status & RPM meter
    │   │   ├── Reservoir3DView.tsx # Three.js InstancedMesh 3D grid & plume scrubber
    │   │   ├── EconomicsCharts.tsx # ECharts Canvas P10/P50/P90, Tornado & NPV charts
    │   │   └── CopilotDrawer.tsx   # Post-run "What-If" Q&A + export buttons
    └── tests/
        └── e2e.spec.ts             # Playwright UI + WebGL + upload-to-dashboard tests
```

---

## 9. Mandatory Build, Test, Analyze & Self-Heal Workflow

Follow this exact execution loop. **Do not stop at writing code—run every test, analyze the results, and fix any issues until all checks pass.**

### Phase 1: Scaffold, Skills & Environment Check

1. Check local tools (`python3`, `node`, `docker`, `flow` / OPM Flow, `nvidia-smi`).
2. Create the `.claude/commands/` skills (`audit-deck.md`, `benchmark-surrogate.md`, `verify-all.md`).
3. If `OPM Flow` (`flow`) is not installed natively on the host, configure a lightweight Docker service (`opm-simulators`) or install via `apt`/conda inside Docker so the Simulation Agent can run real `.DATA` decks.
4. Run `scripts/fetch_datasets.py` to pull `spe1` and `spe9` locally for testing.

### Phase 2: Build Core Backend, Agentic Pipeline & NIM Gateway

1. Implement `nim_gateway.py` first and verify with `pytest` that:
   * Concurrent bursts of 50 simulated agent calls are throttled strictly below **40 RPM** (target 35 RPM).
   * A live smoke test with `NVIDIA_API_KEY` (if set in env) succeeds using `nvidia/nemotron-3.5-super-vl-120b-a12b` with `enable_thinking=True`.
2. Implement `archive_security.py` and `intake_agent.py`; test both complete (`spe1`) and intentionally broken (missing `.INC` file, zip-slip attack path, mixed units) uploads.
3. Implement `simulation_agent.py`, `surrogate_agent.py`, `optimizer_agent.py`, `critic_agent.py`, and `export_service.py` wired into the LangGraph `supervisor.py`.

### Phase 3: Build High-End Frontend

1. Build the Next.js + TypeScript + Tailwind + shadcn/ui frontend.
2. Verify `Reservoir3DView.tsx` renders 3D cell grids using `InstancedMesh` smoothly (no frame drops during `K`-layer or timestep scrubbing) and `EconomicsCharts.tsx` renders Canvas-based ECharts (including P10/P50/P90 and Tornado charts).
3. Run `npm run typecheck`, `npm run lint`, and `npm run build`—fix every TypeScript or build error.

### Phase 4: End-to-End Testing, Result Analysis & Self-Healing

Run `/verify-all` (the full verification suite) and **inspect the actual outputs**:

1. **Backend Unit & Integration Tests (`pytest -v`):**
   * Verify zip-slip rejection, missing-file gap detection, 35 RPM throttling, physics bounds guardrails, and NPV/P10-P50-P90 math.
   * Run the autonomous pipeline end-to-end on **`spe1`** (fast) and **`spe9`** (optimization).
2. **Analyze Simulation & AI Quality Metrics:**
   * Check that OPM Flow converges cleanly without silent non-zero exit codes.
   * Check surrogate validation `R²` and relative error; if error > 10%, tune sampling/features and re-verify.
   * Confirm the top-3 OPM Flow validation run improves objective (NPV / cumulative oil) over the baseline deck and produces valid `.DATA` schedule + PDF exports.
3. **Frontend E2E Tests (`npx playwright test`):**
   * Test uploading a zip with a missing `.INC` file → confirm the UI displays the exact gap prompt.
   * Test uploading complete `spe1` → confirm autonomous execution streams progress via SSE and renders the 3D WebGL viewer + charts with **zero console errors** and **zero uncaught page errors**.
4. **Fix Loop:** If any test fails, any OPM Flow run errors, any NIM call exceeds rate limits, or any UI chart/WebGL canvas fails to render, **read the full traceback/logs, fix the root cause, and re-run the failing suite** until 100% of checks pass. Finally, summarize the verified test results, performance metrics, and how to launch the app.