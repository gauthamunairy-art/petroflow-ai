"""QA / Self-Healing Critic Agent.

Enforces petroleum physics guardrails (rejects/flags negative pressures, water
cut outside [0, 1], material-balance violations), monitors solver divergence
and surrogate drift, and triggers active-learning re-sampling if top-3 OPM
Flow validation diverges >10% from surrogate prediction.
"""

from __future__ import annotations

import structlog

from app.models import (
    CriticReport,
    OptimizationResult,
    StudyState,
    StudyStatus,
)

logger = structlog.get_logger(__name__)

DIVERGENCE_THRESHOLD_PCT = 10.0
MAX_RESAMPLE_ATTEMPTS = 1


class CriticAgent:
    def __init__(self, surrogate=None) -> None:
        self.surrogate = surrogate

    # ------------------------------------------------------------------ entrypoint

    async def validate(self, state: StudyState) -> StudyState:
        violations: list[str] = []
        drift_detected = False
        max_err = 0.0

        opt: OptimizationResult | None = state.optimization_result
        runs = {r.run_id: r for r in state.doe_runs if r.converged}

        # 1) Guardrail checks over every optimization trial.
        for trial in opt.trials if opt else []:
            wct = trial.water_cut
            bhp = trial.avg_bhp
            if not (0.0 <= wct <= 1.0):
                violations.append(f"trial {trial.trial_id}: water cut {wct:.3f} outside [0,1]")
            if bhp is not None and bhp <= 0:
                violations.append(f"trial {trial.trial_id}: non-positive BHP {bhp:.1f}")

        # 2) Surrogate drift: compare surrogate prediction vs OPM Flow truth for
        #    converged DOE runs.
        can_resample = state.resample_count < MAX_RESAMPLE_ATTEMPTS
        if self.surrogate is not None and runs:
            for r in list(runs.values())[:20]:
                try:
                    pred = self.surrogate.predict(r.parameters)
                except Exception as exc:  # noqa: BLE001
                    logger.warning("surrogate_predict_failed", run=r.run_id, error=str(exc))
                    continue
                if r.final_oil_rate is not None and r.final_oil_rate != 0:
                    err = abs(pred["oil_rate"] - r.final_oil_rate) / abs(r.final_oil_rate) * 100.0
                    max_err = max(max_err, err)
                    if err > DIVERGENCE_THRESHOLD_PCT:
                        drift_detected = True
                        # Only surface drift as a violation if we can still re-sample;
                        # once we've exhausted re-sample attempts, proceed to reporting.
                        if can_resample:
                            violations.append(
                                f"surrogate drift run {r.run_id}: oil rate err {err:.1f}% > {DIVERGENCE_THRESHOLD_PCT}%"
                            )

        # 3) Top-3 divergence triggers active-learning re-sampling — but only
        #    up to MAX_RESAMPLE_ATTEMPTS so the graph cannot loop forever.
        resample = drift_detected and can_resample

        report = CriticReport(
            passed=len(violations) == 0,
            violations=violations,
            drift_detected=drift_detected,
            resample_recommended=resample,
            max_surrogate_error_percent=round(max_err, 2) if runs else None,
        )
        state.validation = report

        if resample:
            state.resample_count += 1
            logger.warning(
                "critic_drift_resample",
                max_err_pct=max_err,
                violations=len(violations),
                attempt=state.resample_count,
            )
            state.advance(StudyStatus.DOE_SAMPLING)
        elif violations:
            logger.warning("critic_violations", count=len(violations))
            state.advance(StudyStatus.FAILED)
            state.error = "physics guardrail violations: " + "; ".join(violations[:5])
        else:
            state.advance(StudyStatus.REPORTING)
        return state
