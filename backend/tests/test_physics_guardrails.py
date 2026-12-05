"""QA / Critic physics guardrail tests (spec Section 3)."""

from __future__ import annotations

import pytest

from app.agents.critic_agent import CriticAgent
from app.models import (
    OptimizationResult,
    OptimizationTrial,
    StudyState,
    StudyStatus,
)


def _trial(trial_id, water_cut, bhp, npv=100.0, rf=0.3, constraints_ok=True):
    return OptimizationTrial(
        trial_id=trial_id,
        parameters={"k_multiplier": 1.0, "porosity_multiplier": 1.0, "target_wct": water_cut},
        npv=npv,
        recovery_factor=rf,
        water_cut=water_cut,
        avg_bhp=bhp,
        constraints_ok=constraints_ok,
    )


def test_guardrails_pass_when_all_trials_in_bounds():
    state = StudyState(study_id="s1")
    state.optimization_result = OptimizationResult(
        study_name="s1",
        n_trials=2,
        best_parameters={"k_multiplier": 1.0},
        best_npv=200.0,
        best_recovery_factor=0.35,
        trials=[
            _trial(1, 0.2, 2500.0),
            _trial(2, 0.0, 3000.0),
        ],
        p10_npv=100.0,
        p50_npv=200.0,
        p90_npv=300.0,
        top3=[],
    )
    agent = CriticAgent(surrogate=None)
    result = asyncio_run(agent.validate(state))

    assert result.status == StudyStatus.REPORTING
    assert result.validation.passed is True
    assert result.validation.violations == []


def test_water_cut_out_of_bounds_flagged():
    state = StudyState(study_id="s2")
    state.optimization_result = OptimizationResult(
        study_name="s2",
        n_trials=1,
        best_parameters={},
        best_npv=50.0,
        best_recovery_factor=0.1,
        trials=[_trial(1, 1.5, 2500.0)],  # WCT > 1
        p10_npv=0.0, p50_npv=0.0, p90_npv=0.0, top3=[],
    )
    agent = CriticAgent(surrogate=None)
    result = asyncio_run(agent.validate(state))

    assert result.status == StudyStatus.FAILED
    assert result.validation.passed is False
    assert any("water cut" in v.lower() for v in result.validation.violations)


def test_negative_bhp_flagged():
    state = StudyState(study_id="s3")
    state.optimization_result = OptimizationResult(
        study_name="s3",
        n_trials=1,
        best_parameters={},
        best_npv=50.0,
        best_recovery_factor=0.1,
        trials=[_trial(1, 0.2, -100.0)],  # negative BHP
        p10_npv=0.0, p50_npv=0.0, p90_npv=0.0, top3=[],
    )
    agent = CriticAgent(surrogate=None)
    result = asyncio_run(agent.validate(state))

    assert result.status == StudyStatus.FAILED
    assert any("bhp" in v.lower() for v in result.validation.violations)


class FakeSurrogate:
    def predict(self, parameters):
        return {"oil_rate": 1000.0, "water_cut": 0.2, "bhp": 2500.0}


def test_surrogate_drift_triggers_resample(monkeypatch):
    state = StudyState(study_id="s4")
    state.doe_runs = [
        _make_run("r1", {"k_multiplier": 1.0}, final_oil_rate=1000.0),
    ]
    state.optimization_result = OptimizationResult(
        study_name="s4",
        n_trials=1,
        best_parameters={},
        best_npv=50.0,
        best_recovery_factor=0.1,
        trials=[_trial(1, 0.2, 2500.0)],
        p10_npv=0.0, p50_npv=0.0, p90_npv=0.0, top3=[],
    )
    # Surrogate predicts 2000 vs truth 1000 -> 100% error > 10% threshold.
    class DriftSurrogate:
        def predict(self, parameters):
            return {"oil_rate": 2000.0, "water_cut": 0.2, "bhp": 2500.0}

    agent = CriticAgent(surrogate=DriftSurrogate())
    result = asyncio_run(agent.validate(state))

    assert result.status == StudyStatus.DOE_SAMPLING  # re-sample triggered
    assert result.validation.drift_detected is True
    assert result.validation.resample_recommended is True


def test_no_converged_runs_no_drift():
    state = StudyState(study_id="s5")
    state.doe_runs = []
    state.optimization_result = OptimizationResult(
        study_name="s5",
        n_trials=0,
        best_parameters={},
        best_npv=0.0,
        best_recovery_factor=0.0,
        trials=[],
        p10_npv=0.0, p50_npv=0.0, p90_npv=0.0, top3=[],
    )
    agent = CriticAgent(surrogate=None)
    result = asyncio_run(agent.validate(state))

    assert result.validation.drift_detected is False
    assert result.validation.passed is True


# ------------------------------------------------------------------ helpers

import asyncio  # noqa: E402


def asyncio_run(coro):
    return asyncio.run(coro)


def _make_run(run_id, parameters, final_oil_rate):
    from app.models import DoERun

    return DoERun(
        run_id=run_id,
        seed=1,
        parameters=parameters,
        deck_path="x",
        converged=True,
        final_oil_rate=final_oil_rate,
    )
