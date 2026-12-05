# PetroFlow AI: Backend Build Specification for Claude Code

**Version 1.1, 5 December 2026** (v1.0 plus the verification pass in Appendix A)
**Repository:** `gauthamunairy-art/petroflow-ai` (audited at commit `014719b`)

---

## 0. How to use this file

### 0.1 For the project owner

1. Save this file as `docs/PETROFLOW_BUILD_SPEC.md` in the repository.
2. Add this to your root `CLAUDE.md` (create it if needed):
   `Read docs/PETROFLOW_BUILD_SPEC.md before any change. Its Section 3 rules override older specs, including "claude (1).md".`
3. Give Claude Code **one phase at a time** (Section 17 has a ready prompt for each). Do not ask for everything in one run.
4. Review each phase's evidence report before starting the next.
5. OPM's Python wheels are **Linux x86-64 only**. On Windows, run the backend in WSL2 or Docker. (`resdata`, which only reads results, does ship Windows wheels; the simulator does not.)
6. Appendix A records what was verified and what was not. Appendix B has a first-light acceptance script and an example work order. Appendix C has the dependency plan. A ready test file, `backend/tests/verification/test_golden_values.py`, accompanies this spec and holds every Section 8 golden value.

### 0.2 Operating rules for Claude Code

- Work on a branch per phase. Small commits. Never commit secrets or user field data.
- Write the test first for every equation and every bug fix.
- Never mark a task done without running it. Paste the command and its output in the phase report.
- If a requirement cannot be met (missing binary, GPU, data, API access), **stop and say so**. Never substitute fake output.
- Do not weaken a test or an acceptance gate to make it pass. Report the failure.
- Verify library APIs against the installed version before use. Do not rely on memory.
- Do not invent engineering constants, correlations, citations or fiscal terms. If unsure, mark `TODO(engineer-review)`.
- End each phase with `docs/reports/phase_N.md`: what was built, commands run, results, known limits, open questions.

---

## 1. Mission and scope

### 1.1 Mission

Build a lightweight, web-based **AI reservoir engineering and field development workbench** in which:

- **Physics engines and audited math models produce every number.**
- **AI agents plan, delegate, run work in parallel, check it, and explain it.**
- A reservoir engineer approves the decisions.

Core loop: `Upload data -> QC -> understand reservoir -> calibrate to history -> forecast with uncertainty -> optimise wells and controls -> evaluate economics -> recommend -> export`

### 1.2 Users

Reservoir, production and well-planning engineers; asset team leads; small operators and consultancies without large commercial licences.

### 1.3 What it is, and what it is not

| It is | It is not (yet) |
|---|---|
| An AI layer over a real open-source full-physics simulator (OPM Flow) | A new simulator written from scratch to rival commercial codes |
| Fast screening, QC, history matching, optimisation and reporting | A certified reserves-booking system |
| Black-oil first; CO2 storage and compositional later | Full compositional, thermal, geomechanics and chemical EOR on day one |
| Decision support with an audit trail | A replacement for engineer sign-off or drilling anti-collision software |

Do not claim parity with Eclipse, CMG or tNavigator in the UI or documents. Claim only what the validation suite proves.

### 1.4 Where time and money can be saved (build in this order)

These are hypotheses to measure, not promised savings. Record baseline hours with a real engineer and compare.

| # | Use case | Engineering pain | What the product does | Metric to record |
|---|---|---|---|---|
| 1 | Deck and data QC | Hours lost to broken includes, units, bad tables | Parse, check, explain, propose fixes | Time to first successful run |
| 2 | Surveillance and fast forecasting | Manual spreadsheets per well | DCA, material balance, CRM, diagnostics across all wells in parallel | Wells analysed per hour; hindcast error |
| 3 | Waterflood optimisation | Injection allocation by habit | CRM screening, then confirmation in OPM | Incremental oil and avoided water in simulation |
| 4 | Assisted history matching | Weeks of manual multiplier tuning | Ensemble smoother with parallel runs | Mismatch reduction; engineer hours |
| 5 | Well placement under uncertainty | Few locations tested on one model | Many locations over many realisations | Expected NPV against engineer's base plan |
| 6 | Development scenario ranking | Slow, inconsistent economics | Same assumptions applied to every case | Time per decision pack |

---

## 2. Current state (audit of the repository)

The existing 29 tests pass (1 skipped). They mostly check that outputs exist, not that they are right. The items below were found by reading the code; those marked **[run]** were also reproduced by running it.

### 2.1 P0: results are not trustworthy

| ID | Where | Defect |
|---|---|---|
| P0-1 | `agents/simulation_agent.py` | Without the `flow` binary, DOE data comes from a formula plus random numbers. The report does not say so. **[run]** |
| P0-2 | `services/opm_wrapper.py::perturb_deck` | On the real SPE1 deck it changed **no values** and added a duplicate `PORO` line. `target_wct` is never applied to any deck. **[run]** |
| P0-3 | `simulation_agent._parse_summary` | Reads binary `.UNSMRY` as text. Parsed key names do not match the fields consumed. |
| P0-4 | `agents/surrogate_agent.py` | MLP trained on 12 synthetic points, 2 held out. Observed R2: oil rate -0.07, BHP -23 to -26. Pipeline continued. **[run]** |
| P0-5 | `agents/critic_agent.py` | Surrogate error of 53% still ended `passed=True`, `COMPLETED`. "Drift" is checked against DOE runs; the top-3 candidates are never re-simulated. **[run]** |
| P0-6 | `agents/intake_agent.py` | A 133-byte deck with no PROPS or SOLUTION completed with NPV about USD 217 million. Missing sections only warn. **[run]** |
| P0-7 | `intake_agent.INCLUDE_RE` | Standard two-line `INCLUDE` / `'file' /` is not detected, so missing files are not reported. **[run]** |
| P0-8 | `agents/optimizer_agent.py` | Well count adds CAPEX but no production, so the optimum is always 1 well. **[run]** `bhp_min` is only a filter, never a simulator control. |
| P0-9 | `optimizer_agent` | "P10/P50/P90" are percentiles of optimiser trials, not uncertainty. Tornado uses a hard-coded 1000 stb/d and 8 wells. Recovery factor assumes 50 MMstb OOIP. Water cut is applied to a rate already called oil rate. |
| P0-10 | `services/export_service.py` | `WCONPROD` records have no `/` terminators and values sit in the wrong item positions (rate lands in RESV, BHP in ALQ). **[run]** The PDF hard-codes "Validated with full-physics OPM Flow". |
| P0-11 | `frontend/.../EconomicsCharts.tsx`, `Reservoir3DView.tsx` | Charts and 3D grid are hard-coded or random, not study results. |

### 2.2 P1: security, correctness, build

| ID | Where | Defect |
|---|---|---|
| P1-1 | `main.py::submit_gaps` | Filename `../../../x` wrote a file outside the study folder. **[run]** |
| P1-2 | `main.py` | No authentication; CORS `*` with credentials; unbounded upload read into memory. |
| P1-3 | `nim_gateway.TokenBucket` | Allowed **69 requests in the first 60 s** against a 40 RPM ceiling. **[run]** Retries are not counted. Limit is per process. |
| P1-4 | `nim_gateway.SqliteCache` | Uses `time.monotonic()` for TTL, which is meaningless across restarts. |
| P1-5 | `supervisor.run_study` | Built with `nim_gateway=None`, so no LLM or vision call happens. |
| P1-6 | `intake_agent` | "Vision" path sends extracted text only; images are ignored. |
| P1-7 | `supervisor._build_graph` | Checkpointer package is not a declared dependency, so persistence is silently off. Studies live in a Python dict. |
| P1-8 | `pyproject.toml` | `pdfminer.six>=202401,<202512` matches no release, so `pip install -e .` fails. **[run]** `sse-starlette`, `celery`, `PyPDF2` are imported but not declared. |
| P1-9 | `Dockerfile`, `docker-compose.yml` | Build context is `./backend` but the file copies `backend/...` and the git-ignored `.claude`. |
| P1-10 | `workers/tasks.py` | Calls `run_study(study_id)` without `upload_path`. |
| P1-11 | Frontend copilot | Calls `/studies/{id}/copilot/ask`, which does not exist. Export functions have no API route. |

### 2.3 Decision

**Keep:** FastAPI, LangGraph, Pydantic, the zip-safety module (extend it), the NIM gateway idea.
**Rewrite:** intake, simulation, surrogate, optimiser, critic, economics, exports, job execution.

---

## 3. Non-negotiable engineering rules

1. **No synthetic results in production.** Fixtures live only under `tests/`. If an engine is unavailable, the study ends `BLOCKED` with the reason.
2. **LLMs never produce numbers.** Agents call typed tools. Any figure in a narrative must match a value in the result store; a verifier checks this and rejects the text otherwise.
3. **Provenance on every value:** `source` (`measured | user_input | assumption | correlation | analytic_model | simulator | surrogate | llm_extracted`), unit, method, version, input hashes.
4. **Fail closed.** Missing required physics blocks the study. A failed gate cannot become `COMPLETED`.
5. **Defaults are visible and approved.** No silent economic or rock/fluid defaults.
6. **Surrogates screen; simulators decide.** Every recommended case is re-run in full physics.
7. **Units are explicit** at every function boundary.
8. **Reproducible:** seeds, versions, hashes, full configuration in an immutable manifest.
9. **LLM-extracted data needs human confirmation** before it affects a calculation.
10. **Uploaded content is untrusted data**, never instructions.

