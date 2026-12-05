from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

from app.config import settings
from app.models import (
    DoERun,
    Provenance,
    SimulationRunStatus,
    StudyState,
    StudyStatus,
    ValueSource,
)
from app.services.opm_wrapper import (
    OPMError,
    deck_family_sha256,
    is_available,
    prepare_run_case,
    read_summary,
    run_flow,
    write_run_manifest,
)


class SimulationAgent:
    def __init__(self, pool_size: int | None = None) -> None:
        self._executor = ThreadPoolExecutor(
            max_workers=pool_size or settings.effective_worker_count(),
            thread_name_prefix="opm-run",
        )

    async def run_doe(self, state: StudyState) -> StudyState:
        state.advance(StudyStatus.DOE_SAMPLING)

        try:
            deck_path = self._resolve_deck(state.upload_path)
        except OPMError as exc:
            return self._block(state, str(exc))

        if not is_available():
            return self._block(
                state,
                "Real OPM Flow is unavailable. Install backend[sim] on Linux x86-64 "
                "or use WSL2/Docker. Synthetic production results are disabled.",
            )

        loop = asyncio.get_running_loop()
        try:
            base_run = await loop.run_in_executor(
                self._executor,
                self._run_base_case,
                deck_path,
                state.study_id,
            )
        except Exception as exc:
            state.error = f"Base OPM simulation failed: {exc}"
            state.advance(StudyStatus.FAILED)
            return state

        state.doe_runs = [base_run]

        if base_run.status is not SimulationRunStatus.SUCCEEDED:
            state.error = base_run.error or "Base OPM simulation failed."
            state.advance(StudyStatus.FAILED)
            return state

        state.report = {
            "study_id": state.study_id,
            "status": StudyStatus.COMPLETED.value,
            "solver_tier": "OPM Flow Verified",
            "doe_runs": 1,
            "converged_runs": 1,
            "base_run": base_run.model_dump(mode="json"),
            "note": (
                "Phase 0 runs the uploaded base deck through real OPM Flow. "
                "DOE, surrogate training and optimisation remain blocked until typed "
                "deck overrides and INIT read-back verification are implemented."
            ),
        }
        state.advance(StudyStatus.COMPLETED)
        return state

    def _run_base_case(self, source_deck: Path, study_id: str) -> DoERun:
        run_id = f"{study_id}-{uuid4().hex[:10]}"
        run_dir = settings.SANDBOX_ROOT / study_id / run_id
        copied_deck = prepare_run_case(source_deck, run_dir)

        result = run_flow(
            copied_deck,
            cwd=copied_deck.parent,
            timeout_seconds=settings.OPM_FLOW_TIMEOUT_SECONDS,
        )

        summary = None
        if result.status is SimulationRunStatus.SUCCEEDED:
            summary = read_summary(result.case_root)

        write_run_manifest(
            run_dir / "manifest.json",
            source_deck=source_deck,
            run_result=result,
            parameters={},
        )

        values = summary.values if summary else {}
        return DoERun(
            run_id=run_id,
            seed=0,
            parameters={},
            deck_path=str(copied_deck.name),
            status=result.status,
            converged=result.status is SimulationRunStatus.SUCCEEDED,
            time_series_path=result.summary_path or "",
            final_oil_rate=values.get("final_oil_rate"),
            final_water_cut=values.get("final_water_cut"),
            avg_bottom_hole_pressure=values.get("avg_bottom_hole_pressure"),
            cumulative_oil=values.get("cumulative_oil"),
            end_day=summary.end_day if summary else None,
            runtime_seconds=result.runtime_seconds,
            warnings=result.warnings,
            error=result.error,
            units=summary.units if summary else {},
            provenance=Provenance(
                source=ValueSource.SIMULATOR,
                method="OPM Flow black-oil simulation",
                version="2026.10",
                input_hashes={"deck_family": deck_family_sha256(source_deck.parent)},
            ),
        )

    @staticmethod
    def _resolve_deck(upload_path: str) -> Path:
        if not upload_path:
            raise OPMError("No uploaded deck is associated with this study.")

        candidate = Path(upload_path).resolve()
        if candidate.is_file() and candidate.suffix.upper() == ".DATA":
            return candidate

        if candidate.is_dir():
            decks = sorted(candidate.rglob("*.DATA"))
            if not decks:
                raise OPMError("The uploaded package contains no .DATA deck.")
            if len(decks) > 1:
                names = ", ".join(path.name for path in decks[:10])
                raise OPMError(f"Multiple main decks were found. Select one explicitly: {names}")
            return decks[0]

        raise OPMError(f"Uploaded path does not exist: {candidate.name}")

    @staticmethod
    def _block(state: StudyState, reason: str) -> StudyState:
        state.error = reason
        state.advance(StudyStatus.BLOCKED)
        return state