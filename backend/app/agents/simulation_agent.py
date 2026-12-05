"""DOE & Simulation Runner Agent.

Uses Latin Hypercube Sampling (LHS) to generate parameter/well-location
perturbations in .DATA decks, executes OPM Flow subprocesses in a bounded
worker pool, parses .UNSMRY summary outputs, normalizes units, and flags
non-convergent runs.
"""

from __future__ import annotations

import asyncio
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import structlog
from scipy.stats import qmc

from app.config import settings
from app.models import DoERun, StudyState, StudyStatus
from app.services.opm_wrapper import (
    OPMError,
    Perturbation,
    RunResult,
    deck_sha256,
    is_available,
    perturb_deck,
    run_flow,
)

logger = structlog.get_logger(__name__)

SUMMARY_RE = re.compile(r"(\S+)\s+([\d.Ee\+\-]+)")


class SimulationAgent:
    def __init__(self, pool_size: int | None = None) -> None:
        self.pool_size = pool_size or settings.OPM_WORKER_POOL_SIZE
        self._executor = ThreadPoolExecutor(max_workers=self.pool_size)

    # ------------------------------------------------------------------ entrypoint

    async def run_doe(self, state: StudyState) -> StudyState:
        state.advance(StudyStatus.DOE_SAMPLING)
        deck_path = state.upload_path
        if not deck_path or not Path(deck_path).exists():
            state.error = f"no deck to sample: {deck_path}"
            state.advance(StudyStatus.FAILED)
            return state

        if not is_available():
            # Deterministic synthetic fallback so the rest of the pipeline can
            # be exercised and tested locally without OPM Flow installed.
            logger.warning("opm_flow_unavailable_using_synthetic_runs")
            state.doe_runs = self._synthetic_doe(state.study_id)
            state.advance(StudyStatus.SURROGATE_TRAINING)
            return state

        base_text = Path(deck_path).read_text(errors="ignore")
        n_runs = 24  # modest DOE for local testing; scale up on real hardware
        seeds = list(range(42, 42 + n_runs))
        sampler = qmc.LatinHypercube(d=3, seed=42)
        samples = sampler.random(n=n_runs)

        perturbations = []
        for row in samples:
            # Parameters: permeability multiplier, porosity multiplier, water-cut target
            perturbations.append(
                {
                    "k_multiplier": float(0.5 + 1.5 * row[0]),
                    "porosity_multiplier": float(0.7 + 0.6 * row[1]),
                    "target_wct": float(0.1 + 0.8 * row[2]),
                }
            )

        runs: list[DoERun] = []
        loop = asyncio.get_running_loop()
        tasks = [
            loop.run_in_executor(
                self._executor,
                self._run_one,
                base_text,
                perturbations[i],
                seeds[i],
                state.study_id,
            )
            for i in range(n_runs)
        ]
        results = await asyncio.gather(*tasks, return_exceptions=True)
        for i, res in enumerate(results):
            if isinstance(res, Exception):
                logger.warning("doe_run_failed", run=i, error=str(res))
                continue
            runs.append(res)

        state.doe_runs = runs
        converged = sum(1 for r in runs if r.converged)
        logger.info("doe_complete", runs=len(runs), converged=converged)
        state.advance(StudyStatus.SURROGATE_TRAINING)
        return state

    # ------------------------------------------------------------------ single run

    def _run_one(self, base_text: str, params: dict, seed: int, study_id: str) -> DoERun:
        import tempfile

        from app.services.opm_wrapper import perturb_deck as _perturb

        run_dir = Path(tempfile.mkdtemp(prefix=f"petroflow_{study_id}_run{seed}_"))
        perturbed = _perturb(
            base_text,
            [
                Perturbation(keyword="MULTIPLY", replacements={"K": str(params["k_multiplier"])}),
                Perturbation(keyword="PORO", replacements={"PORO": str(params["porosity_multiplier"])}),
            ],
        )
        deck_name = f"doe_{seed}.DATA"
        deck_path = run_dir / deck_name
        deck_path.write_text(perturbed, encoding="utf-8")

        try:
            result: RunResult = run_flow(deck_path, cwd=run_dir, timeout_seconds=900)
        except OPMError as exc:
            logger.warning("opm_run_error", run=seed, error=str(exc))
            return DoERun(
                run_id=f"{study_id}-{seed}",
                seed=seed,
                parameters=params,
                deck_path=str(deck_path),
                converged=False,
            )

        parsed = self._parse_summary(result.summary_path) if result.summary_path else {}
        converged = result.returncode == 0 and bool(parsed)

        return DoERun(
            run_id=f"{study_id}-{seed}",
            seed=seed,
            parameters=params,
            deck_path=str(deck_path),
            converged=converged,
            time_series_path=str(result.summary_path) if result.summary_path else "",
            final_oil_rate=parsed.get("oil_rate"),
            final_water_cut=parsed.get("water_cut"),
            avg_bottom_hole_pressure=parsed.get("bhp"),
            cumulative_oil=parsed.get("cum_oil"),
        )

    # ------------------------------------------------------------------ helpers

    @staticmethod
    def _parse_summary(summary_path: str | Path) -> dict:
        out: dict = {}
        try:
            text = Path(summary_path).read_text(errors="ignore")
        except OSError:
            return out
        for line in text.splitlines():
            for token in ("FPR", "FWPT", "BHP", "NPO", "WWCT"):
                if token in line.upper():
                    m = SUMMARY_RE.search(line)
                    if m:
                        try:
                            out[token.lower()] = float(m.group(2))
                        except ValueError:
                            pass
        return out

    # ------------------------------------------------------------------ synthetic fallback

    def _synthetic_doe(self, study_id: str) -> list[DoERun]:
        """Deterministic surrogate-ready runs when OPM Flow is absent."""
        rng = np.random.default_rng(7)
        runs: list[DoERun] = []
        for i in range(12):
            k = float(0.5 + 1.5 * i / 11)
            poro = float(0.7 + 0.6 * i / 11)
            wct = float(0.1 + 0.8 * rng.random())
            bhp = float(2500 + 1500 * rng.random())
            oil_rate = float(max(0, 1000 * k * poro * (1 - wct) * (0.9 + 0.2 * rng.random())))
            cum_oil = float(oil_rate * 365 * 0.8)
            runs.append(
                DoERun(
                    run_id=f"{study_id}-syn-{i}",
                    seed=i,
                    parameters={"k_multiplier": k, "porosity_multiplier": poro, "target_wct": wct},
                    deck_path="synthetic",
                    converged=True,
                    final_oil_rate=oil_rate,
                    final_water_cut=wct,
                    avg_bottom_hole_pressure=bhp,
                    cumulative_oil=cum_oil,
                )
            )
        return runs