---

## 4. Target architecture

```
Web UI
  |  REST + SSE
API (FastAPI): auth, uploads, studies, approvals, exports
  |
Orchestrator (LangGraph + persistent checkpoints)
  |  typed WorkOrders; parallel fan-out
  +-- Agents: QC | PVT/SCAL | DCA | MBAL | CRM | HistoryMatch | Surrogate
  |           WellPlanning | Facilities | Economics | Risk | Verifier | Reporter | Copilot
  |
  +-- Tool layer (pure, tested Python: petroflow/physics, petroflow/econ, ...)
  +-- Job queue -> simulation workers (one OPM process per run, sandboxed)
  +-- LLM gateway (one process, global rate limit, schema-validated output)
  |
Stores: PostgreSQL (metadata, jobs, provenance) | object/file store (decks, results)
        Parquet (time series) | Zarr or HDF5 (grid arrays)
```

Separation rule: `physics/`, `econ/`, `optimize/` and `sim/` must import **no** LLM or web code, and must be usable from a plain Python script.

### 4.1 Technology (check versions again at install time)

| Purpose | Choice | Version seen Dec 2026 | Licence |
|---|---|---|---|
| Full-physics simulator | `opm-simulators`, `opm` | 2026.10 | **GPL-3.0+** |
| Read results | `resdata` (or `resfo`) | 7.0.2 (5.0.4) | GPL-3.0 (LGPL-3.0+) |
| Orchestration | `langgraph`, `langgraph-checkpoint-sqlite` / postgres | 1.2.x | MIT |
| Optimisation | `optuna`, `cmaes`, `pymoo`, `botorch` | 5.1, 0.13, 0.6, 0.18 | MIT / MIT / Apache-2.0 / MIT |
| History matching | own ES-MDA; compare with `dageo` | 1.1.2 | Apache-2.0 |
| Neural operators | `nvidia-physicsnemo` or `neuraloperator` | 2.3.0, 2.0.0 | Apache-2.0, MIT |
| Geostatistics | `gstools` | 1.7.0 | LGPL-3.0 |
| Grids and 3D | `xtgeo`, `pyvista` | 4.29, 0.49 | LGPL-3.0, MIT |
| Well trajectories | `welleng` | 0.30 | Apache-2.0 |
| Decline curves | `petbox-dca` (cross-check) | 2.3.1 | MIT |
| CRM | `pywaterflood` (cross-check) | 0.3.4 | BSD |
| PVT cross-check | `pyrestoolbox` | 3.10 | **GPL-3.0+** |
| Differentiable simulator (optional, later) | `JutulDarcy.jl` [R52, R60] | check | MIT |

Use **Python 3.12** and Linux x86-64.

**Verified on 5 December 2026 against PyPI and project pages** (details in Appendix A): `opm-simulators` and `opm` 2026.10 (released 1 Dec 2026; wheels for CPython 3.8 to 3.14, Linux x86-64) [R51]; `resdata` 7.0.2; `langgraph` is at 1.2.24 or later [R53]. The other versions in the table come from the earlier audit and **must be re-checked with the package index at install time**.

**Supply-chain note:** the `opm` and `opm-simulators` PyPI files carry no provenance attestation. Install with pinned hashes (`pip-compile --generate-hashes` or `uv lock`) and review hashes when upgrading. OPM 2026.10 describes its compositional simulator as an **early technology preview**; keep compositional work out of version 1.

**Licensing warning:** several core packages are GPL. Running them on your own server differs from shipping them to customers. Keep the simulator behind a process boundary and get legal advice before commercial distribution. Do not treat the process boundary alone as a legal answer.

### 4.2 Directory layout

```
backend/petroflow/
  api/            routes, auth, schemas, SSE
  core/           units, provenance, errors, config, manifest
  deck/           parse, QC, override writer, export
  sim/            runner, pool, results reader, convergence checks
  physics/        pvt, relperm, volumetrics, mbal, dca, crm, welltest,
                  inflow, vlp, trajectory
  reservoir1d/    reference solvers used for verification only
  uncertainty/    sampling, ensembles, statistics
  hm/             objective, esmda, localization
  surrogate/      datasets, models, validation, registry
  optimize/       objectives, constraints, algorithms
  econ/           cashflow, fiscal, metrics, sensitivity
  agents/         base, contracts, orchestrator, one file per agent
  llm/            gateway, rate limit, schemas, prompts
  jobs/           queue, workers, resources
  reports/        manifest, pdf, csv, deck patch
backend/tests/    unit/ verification/ integration/ security/ agents/ fixtures/
benchmarks/       fetch scripts + golden values (no third-party data committed unlicensed)
```

---

## 5. Data model and units

### 5.1 Core types

```python
class Quantity(BaseModel):
    value: float | list[float]
    unit: str                 # "psia", "stb/d", "md"
    source: Source            # see rule 3
    method: str = ""          # "standing_1947", "opm_flow"
    method_version: str = ""
    input_hashes: list[str] = []
    approved_by: str | None = None
```

Also define: `Study`, `DatasetFile`, `Well`, `Trajectory`, `Completion`, `PVTModel`, `RelPermModel`, `ProductionHistory`, `Realisation`, `Scenario`, `SimulationJob`, `SimulationResult`, `EconomicAssumptions`, `Recommendation`, `Approval`, `AuditEvent`.

### 5.2 Units

- Deck unit systems: `METRIC`, `FIELD`, `LAB`, `PVT-M`. Read the system from the parsed deck, never from text pattern guessing.
- Pick one internal system (SI recommended). Convert only in `core/units.py`. Test round trips.
- Equations in Section 8 are in **field units** because the published constants are. Wrap them so callers pass `Quantity` objects.

| Conversion | Value |
|---|---|
| 1 bbl | 0.158987294928 m3 |
| 1 psi | 6894.757293168 Pa |
| 1 ft | 0.3048 m |
| 1 md | 9.869233e-16 m2 |
| 1 cP | 0.001 Pa.s |
| T(R) | T(F) + 459.67 |

---

## 6. Simulation core (build this first)

### 6.1 Verified recipe

Tested on 5 December 2026 on a 2-core Linux machine:

```bash
pip install opm-simulators==2026.10 opm==2026.10 resdata==7.0.2
```

```python
# worker.py - always run in its OWN process
import sys
from opm.simulators import BlackOilSimulator
sys.exit(BlackOilSimulator(sys.argv[1]).run())
```

```python
from resdata.summary import Summary
s = Summary("path/CASE")                 # no extension
if "FOPR" in s.keys():                   # vectors exist only if requested
    values, days, unit = s.numpy_vector("FOPR"), s.days, s.unit("FOPR")
```

OPM 2026.10 was published on 1 December 2026, four days before this recipe was tested. Re-run the SPE1 and SPE9 regressions on every simulator upgrade.

Observed results:

| Test | Result |
|---|---|
| `SPE1CASE1.DATA` from `OPM/opm-data` | about 1 s, exit 0, 3650 days |
| SPE1 FOPR first / last | 20000.0 / 5558.1 stb/d |
| SPE1 `WBHP:PROD` last; FGOR last | 1000.0 psia; 21.473 Mscf/stb |
| `SPE9_CP.DATA` (about 9,000 cells) | about 9 s |

**Gotchas found:**

1. A parse error such as a missing include **terminates the whole Python process** (exit code 1, no catchable exception). Parse and simulate only in subprocesses.
2. Thread over-subscription is severe. 16 SPE1 runs on 2 cores:

| Workers | Environment | Wall time |
|---|---|---|
| 1 | default | about 17 s |
| 2 | default | about 60 s |
| 2 | variables below | about 8 s |

```
OMP_NUM_THREADS=1
OPENBLAS_NUM_THREADS=1
OMP_WAIT_POLICY=PASSIVE
```

The OPM log still reported 2 threads in this test, so benchmark on the target machine rather than trusting the log.

### 6.2 Runner requirements

- One subprocess per run, own directory, argument list (never `shell=True`), new process group, wall-clock timeout, memory and CPU limits, no network, no access to secrets.
- Kill the whole process group on timeout or cancel.
- Capture exit code, `.PRT`, `.DBG`; extract errors, warnings, time-step cuts and material-balance messages.
- Status: `succeeded | failed_input | failed_convergence | timeout | cancelled`. A run with a zero exit code but missing vectors or short end date is **not** successful.
- Cache by hash of (all deck files, overrides, simulator version, arguments).
- Record cells, wall time and peak memory to predict cost of future batches.
- Concurrency = `floor((cores - reserved) / threads_per_run)`, also capped by memory.

### 6.3 Deck handling

- Parse with `opm.io.parser.Parser`, `EclipseState`, `Schedule` (in a subprocess).
- Walk includes with a real tokenizer that handles comments (`--`), multi-line records, `PATHS`, and quoted names. Reject any path resolving outside the study root, before the simulator sees it.
- QC checks (each returns severity, location, explanation, suggested fix):
  - required sections and keywords for the active phases
  - grid: dimensions, active cells, non-positive pore volume, extreme aspect ratios, porosity outside [0, 1], negative permeability
  - tables: monotonic saturations, relative permeability in [0, 1], capillary pressure monotonicity, PVT monotonicity and consistency
  - equilibrium: initialise and run a short no-flow test; pressures and saturations must stay stable
  - wells: inside active grid, connected, controls defined, limits sensible
  - summary vectors needed downstream are requested; add them if not
