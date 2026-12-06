# PetroFlow AI — Engineering Rules & Single Source of Truth

## Architecture
- **Active Backend**: `backend/petroflow/` (FastAPI, SciPy/NumPy, ES-MDA, Surrogate Optimizer, Autonomous Agent Layer, OPM Flow Runners). Do NOT add new code to legacy `backend/app/`.
- **Active Frontend**: `frontend/src/components/pf/` + `frontend/src/lib/v2api.ts` + `frontend/src/lib/pfStore.ts`.
- **Physics Engine Hierarchy (4-Tier Fidelity Ladder)**:
  - Tier 0 (`screening_static`): Intake QC, static volumetrics, initialization check.
  - Tier 1 (`screening_simulator`): Fast 2-phase TPFA-IMPES screening proxy, DCA, CRM, Nodal, PVT.
  - Tier 2 (`coarse_opm` / `surrogate`): Surrogate models trained on physics runs with K-fold validation gates.
  - Tier 3 (`opm_flow_verified`): Full-physics 3-phase black-oil C++ **OPM Flow** (GitHub Actions / Docker).

## Non-Negotiable Engineering Rules
1. **Never fabricate geology or metrics**: No synthetic domes/faults; no hard-coded `0.0` mass-balance errors (parse from `.PRT` or store `null`).
2. **Never overwrite optimized cases with base OPM runs**: Base (`opm_base_run`) and Recommended (`opm_recommended_run`) decks are stored and verified separately.
3. **Never regex-edit user decks**: Write generated include files (`overrides.inc`, `schedule_patch.inc`) and insert clean `INCLUDE` directives.
4. **LLM-Off Completion**: The full numerical workflow (Plan → QC → Sensitivity → ES-MDA → Surrogate Optimize → Economics → Verifier) MUST complete deterministically with LLM disabled.
5. **Public Repo Data Governance**: GitHub Actions OPM runs in a public repository have public logs — use public benchmarks only on that path.
6. **Before using any third-party API** (OPM Python bindings, `resdata`, `optuna`, `langgraph`), check `docs/REFERENCES.md`, verify installed version with `pip show`, and write a smoke test.