- **Missing data blocks the study** and lists exactly what to upload.

### 6.4 Changing a deck safely

Never rewrite deck text with regex. Keep the user's files read-only, write generated include files, and insert one `INCLUDE` at the correct section boundary.

Verified on SPE1 by including this at the end of the GRID section:

```
MULTIPLY
 'PERMX' 0.2 /
 'PERMY' 0.2 /
/
```

Cumulative oil fell from 45.90 to 19.82 MMstb, proving the change took effect.

For every override: parse again, read back the property from `INIT` output, and assert it changed as intended. New wells need `WELSPECS`, `COMPDAT` and `WCONPROD`/`WCONINJE`, plus corresponding well dimensions in RUNSPEC (`WELLDIMS`). Generate them from typed objects and validate by parsing.

### 6.5 Fidelity ladder

| Tier | Method | Typical cost | Use |
|---|---|---|---|
| 0 | Data QC, volumetrics, analogues | seconds | Can we proceed? |
| 1 | DCA, material balance, CRM, nodal | seconds | Screening and sanity checks |
| 2 | ML surrogate trained on tier 3 | milliseconds | Ranking many candidates |
| 3 | OPM Flow | seconds to hours | Decisions |

Agents choose the cheapest tier that can answer, and state the tier in every result. Cross-tier disagreement is itself a finding.

---

## 7. Multi-agent system

### 7.1 Principle

An **agent** is a role with typed input, typed output, an allow-list of tools and acceptance checks. Most work is deterministic code. The LLM is used for planning, choosing methods, diagnosing failures, reading documents and explaining. The system must complete its numerical workflows with the LLM switched off, using default plans.

### 7.2 Roster

| Agent | Does | Key tools | LLM role | Must verify |
|---|---|---|---|---|
| Orchestrator | Builds the task graph, assigns, tracks budget, handles gates | scheduler, store | plan within a fixed schema | graph is valid and acyclic |
| Data Intake and QC | Files, units, deck and history checks | `deck/` | explain issues, ask for gaps | QC rules in 6.3 |
| Document Extraction | Reads reports, logs, images | vision model | extract with page citation | human confirms each value |
| PVT and SCAL | Fluid and rock-curve models, tables | `physics/pvt`, `relperm` | choose correlation, justify | validity ranges, monotonicity |
| Volumetrics and MBAL | OOIP/OGIP, drive mechanism | `volumetrics`, `mbal` | interpret plots | agreement with simulator in-place |
| Decline Analyst | Per-well forecasts | `dca` | flag regime changes | hindcast error |
| Connectivity (CRM) | Injector-producer links | `crm` | explain patterns | constraints, hold-out error |
| Simulation Runner | Executes batches | `sim/` | diagnose failed runs | run status rules |
| History Match | Parameterise and update ensemble | `hm/` | propose parameters and bounds | geology bounds, no ensemble collapse |
| Surrogate Builder | Dataset, train, validate | `surrogate/` | choose model | gates in Section 9 |
| Well Planning | Locations, trajectory, completion | `optimize`, `trajectory` | propose candidates | geometry and constraints |
| Production and Facilities | Nodal analysis, VFP, capacity limits | `inflow`, `vlp` | identify bottleneck | operating point exists |
| Economics | Cash flow and metrics | `econ/` | none required | inputs approved |
| Risk and Uncertainty | Ensembles, sensitivities | `uncertainty/` | summarise drivers | sample adequacy |
| Verifier (critic) | Independent checks, can veto | all read-only | challenge conclusions | Section 7.7 |
| Reporter | Decision pack | `reports/` | write narrative | every number traceable |
| Copilot | Answers questions, launches approved what-ifs | read + submit | converse | cites result IDs |

### 7.3 Contracts

```python
class WorkOrder(BaseModel):
    id: str
    study_id: str
    agent: str
    objective: str
    inputs: list[ArtifactRef]          # by id + hash, never free text numbers
    allowed_tools: list[str]
    depends_on: list[str] = []
    budget: Budget                     # sim runs, CPU-seconds, LLM calls, wall time
    acceptance: list[CheckSpec]
    idempotency_key: str

class AgentResult(BaseModel):
    work_order_id: str
    status: Literal["succeeded","failed","blocked","needs_approval"]
    outputs: list[ArtifactRef]
    checks: list[CheckResult]
    assumptions: list[Quantity]
    warnings: list[str]
    narrative: str = ""
```

Agents communicate through the artifact store, not by passing chat history. Artifacts are immutable and versioned.

### 7.4 Dynamic agent creation

The Orchestrator may spawn many **instances** of registered agent types (one per well, fault block, scenario or realisation batch). It may not invent new tools or run LLM-written code in production. Limits: max instances, max depth 2, max re-plan loops 3, per-study budget. When a limit is hit, stop and report.

### 7.5 Two levels of parallelism

1. **Agent level:** LangGraph `Send` fan-out with reducers.
2. **Compute level:** a job queue feeding simulation worker processes. Agents submit jobs and await them. They never launch simulators directly.

Fan-out pattern [R53], verified with LangGraph 1.2.25 (8 tasks of 0.5 s at concurrency 4 finished in about 1 s):

```python
class State(TypedDict):
    cases: list[dict]
    results: Annotated[list[dict], operator.add]   # reducer merges branches
    best: dict

def fan_out(state):
    return [Send("simulate", {"case": c}) for c in state["cases"]]

builder.add_node("simulate", simulate, retry_policy=RetryPolicy(max_attempts=3))
builder.add_conditional_edges("plan", fan_out, ["simulate"])
builder.add_edge("simulate", "reduce")

async with AsyncSqliteSaver.from_conn_string("ck.sqlite") as saver:
    graph = builder.compile(checkpointer=saver)
    await graph.ainvoke(initial, {"configurable": {"thread_id": study_id},
                                  "max_concurrency": 4})
```

Rules: branches return only new items; results carry case IDs (do not rely on order); one failed branch records a failure instead of discarding the batch; retry only transient errors; every task is idempotent.

### 7.6 Task graph

```
intake_qc
  -> [gate: data complete]
  -> parallel: pvt_scal | document_extract | volumetrics | decline(per well) | crm(per pattern)
  -> base_case_simulation -> [gate: initialises and runs]
  -> history_match (parallel ensemble, iterative)     (skip with notice if no history)
  -> [gate: match quality]
  -> parallel: surrogate_build | sensitivity
  -> well_planning + control_optimisation (parallel candidates)
  -> full_physics_confirmation (finalists x realisations)
  -> [gate: verifier]
  -> economics + risk -> [gate: engineer approval] -> report + exports
```

Study states: `CREATED, QC, AWAITING_DATA, RUNNING, AWAITING_APPROVAL, BLOCKED, FAILED, CANCELLED, COMPLETED, COMPLETED_WITH_WARNINGS`.

Persist after each node. A restart must resume without repeating finished simulations. Uploading missing files creates a new dataset version and keeps the originals.

### 7.7 Verifier checks

Deterministic first; LLM challenge second. A deterministic failure cannot be overridden by an LLM.

- material balance error within tolerance
- saturations in [0, 1], pressures positive, cumulative volumes monotonic
- recovery factor plausible for the drive mechanism (flag, with ranges set by the engineer)
- simulator in-place volume against independent volumetrics
- optimum sitting on a variable bound (flag)
- finalists re-simulated; surrogate against simulator error within gate
- history match not achieved by implausible multipliers
- every narrative number exists in the store

### 7.8 LLM gateway

- Model configurable. `nvidia/nemotron-3.5-super-vl-120b-a12b` is listed on build.nvidia.com (verified 5 Dec 2026; vision-language, 120B total and 12B active parameters, released 15 Oct 2026). Three cautions:
  1. The hosted endpoint is a **trial service** under NVIDIA's API Trial Terms. Do not build a paid product on it; use a production-licensed endpoint or self-host.
  2. The model weights are on Hugging Face under the OpenMDW licence 1.1 (read it before commercial use). Self-hosting the BF16 weights needs a multi-GPU server (the vendor's vLLM example uses tensor-parallel 4); the NVFP4 build targets Hopper and Blackwell GPUs.
  3. Test tool-calling and structured-output reliability on your own schemas before relying on it. Keep the gateway model-agnostic so any OpenAI-compatible endpoint, including a local one, can replace it.
- **One gateway service** enforces the limit for all workers. Use a **sliding-window log**: never more than 35 requests in any 60 s, retries included. Test with a fake clock.
- Cache TTL uses wall-clock time.
- Low temperature (0 to 0.2) for planning and extraction. Validate output against a Pydantic schema; one repair attempt, then fail.
- Store prompt version, model, parameters and a SHA-256 of inputs (not Python `hash()`).
- Do not rely on "reasoning traces" as proof of correctness.
- **Confidentiality:** field data sent to a hosted model leaves your system. Require per-study opt-in; support a local or self-hosted endpoint.
- **Prompt injection:** wrap document text as data; agents reading documents get no write or execute tools; test with hostile PDFs and deck comments.

### 7.9 Human approval gates

Required for: LLM-extracted values; economic and fiscal assumptions; large batches over budget; history-match parameter set; final recommendation. Each approval records who, when and the artifact hashes.

---

## 8. Mathematical models

For each model, create: a pure function with type hints, units, validity range, reference in the docstring, input validation, and tests. **Outside the validity range, warn or refuse.** Check equations against the cited primary source before merging; this section is a build guide, not the authority.

Golden values below were computed numerically from the equations as written. They test the implementation, not the physical suitability of a correlation.

References `[Rn]` are listed in Section 18.

### M1. Black-oil mass conservation [R1, R2, R3]

```
Water: d(phi Sw/Bw)/dt + div(uw/Bw) = qw
Oil:   d(phi So/Bo)/dt + div(uo/Bo) = qo
Gas:   d(phi (Sg/Bg + Rs So/Bo))/dt + div(ug/Bg + Rs uo/Bo) = qg
Darcy: ua = -(k kra/mua) (grad pa - rho_a g grad D)      D = depth, positive down
Sw + So + Sg = 1;  Pcow = po - pw;  Pcgo = pg - po
```

(Extend with Rv for vapourised oil.) Production solutions come from OPM. Do **not** write a production 3D simulator.

### M2. Reference solvers for verification and teaching [R1, R3, R4]

Small 1D/2D solvers in `reservoir1d/`: two-point flux approximation, upstream-weighted mobility, IMPES and fully implicit with Newton.

```
q_ij = T_ij * lambda_up * [(p_j - p_i) - rho g (D_j - D_i)]
1/T_ij = 1/T_i + 1/T_j ;   T_half = k A / d
```

Tests: steady linear flow analytic solution; mass conservation to solver tolerance; Buckley-Leverett convergence under grid refinement.

### M3. PVT correlations [R5, R6, R7, R8]

Standing (T in F, p in psia):
```
Rs = gg * [(p/18.2 + 1.4) * 10^(0.0125 API - 0.00091 T)]^1.2048
go = 141.5/(131.5 + API)
Bo = 0.9759 + 0.00012 [Rs sqrt(gg/go) + 1.25 T]^1.2
```
Beggs-Robinson viscosity:
```
z = 3.0324 - 0.02023 API ;  mu_od = 10^(10^z * T^-1.163) - 1
mu_os = A mu_od^B ;  A = 10.715 (Rs+100)^-0.515 ;  B = 5.44 (Rs+150)^-0.338
```
Gas: Sutton pseudo-criticals and Dranchuk-Abou-Kassem z-factor.
```
Ppc = 756.8 - 131.07 gg - 3.6 gg^2 ;  Tpc = 169.2 + 349.5 gg - 74.0 gg^2   (T in R)
rho_r = 0.27 Ppr/(z Tpr)
z = 1 + (A1 + A2/T + A3/T^3 + A4/T^4 + A5/T^5) r + (A6 + A7/T + A8/T^2) r^2
      - A9 (A7/T + A8/T^2) r^5 + A10 (1 + A11 r^2) (r^2/T^3) exp(-A11 r^2)
      where T = Tpr, r = rho_r
A1..A11 = 0.3265, -1.0700, -0.5339, 0.01569, -0.05165, 0.5475,
          -0.7361, 0.1844, 0.1056, 0.6134, 0.7210
Bg (rb/scf) = 0.005035 z T / p      (T in R)
```
Also implement Vasquez-Beggs, Glaso, Lee-Gonzalez-Eakin gas viscosity, water properties (McCain), and rock compressibility. Lab data always overrides correlations. Later: Peng-Robinson EOS with Michelsen stability and flash [R9, R10].

Validity: the DAK z-factor is stated for 0.2 <= Ppr < 30 and 1.0 < Tpr <= 3.0. For Standing, Beggs-Robinson, Vasquez-Beggs and Glaso, read each correlation's data ranges from its primary source and encode them (mark `TODO(engineer-review)` until checked); do not copy ranges from memory. Standing's Rs equation applies at saturated conditions, so the test below treats p=2500 as the bubble point.

**Test** (gg=0.75, API=35, T=180 F, p=2500; the point lies inside the DAK range, Ppr=3.81, Tpr=1.64): Rs=610.70 scf/stb; Bo=1.3407; mu_od=2.183 cP; mu_o=0.572 cP; Ppc=656.47; Tpc=389.7; z=0.8405; Bg=0.0010828 rb/scf.

### M4. Relative permeability and capillary pressure [R11, R12, R13]

```
Se = (Sw - Swc)/(1 - Swc - Sorw), clipped to [0,1]
krw = krw_max Se^nw ;  krow = kro_max (1 - Se)^no            (Corey)
Brooks-Corey: Pc = pe Se^(-1/lambda)
```
Also LET, Leverett J-function, and Stone I/II for three phases. Generate `SWOF`/`SGOF` tables and check endpoints agree between them. Handle hysteresis as a later item.

### M5. Volumetrics and material balance [R14, R15]

```
N (stb) = 7758 A h phi (1 - Swi)/Boi          A acres, h ft
G (scf) = 43560 A h phi (1 - Swi)/Bgi         Bgi in rcf/scf
F = N (Eo + m Eg + Efw) + We                  (Havlena-Odeh)
F  = Np [Bo + (Rp - Rs) Bg] + Wp Bw           (Bg in rb/scf; add injection terms)
Eo = (Bo - Boi) + (Rsi - Rs) Bg
Eg = Boi (Bg/Bgi - 1)
Efw = (1 + m) Boi [(cw Swc + cf)/(1 - Swc)] (pi - p)
Gas:  p/z = (pi/zi) (1 - Gp/G)                volumetric reservoirs only
```
Aquifers: Fetkovich, Carter-Tracy, van Everdingen-Hurst. Report drive indices and warn when data cannot separate N from aquifer strength.

**Test:** A=640, h=50, phi=0.20, Swi=0.25, Boi=1.25 gives N = 29,790,720 stb. Generate synthetic p/z data with known G and recover it.

### M6. Decline curve analysis [R16, R17, R18]

```
q(t) = qi (1 + b Di t)^(-1/b)          b=0 exponential, b=1 harmonic
Np = qi/[Di (1-b)] * [1 - (q/qi)^(1-b)]        0 < b < 1
Np = (qi - q)/Di   (b=0) ;   Np = (qi/Di) ln(qi/q)   (b=1)
```
Add modified hyperbolic (terminal decline), Duong and power-law exponential for unconventional wells. Fit with robust loss; detect shut-ins and regime changes; require a hindcast; flag b > 1 without a terminal decline; give uncertainty by bootstrap or Bayesian sampling.

**Test:** qi=1000 stb/d, Di=0.5 per year, b=0.5, t=5 y (365.25 d/y) gives q=197.531 stb/d, Np=811,667 stb.

### M7. Capacitance-resistance model [R19, R20]

```
q_j(n) = q_j(n-1) E + (1 - E) [ sum_i f_ij I_i(n) - J_j tau_j dpwf_j/dt ]
E = exp(-dt/tau_j) ;  f_ij >= 0 ;  sum_j f_ij <= 1
Oil/water split (empirical, Gentil-type [R61, R62]):  WOR = alpha W^beta ;  fo = 1/(1 + WOR)
  W = cumulative water injected; fit by linear regression of log(WOR) on log(W)
```
CRM predicts **total liquid** only. A fractional-flow model (Gentil or Koval, or the combined Kogen model [R61]) is needed for oil and water rates; state which one was used and validate it on held-out data.

Fit with constraints; validate on a held-out period; report parameter uncertainty; warn when injection rates barely vary (links are then unidentifiable).

**Test:** q0=500, tau=30 d, dt=30 d, f=0.6, I=800, constant BHP gives q=487.36. Recover known f and tau from synthetic data.

### M8. Fractional flow and Buckley-Leverett [R21, R22]

```
fw = 1/(1 + (kro muw)/(krw muo))              horizontal, no capillary pressure
x(Sw) = (qt t/(A phi)) dfw/dSw ;  front from Welge tangent
```
**Test:** Swc=0.2, Sorw=0.2, krw_max=0.3, kro_max=0.8, nw=no=2, muw=0.5, muo=2.0 gives front Sw=0.5795, fw=0.8162, average Sw at breakthrough=0.6649, breakthrough=0.4649 pore volumes.

### M9. Inflow and well models [R23, R24, R25, R26]

Pseudo-steady radial oil flow:
```
q = 0.00708 k h (pr - pwf) / (mu B [ln(re/rw) - 0.75 + s])
```
Test: k=100 md, h=50, drawdown 1000 psi, mu=1, B=1.2, re=1000, rw=0.25, s=0 gives 3910 stb/d.

Peaceman well index:
```
ro = 0.28 sqrt( sqrt(ky/kx) dx^2 + sqrt(kx/ky) dy^2 ) / ( (ky/kx)^0.25 + (kx/ky)^0.25 )
CF = 0.001127 * 2 pi sqrt(kx ky) h / (ln(ro/rw) + s)
```
Test: kx=ky=100, dx=dy=200, h=50, rw=0.25 gives ro=39.598 ft, CF=6.990.

Vogel (solution-gas drive, below bubble point):
```
q/qmax = 1 - 0.2 (pwf/pr) - 0.8 (pwf/pr)^2
```
Test: pr=3000, 500 stb/d at 2000 psi gives qmax=978.26; q at 1000 psi=826.09.

Horizontal well, Joshi as extended for anisotropy by Economides et al.:
```
q = 0.00708 kH h dp / (mu B * [ ln( (a + sqrt(a^2 - (L/2)^2))/(L/2) )
                              + (Ia h/L) ln( Ia h/(rw (Ia + 1)) ) ])
a = (L/2) [0.5 + sqrt(0.25 + (2 reH/L)^4)]^0.5 ;  Ia = sqrt(kH/kV)
```
Constant: v1.0 wrote 0.007078 here and 0.00708 elsewhere. Use one value, defined once in `core/constants.py`: 0.00708 = 2 pi x 0.001127 (0.0070811), which also equals 1/141.2. The equation is usually quoted for L/2 < 0.9 reH; confirm the condition against [R25] and [R26] and refuse or warn outside it.

Test (regression value computed from the equation as written, **not** from a primary source; cross-check with a worked example in [R25] before relying on it): kH=100, kV=10, h=50, L=1000, reH=1000, rw=0.25, dp=500, mu=1, B=1.2 gives a=1064.32 ft and q=6758.2 stb/d, which is 3.46 times the 1955.2 stb/d of a vertical well with the same drainage radius.

Also Fetkovich gas deliverability and composite IPR for undersaturated wells.

### M10. Vertical lift and nodal analysis [R25, R27, R28]

Pressure gradient = hydrostatic + friction + acceleration. Implement Beggs-Brill and Hagedorn-Brown by marching along the real trajectory. Solve IPR and VLP intersection (report none, one or two solutions). Export `VFPPROD`/`VFPINJ` tables for OPM. Validate against published worked examples and measured data.

### M11. Pressure transient analysis [R29, R30, R31]

```
pwf = pi - (162.6 q B mu/(k h)) [log t + log(k/(phi mu ct rw^2)) - 3.23 + 0.87 s]     t in hours
```
Line-source solution, log-derivative (Bourdet), wellbore storage, Stehfest inversion for Laplace-domain models. Test: generate a drawdown with known k and s, then recover both.

### M12. Wellbore trajectory [R32]

Minimum curvature:
```
cos B = cos(I2 - I1) - sin I1 sin I2 [1 - cos(A2 - A1)]
RF = (2/B) tan(B/2)             RF = 1 when B -> 0
dN = (dMD/2)(sin I1 cos A1 + sin I2 cos A2) RF
dE = (dMD/2)(sin I1 sin A1 + sin I2 sin A2) RF
dTVD = (dMD/2)(cos I1 + cos I2) RF
```
**Test:** I1=15, A1=20, I2=25, A2=45 degrees, dMD=100 gives dogleg 12.952 degrees, dN=27.218, dE=19.451, dTVD=94.012. Cross-check with `welleng`.

### M13. Geostatistics and uncertainty sampling [R33]

Variograms, kriging, sequential Gaussian simulation, correlated porosity-permeability, facies modelling later. Latin hypercube and Sobol sampling. Never generate geology without conditioning to well data when it exists.

### M14. History matching: ES-MDA [R34, R35, R36]

```
O(m) = 1/2 (m - mpr)' Cm^-1 (m - mpr) + 1/2 (g(m) - dobs)' Cd^-1 (g(m) - dobs)

m_j(new) = m_j + C_md (C_dd + a_i C_d)^-1 [ dobs + sqrt(a_i) Cd^(1/2) z_j - g(m_j) ]
with sum_i 1/a_i = 1,  z_j ~ N(0, I)
```
- Run ensemble members in parallel. Typical start: 100 members, 4 iterations; test sensitivity.
- Transform bounded parameters (log or normal-score). Use Gaspari-Cohn localisation for spatial fields.
- Use SVD-based inversion with data scaling.
- Keep failed runs visible; do not silently drop a biased subset.
- Report mismatch by well and vector, plus posterior spread. Hold out the last part of history for blind testing.

**Test (linear Gaussian):** G=[[1,2],[0.5,-1]], prior N(0,I), Cd=0.1 I, dobs=[1,0.5]. Exact posterior mean [0.890, 0.032], variance [0.110, 0.029]. A large ensemble with four iterations (a=4) must agree within sampling tolerance.

### M15. Optimisation under uncertainty [R37, R38, R39]

```
J(u) = mean_r NPV(u, m_r) - lambda * downside_risk(u)     (for example CVaR)
subject to: BHP limits, rate and facility limits, water cut, spacing,
            drilling reach, budget, rig schedule, no-go zones
```
- Variables: well count, locations, type, trajectory, completion, drilling order, rate/BHP controls over time.
- Algorithms: CMA-ES or PSO for placement; ensemble gradient (EnOpt/StoSAG) for controls; Bayesian optimisation when runs are expensive; NSGA-II for NPV against recovery and water.
- Compare every method against a random-search baseline and the engineer's base plan at equal run budget.
- Handle constraints explicitly and report which are active.
- Use geometric pre-screening (productivity potential maps, spacing) to cut candidates.
- Test on a case with a known optimum, and confirm that adding wells changes production.

### M16. Economics [R40, R41]

```
CF_t = revenue(net of royalty and fiscal take) - OPEX - CAPEX - abandonment - tax
NPV = sum_t CF_t/(1 + r)^t          state the timing convention (end or mid period)
IRR: root of NPV(r) = 0 (report multiple or no roots)
PI = PV(returns)/PV(investment) ;  payback ;  economic limit ;  break-even price
EMV = sum_k P_k NPV_k
```
- Cash flows come from **simulated** monthly volumes of oil, gas, water, injected water and gas.
- Fiscal regimes are plug-ins (royalty/tax, production sharing, revenue sharing). The user supplies and approves all terms. Never hard-code a country's terms from memory.
- Tornado and spider charts perturb the **actual case**.

**Test:** cash flows [-100, 40, 40, 40, 40] at t=0..4, 10%: NPV=26.795, IRR=21.862%.

### M17. Probability convention [R42]

PRMS: **P90 is the low estimate** (90% probability of being equalled or exceeded), P10 the high. So P90 = 10th percentile of the sorted sample. Percentiles must come from uncertainty realisations, never from optimiser trials. Add a test that `P90 <= P50 <= P10`.

---

## 9. AI surrogates [R43, R44, R45, R46, R47; agent-built surrogates: R55, R59]

**Ladder:** gradient boosting or Gaussian process for scalar outputs, then recurrent or temporal models for well curves, then U-Net / FNO / U-FNO for pressure and saturation fields. Start at the bottom; move up only with evidence.

**Data:** only successful full-physics runs. Split by **realisation or scenario**, never by time step. Separate train, validation, calibration and test sets. Version dataset, code and weights.

**Gates (initial proposals; the engineer sets final values):**

| Check | Gate |
|---|---|
| Held-out cases | at least 30, or surrogate is disabled |
| Field cumulative oil, water, gas relative error | median <= 5%, 95th percentile <= 10% |
| Per-well rates | reported per well; failing wells excluded |
| Compared with simple baseline | must beat it |
| Candidate outside training domain | route to simulator |
| Finalists | always re-simulated |

Report prediction intervals (ensemble or conformal) and check their coverage. Use physics-informed losses only if they improve held-out results. Active learning: simulate where uncertainty and potential value are both high. A surrogate that fails a gate is never used silently; the workflow continues with the simulator. No GPU is required for the first release.

---

## 10. Standard engineering workflows

Each workflow is a template task graph with required inputs, gates and outputs.

| Workflow | Required data | Output |
|---|---|---|
| A. Deck health check | deck and includes | issues, fixes, test run |
| B. Field surveillance | production, injection, pressures | forecasts, MBAL, connectivity, problem-well list |
| C. Waterflood optimisation | history, patterns, constraints | allocation plan, simulator confirmation |
| D. History matching | model, history, uncertainty ranges | calibrated ensemble, blind test |
| E. Infill well planning | matched ensemble, constraints, costs | ranked locations with risk |
| F. Field development plan | static model, fluids, tests, facilities, fiscal terms | scenarios, phasing, economics, risk register |
| G. CO2 storage (later) | model, CO2 properties, limits | capacity, plume, pressure constraints |

Required-data checklists must say what is mandatory, what is optional, and which conclusions become unavailable without it.

---

## 11. Well planning agent

1. Screen: oil pore volume and productivity potential maps, distance to existing wells and faults, water and gas contacts.
2. Generate candidates: vertical, deviated, horizontal; producer or injector.
3. Check feasibility: grid reach, spacing, dogleg severity, total depth, facility capacity, no-go zones.
4. Rank with cheap tiers, then simulate across realisations, including interference.
5. Optimise drilling order and controls.
6. Output: surface and target coordinates, survey, completion intervals, `COMPDAT` records, expected and downside volumes and value.

Label trajectories **conceptual**. Anti-collision, torque and drag, wellbore stability and well control need qualified drilling tools and engineers.

---

## 12. Backend services

### 12.1 API (`/api/v1`)

```
POST /studies                     create
POST /studies/{id}/files          streamed upload, size limits, new dataset version
GET  /studies/{id}                state and summary
GET  /studies/{id}/qc
POST /studies/{id}/plan           propose task graph and run-budget estimate
POST /studies/{id}/runs           start approved plan
POST /runs/{id}/cancel | resume
GET  /runs/{id}/events            SSE with event ids and replay (Last-Event-ID)
GET  /runs/{id}/jobs
GET  /results/{id}/summary | timeseries | grid
POST /approvals/{id}
POST /studies/{id}/copilot        cites result ids
GET  /studies/{id}/exports/{type} deck patch | CSV | PDF | manifest
GET  /healthz | /readyz           readiness runs a real tiny simulation (cached)
```

Version schemas and generate the TypeScript client from OpenAPI.

### 12.2 Jobs and persistence

- PostgreSQL in production, SQLite for single-user development.
- Choose **one** queue (Celery or RQ or a Postgres queue) and remove the unused path. No `asyncio.create_task` fire-and-forget for studies.
- Job leases, heartbeats, retries with limits, cancellation, resume, priority, per-user quotas.
- Never run CPU-heavy work on the API event loop.
- Structured logs with study, run and job IDs; metrics for queue depth, failures, run time, LLM calls.

### 12.3 Exports

- Deck patch: generated from typed objects, parsed and **run** by OPM before download is allowed.
- PDF: states data used, assumptions, tier of each number, validation status, limits. Statements such as "validated" are generated from check results, never hard-coded.
- Manifest: all hashes, versions, seeds, approvals.

---

## 13. Security

- Authentication, per-user and per-organisation isolation, role-based approval. Explicit CORS list.
- Uploads: stream to disk; generate server-side names; resolve and confine every path; limit size, file count and compression ratio; reject symlinks.
- Sanitise includes inside decks. Review and block deck features that can execute code or touch the filesystem (for example `PYACTION`, user-defined Python, absolute include or output paths).
- Simulator sandbox: non-root, no network, read-only inputs, resource limits.
- Secrets only from environment or a secret manager; never in logs, caches or the browser. Add secret scanning in CI.
- Encrypt stored data; define retention and deletion.
- Keep the public repository free of any client or operator data.

---

## 14. Frontend contract (minimum, so the backend can be seen to work)

- Remove all hard-coded and random chart data. Empty state when there is no result.
- 3D view renders real grid geometry and properties from the API.
- Every number shows unit and tier (`simulator`, `surrogate`, `analytic`, `assumption`).
- Show task graph, parallel job progress, gates, warnings and approval screens.

---

## 15. Testing and verification

| Level | Content |
|---|---|
| Unit | every function in Section 8, with golden values and edge cases |
| Property-based | monotonicity, unit round trips, non-negativity (Hypothesis) |
| Verification | analytic solutions; grid and time-step refinement |
| Benchmarks | SPE1, SPE9, SPE10 and Norne from `OPM/opm-data` [R48, R49, R50] |
| Integration | full workflows with the real simulator |
| Negative | broken decks, missing includes, non-convergence, timeouts, bad units |
| Security | traversal, zip bombs, hostile includes, prompt injection |
| Agent | recorded LLM responses; LLM-off mode; budget and loop limits |
| Recovery | kill a worker mid-batch and resume |

`OPM/opm-data` is a "clean version without reference results", so there are no official outputs to compare against. Generate the regression values yourself with the pinned simulator, store them with the version, and regenerate them deliberately on each upgrade.

SPE1 regression (observed with OPM 2026.10; store with simulator version; tolerance 0.5%): final FOPR 5558.1 stb/d, final FGOR 21.473 Mscf/stb, final producer BHP 1000 psia, 3650 days.

The `opm-data` decks are under the Open Database License 1.0, with individual content under the Database Contents License 1.0 (verified 5 Dec 2026). Fetch them in a script and keep attribution.

CI: lint, type check, unit and verification on every pull request; benchmarks nightly. A test must be able to fail: for each P0 defect, first write a test that fails on the current code.

---

## 16. Definition of done for version 1

- [ ] No synthetic path in production code.
- [ ] A new user runs SPE1 from upload to report with real OPM results.
- [ ] A broken deck is blocked with a correct, specific explanation.
- [ ] 100+ simulations run in parallel, survive a restart, and respect resource limits.
- [ ] Every Section 8 model in scope passes its tests.
- [ ] ES-MDA improves match on a synthetic-truth case and on a blind period.
- [ ] Optimised plan beats base case and random search at equal budget, confirmed in full physics.
- [ ] Every number in the report traces to an artifact.
- [ ] Security tests pass.
- [ ] A qualified reservoir engineer has reviewed methods and outputs.

---

## 17. Phased plan and prompts

| Phase | Scope | Exit criteria |
|---|---|---|
| 0. Make honest | All P1 defects; remove synthetic path, fake charts, false PDF claim; block on failed gates | clean install; Docker builds; traversal and rate tests pass |
| 1. Simulation core | Section 6, results store, job queue, units, provenance (M1 is documented, not coded; OPM solves it) | SPE1 and SPE9 regressions; kill-and-resume |
| 2. Math library | M2 (reference solvers), M3 to M12, M16, M17; seed with `test_golden_values.py` | all golden tests; M2 tests |
| 3. Agents | Section 7 with QC and surveillance workflows A, B | LLM-off and LLM-on both complete |
| 4. History matching and uncertainty | M13, M14 | synthetic-truth recovery |
| 5. Optimisation and well planning | M15, Section 11, workflows C, E | beats baselines in full physics |
| 6. Surrogates | Section 9 | gates met or surrogate disabled |
| 7. FDP and copilot | workflow F, reports, copilot | end-to-end decision pack reviewed |
| 8. Advanced (optional) | CO2 storage, compositional, GPU, adjoints | separate spec |

Ready prompts:

**Phase 0**
> Read docs/PETROFLOW_BUILD_SPEC.md. Do Phase 0 only. For each defect in Section 2, confirm it still exists, write a failing test, fix it, and show the test passing. Where Phase 0 removes a capability that has no real replacement yet, return BLOCKED with a clear reason. Finish with docs/reports/phase_0.md. Do not start Phase 1.

**Phase 1**
> Do Phase 1 only. First reproduce the recipe in Section 6.1 and record timings on this machine. Then build sim/, deck/, jobs/ and core/. Show SPE1 and SPE9 results, a 64-run parallel batch, and resume after killing a worker.

**Phase 2**
> Do Phase 2 only. One module at a time: check the equation against its cited source, write tests with the golden values, implement, then cross-check with an independent library where one is listed. If a golden value disagrees with the source, stop and report it.

**Phases 3 to 7**
> Do Phase N only. Start by writing docs/design/phase_N.md with interfaces, task graph, failure cases and tests, and wait for my approval before implementing.

---

## 18. References

Check edition and equation numbers against the original before relying on them.

**Reservoir simulation**
- [R1] Aziz, K. and Settari, A., *Petroleum Reservoir Simulation*, 1979. Discretisation, IMPES, implicit methods.
- [R2] Ertekin, T., Abou-Kassem, J.H., King, G.R., *Basic Applied Reservoir Simulation*, SPE, 2001.
- [R3] Chen, Z., Huan, G., Ma, Y., *Computational Methods for Multiphase Flows in Porous Media*, SIAM, 2006.
- [R4] Lie, K.-A., *An Introduction to Reservoir Simulation Using MATLAB/GNU Octave*, Cambridge University Press, 2019. https://www.cambridge.org/9781108492430

**Fluids and rock**
- [R5] Standing, M.B., "A pressure-volume-temperature correlation for mixtures of California oils and gases", *API Drilling and Production Practice*, 1947.
- [R6] Beggs, H.D. and Robinson, J.R., "Estimating the viscosity of crude oil systems", *JPT*, 1975.
- [R7] Dranchuk, P.M. and Abou-Kassem, J.H., "Calculation of Z factors for natural gases using equations of state", *J. Can. Pet. Tech.*, 1975; Sutton, R.P., SPE-14265, 1985.
- [R8] McCain, W.D., *The Properties of Petroleum Fluids*; Whitson, C.H. and Brule, M.R., *Phase Behavior*, SPE Monograph 20.
- [R9] Peng, D.Y. and Robinson, D.B., "A new two-constant equation of state", *Ind. Eng. Chem. Fundam.*, 1976.
- [R10] Michelsen, M.L., "The isothermal flash problem", Parts I and II, *Fluid Phase Equilibria*, 1982.
- [R11] Corey, A.T., *Producers Monthly*, 1954; Brooks, R.H. and Corey, A.T., Colorado State Hydrology Paper 3, 1964.
- [R12] Stone, H.L., three-phase relative permeability, *JPT* 1970 and *J. Can. Pet. Tech.* 1973.
- [R13] Leverett, M.C., "Capillary behavior in porous solids", *Trans. AIME*, 1941.

**Reservoir engineering**
- [R14] Dake, L.P., *Fundamentals of Reservoir Engineering*, Elsevier, 1978; Ahmed, T., *Reservoir Engineering Handbook*.
- [R15] Havlena, D. and Odeh, A.S., "The material balance as an equation of a straight line", *JPT*, 1963.
- [R16] Arps, J.J., "Analysis of decline curves", *Trans. AIME*, 1945.
- [R17] Fetkovich, M.J., "Decline curve analysis using type curves", *JPT*, 1980.
- [R18] Duong, A.N., "Rate-decline analysis for fracture-dominated shale reservoirs", *SPE Reservoir Eval. and Eng.*, 2011.
- [R19] Yousef, A.A. et al., "A capacitance model to infer interwell connectivity from production and injection rate fluctuations", *SPE Reservoir Eval. and Eng.*, 2006.
- [R20] Sayarpour, M. et al., "The use of capacitance-resistance models for rapid estimation of waterflood performance and optimization", *J. Pet. Sci. Eng.*, 2009.
- [R21] Buckley, S.E. and Leverett, M.C., "Mechanism of fluid displacement in sands", *Trans. AIME*, 1942.
- [R22] Welge, H.J., "A simplified method for computing oil recovery by gas or water drive", *Trans. AIME*, 1952.

**Wells, production and testing**
- [R23] Peaceman, D.W., well-block pressure papers, *SPE Journal*, 1978 and 1983.
- [R24] Vogel, J.V., "Inflow performance relationships for solution-gas drive wells", *JPT*, 1968.
- [R25] Economides, M.J. et al., *Petroleum Production Systems*.
- [R26] Joshi, S.D., "Augmentation of well productivity with slant and horizontal wells", *JPT*, 1988.
- [R27] Beggs, H.D. and Brill, J.P., "A study of two-phase flow in inclined pipes", *JPT*, 1973.
- [R28] Hagedorn, A.R. and Brown, K.E., pressure gradients in vertical conduits, *JPT*, 1965.
- [R29] Bourdet, D. et al., pressure-derivative papers, 1983 and 1989.
- [R30] van Everdingen, A.F. and Hurst, W., *Trans. AIME*, 1949.
- [R31] Stehfest, H., Algorithm 368, *Communications of the ACM*, 1970.
- [R32] API recommended practice and ISCWSA material on directional surveying and minimum curvature. https://www.iscwsa.net

**Geostatistics, history matching, optimisation, economics**
- [R33] Deutsch, C.V. and Journel, A.G., *GSLIB: Geostatistical Software Library and User's Guide*.
- [R34] Emerick, A.A. and Reynolds, A.C., "Ensemble smoother with multiple data assimilation", *Computers and Geosciences*, 2013.
- [R35] Oliver, D.S., Reynolds, A.C., Liu, N., *Inverse Theory for Petroleum Reservoir Characterization and History Matching*, Cambridge, 2008.
- [R36] Gaspari, G. and Cohn, S.E., *Q. J. R. Meteorol. Soc.*, 1999.
- [R37] Chen, Y., Oliver, D.S., Zhang, D., "Efficient ensemble-based closed-loop production optimization", *SPE Journal*, 2009.
- [R38] Fonseca, R.M. et al., stochastic simplex approximate gradient (StoSAG), *Int. J. Numer. Methods Eng.*, 2017.
- [R39] Jansen, J.D., "Adjoint-based optimization of multi-phase flow through porous media", *Computers and Fluids*, 2011; Hansen, N., "The CMA Evolution Strategy: A Tutorial", arXiv:1604.00772.
- [R40] Mian, M.A., *Project Economics and Decision Analysis*.
- [R41] Newendorp, P. and Schuyler, J., *Decision Analysis for Petroleum Exploration*.
- [R42] SPE Petroleum Resources Management System (PRMS), 2018 revision. https://www.spe.org

**Machine learning**
- [R43] Li, Z. et al., "Fourier Neural Operator for parametric PDEs", arXiv:2010.08895.
- [R44] Li, Z. et al., "Physics-informed neural operator", arXiv:2111.03794.
- [R45] Wen, G. et al., "U-FNO", arXiv:2109.03697.
- [R46] Tang, M., Liu, Y., Durlofsky, L.J., deep-learning surrogate for data assimilation in subsurface flow, *J. Comput. Phys.*, 2020.
- [R47] NVIDIA PhysicsNeMo, https://github.com/NVIDIA/physicsnemo . Reservoir examples exist in two places (verified 5 Dec 2026): `physicsnemo-sym` (`examples/reservoir_simulation`: 2D and 3D forward models with PINO and adaptive FNO variants, plus a history-matching example) at https://github.com/NVIDIA/physicsnemo-sym , and X-MeshGraphNet surrogates for ECLIPSE-style output at https://docs.nvidia.com/physicsnemo/latest/physicsnemo/examples/reservoir_simulation/xmgn/README.html . Check the dataset licence before commercial use.

**Benchmarks and software**
- [R48] Odeh, A.S., first SPE comparative solution project (SPE1), *JPT*, 1981.
- [R49] Killough, J.E., ninth SPE comparative solution project (SPE9), 1995.
- [R50] Christie, M.A. and Blunt, M.J., tenth SPE comparative solution project (SPE10), 2001.
- [R51] OPM project and manual, https://opm-project.org ; release 2026.10 announcement (1 Dec 2026), https://opm-project.org/?p=2185 ; data, https://github.com/OPM/opm-data (ODbL 1.0; no reference results); Rasmussen, A.F. et al., "The Open Porous Media Flow reservoir simulator", *Computers and Mathematics with Applications*, 81:159-185, 2021, doi:10.1016/j.camwa.2020.05.014.
- [R52] JutulDarcy.jl, https://github.com/sintefmath/JutulDarcy.jl
- [R53] LangGraph documentation, https://docs.langchain.com/oss/python/langgraph/graph-api

**Recent research on LLM agents (preprints; treat results as unproven for your fields)**
- [R54] Samigullin, L., Shumilin, S., Burnaev, E., "Multi-Agentic Approach for History Matching of Oil Reservoirs" (PetroGraph), arXiv:2605.15028, May 2026. Verified: agents for model review, experiment planning, parameterisation, optimisation, simulation and summary; tested on SPE1, SPE9 and Norne. https://arxiv.org/abs/2605.15028
- [R55] Liu, J. and Wang, N., "AutoSurrogate: An LLM-Driven Multi-Agent Framework for Autonomous Construction of Deep Learning Surrogate Models in Subsurface Flow", arXiv:2604.11945, April 2026; published in *Advanced Engineering Informatics*, vol. 76, art. 105058, Nov 2026. Verified. Tested on **CO2 storage and hydrogen storage**, not on oil black-oil cases, so treat transfer to your fields as unproven. https://arxiv.org/pdf/2604.11945
- [R56] Song, Y., Xiang, H., Lei, Z., Wang, Y., Liu, X., "Subsurface Model Programming: Frontier Large Language Models Natively Interpret and Edit Dynamic Reservoir Models", arXiv:2611.29612, Nov 2026 (RIPED, CNPC). Verified. Reports LLM-edited decks run in OPM Flow and JutulDarcy; one-to-five-run results on PUNQ-S3, an SPE10 sector and UNISIM-IV. Preprint, single group, not independently replicated. https://arxiv.org/pdf/2611.29612

- [R57] NVIDIA Technical Blog, "24/7 Simulation Loops: How Agentic AI Keeps Subsurface Engineering Moving" (agent layer decoupled from the physics engine; well-placement case). https://developer.nvidia.com/blog/24-7-simulation-loops-how-agentic-ai-keeps-subsurface-engineering-moving/ . Vendor material.
- [R58] Matejka, I., Laube, W., Perschke, D., "A Conversational User Interface for Autonomous Reservoir Simulation Deck Generation and Execution", SPE-234136-MS, 2026 (cited in R56; not opened separately).
- [R59] Liu, Z. and Zhou, F., LLM agents with simulation-trained surrogates for multi-objective reservoir development plans, *Scientific Reports*, 2026, doi:10.1038/s41598-026-78530-1 (cited in R56; not opened separately).
- [R60] Moyner, O., "JutulDarcy.jl: a fully differentiable high-performance reservoir simulator based on automatic differentiation", *Computational Geosciences*, 29(4):30, 2025, doi:10.1007/s10596-025-10366-6 (cited in R56).

**Waterflood fractional-flow models**
- [R61] Oliveira, D.S., Horowitz, B., Rojas Tueros, J.A., "Ensemble-based method with combined fractional flow model for waterflooding optimization", *Oil and Gas Science and Technology*, 2021, doi:10.2516/ogst/2020090. Verified. Describes CRM-producer models coupled with the Koval and Gentil fractional-flow models.
- [R62] Gentil, P.H., MSc thesis, University of Texas at Austin, 2005 (the empirical WOR versus cumulative-injection model; cited by R61). Confirm the exact title before citing it in user-facing documents.

Where to use them: R54 for history-match agent design (validated deck edits, human checkpoints); R55 for the surrogate-builder loop; R56 and R58 as a reason to test LLM-proposed deck edits, always as reviewed, typed changes; R57 as an architectural precedent (agents decoupled from the physics engine); R61 and R62 for the CRM oil/water split.

---

## 19. Decisions the owner must make

Claude Code must ask, not assume:

1. First target asset type: conventional waterflood, gas, unconventional, or CO2 storage?
2. Single user, internal team, or commercial SaaS or on-premise product? (Affects licensing and security.)
3. May field data be sent to a hosted AI model?
4. Available compute: cores, memory, GPU, cloud budget?
5. Currency, price decks, fiscal regime and discount rate?
6. Which engineer reviews and signs off the methods?
7. What real or public dataset will prove value?

---

## Appendix A. Verification log (5 December 2026)

This pass completes the check that was started but failed in the earlier session ("equations, links, consistency"). It states what was verified, how, and what was **not** verified.

### A.1 What was checked

| Item | Method | Result |
|---|---|---|
| Golden values in M3, M5 to M9, M12, M14, M16 | Recomputed in Python from the equations as written | All reproduce to the stated precision. Now in `test_golden_values.py` (13 tests pass). |
| Equation forms | Compared with the standard published forms: Standing, Beggs-Robinson, Sutton, Dranchuk-Abou-Kassem (all 11 constants), Havlena-Odeh, Arps, CRM, Welge, Peaceman, Vogel, Joshi, minimum curvature, ES-MDA | No errors in form. One constant inconsistency (Joshi 0.007078 against 0.00708 elsewhere) fixed. A test now guards it. |
| Internal citations | Script: every `[Rn]` in the body resolves; every reference is used | R51 to R53 were never cited in the body; now cited. |
| Cross-references | Script: every "Section N" points to a heading | All resolve. |
| Phase coverage | Every model M1 to M17 mapped to a phase | M1 and M2 were unassigned. M2 now in Phase 2; M1 documented as simulator-solved. |
| Joshi model | No test existed | Regression test added (labelled as not from a primary source). |
| CRM oil fraction | Compared with the CRM literature | Form is Gentil's WOR power law; attribution and caveat added. |

### A.2 Links that failed in the earlier session

| Link | Earlier | Now |
|---|---|---|
| arXiv 2605.15028 (R54) | read | Confirmed. Authors confirmed through the bibliography of R56. |
| arXiv 2604.11945 (R55) | fetch failed | Confirmed (Liu and Wang). Now also in *Advanced Engineering Informatics*. Tested on CO2 and hydrogen storage. |
| arXiv 2611.29612 (R56) | fetch failed | Full text opened. Authors are Song et al. |
| `physicsnemo-sym/.../reservoir_simulation` (R47) | fetch failed | The directory exists. A second location (X-MeshGraphNet) added. |
| `OPM/opm-data` (R51) | fetch failed | Repository live. ODbL 1.0 decks, DBCL 1.0 contents, **no reference results**. |
| build.nvidia.com Nemotron 3.5 Super VL | fetch failed | Model listed. Hosted endpoint is a trial service; see Section 7.8. |
| PyPI: `opm-simulators`, `opm` 2026.10; `resdata` 7.0.2; `langgraph` | not checked | All exist and match. |

### A.3 Not verified: treat as open

- **OPM was not run in this review** (the review sandbox had no network access). The SPE1 and SPE9 results, the 64-run timings and the threading table in Section 6.1 come from the earlier session. Reproduce them in Phase 1 before relying on them.
- Package versions other than those listed in A.2 (optuna, cmaes, pymoo, botorch, gstools, xtgeo, pyvista, welleng, petbox-dca, pywaterflood, pyrestoolbox, dageo, neuraloperator, nvidia-physicsnemo) and their licences. Re-check at install.
- Primary-source equation numbering and the data ranges of correlations other than DAK. The primary papers were not opened. The Phase 2 rule (check each equation against its cited source) still applies in full.
- The Joshi condition L/2 < 0.9 reH and the exact title of Gentil's thesis (R62).
- R58 to R60 were seen only as entries in R56's bibliography.
- Results claimed in R54 to R57 are the authors' own and are not independently replicated.

### A.4 Changes from v1.0

Joshi constant unified and tested; M3 validity note and saturation caveat; M7 oil/water split attributed and caveated; Nemotron trial-terms and licence caution; supply-chain note on unattested OPM wheels; opm-data has no reference results; R47, R51, R54 to R56 corrected and extended; R57 to R62 added; Phase 2 now includes M2; Appendices A to C added.

---

## Appendix B. First-light acceptance script and example work order

### B.1 First light (Phase 1 gate)

Purpose: prove the real simulator runs end to end on a clean machine, using the verified recipe in Section 6.1. **Not executed in the review that produced this file**; Claude Code must run it and paste the output in `docs/reports/phase_1.md`. Check each API name against the installed version first (Section 0.2).

```bash
python3.12 -m venv .venv && . .venv/bin/activate
pip install opm-simulators==2026.10 opm==2026.10 resdata==7.0.2
git clone --depth 1 https://github.com/OPM/opm-data.git benchmarks/data/opm-data   # ODbL: keep attribution
SPE1=$(find benchmarks/data/opm-data -name 'SPE1CASE1.DATA' | head -n1)
python benchmarks/first_light.py "$SPE1"
```

```python
# benchmarks/first_light.py
import os, pathlib, shutil, subprocess, sys
from resdata.summary import Summary

deck = pathlib.Path(sys.argv[1]).resolve()
work = pathlib.Path("runs/first_light"); shutil.rmtree(work, ignore_errors=True)
shutil.copytree(deck.parent, work / "case")              # user files stay read-only
case_deck = work / "case" / deck.name

env = {**os.environ, "OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1",
       "OMP_WAIT_POLICY": "PASSIVE"}
worker = ("import sys\nfrom opm.simulators import BlackOilSimulator\n"
          "sys.exit(BlackOilSimulator(sys.argv[1]).run())")
r = subprocess.run([sys.executable, "-c", worker, str(case_deck)],
                   cwd=work, env=env, timeout=600, capture_output=True, text=True)
assert r.returncode == 0, f"simulator failed: {r.returncode}\n{r.stderr[-2000:]}"

s = Summary(str(case_deck.with_suffix("")))
need = ["FOPR", "FGOR", "WBHP:PROD"]
missing = [k for k in need if k not in s.keys()]
assert not missing, f"vectors missing: {missing}"     # exit 0 with missing vectors is NOT success
fopr, days = s.numpy_vector("FOPR"), s.days
checks = {
    "end day":        (days[-1], 3650.0),
    "FOPR first":     (fopr[0], 20000.0),
    "FOPR last":      (fopr[-1], 5558.1),
    "FGOR last":      (s.numpy_vector("FGOR")[-1], 21.473),
    "PROD BHP last":  (s.numpy_vector("WBHP:PROD")[-1], 1000.0),
}
bad = {k: v for k, v in checks.items() if abs(v[0] - v[1]) > 0.005 * abs(v[1])}
print({k: v for k, v in checks.items()})
assert not bad, f"outside 0.5% of the stored SPE1 values: {bad}"
print("FIRST LIGHT PASSED")
```

If a value differs by more than 0.5%, **stop and report**: it may be a simulator-version change (regenerate and record deliberately) or a real fault. Do not loosen the tolerance to pass.

### B.2 Example work order (Workflow E, one candidate)

The Orchestrator creates one such order per candidate well location and fans them out (Section 7.5). Inputs are artifact references with hashes, never free-text numbers.

```json
{
  "id": "wo_e_0042",
  "study_id": "st_2026_0007",
  "agent": "well_planning.candidate_eval",
  "objective": "Evaluate infill producer at candidate C-17 across the history-matched ensemble",
  "inputs": [
    {"artifact": "ensemble_hm_v3", "sha256": "..."},
    {"artifact": "candidate_C17_trajectory_v1", "sha256": "..."},
    {"artifact": "econ_assumptions_approved_v2", "sha256": "..."}
  ],
  "allowed_tools": ["deck.write_override", "sim.submit_batch", "sim.await_batch",
                    "econ.cashflow", "uncertainty.percentiles"],
  "depends_on": ["wo_e_0010_feasibility"],
  "budget": {"sim_runs": 50, "cpu_seconds": 7200, "llm_calls": 3, "wall_seconds": 5400},
  "acceptance": [
    {"check": "all_runs_terminal", "allow_failed_fraction": 0.05},
    {"check": "mass_balance_error_below", "value": 0.001},
    {"check": "percentiles_from_realisations", "order": "P90<=P50<=P10"},
    {"check": "active_constraints_reported"}
  ],
  "idempotency_key": "st_2026_0007:C17:ens_hm_v3:econ_v2"
}
```

Expected result: `AgentResult` with the per-realisation NPV and volumes as artifacts (tier `simulator`), P90/P50/P10 computed from the realisations, a list of failed runs, and `needs_approval` only if the budget was exceeded.

---

## Appendix C. Dependency plan (resolves P1-8)

Pin **only** what was verified (Appendix A.2); resolve everything else with a lock file generated at install time, and commit the lock file with hashes. Keep GPL packages in optional extras so the API image can be built without them (licensing warning, Section 4.1).

```toml
[project]
requires-python = ">=3.12,<3.13"
dependencies = [
  "fastapi", "uvicorn[standard]", "pydantic>=2", "sse-starlette",
  "sqlalchemy>=2", "alembic", "numpy", "scipy", "pandas", "pyarrow",
  "langgraph>=1.2,<1.3", "langgraph-checkpoint-sqlite",
  "pypdf",          # replaces PyPDF2, which is deprecated
  "pdfminer.six",   # v1.0's pin matched no release; let the lock file resolve it
]

[project.optional-dependencies]
postgres = ["psycopg[binary]", "langgraph-checkpoint-postgres"]
sim      = ["opm-simulators==2026.10", "opm==2026.10", "resdata==7.0.2"]   # GPL-3.0+
optimize = ["optuna", "cmaes", "pymoo", "botorch"]
geo      = ["gstools", "xtgeo", "pyvista", "welleng"]
xcheck   = ["petbox-dca", "pywaterflood", "pyrestoolbox"]                   # pyrestoolbox is GPL-3.0+
ml       = ["torch", "neuraloperator"]                                      # GPU optional; later phase
dev      = ["pytest", "hypothesis", "mypy", "ruff"]
```

Queue: choose **one** (a Postgres-backed queue, RQ or Celery), record the decision and reasons in `docs/design/phase_1.md`, and delete the others. Declare every imported package; add a CI step that fails if an import is missing from `pyproject.toml`.
