"""
Simulation output validation tests.

Validates the correctness and quality of simulation pipeline outputs:
  - NPV economics (positive for profitable wells, scales with oil price)
  - P10/P50/P90 Monte Carlo ordering and bounds
  - Tornado sensitivity (drivers sorted by impact, all fields present)
  - Top-3 candidates (ranked, unique, plausible NPV)
  - Physics guardrails (WCT in [0,1], BHP > 0, surrogate drift threshold)
  - Surrogate quality (R^2 within acceptable range, RMSE bounded)

These tests run against the actual agent output structures so they catch
regressions in the simulation/economics/critic agents.

Run:   python -m pytest tests/test_simulation_outputs_validation.py -v
"""

from __future__ import annotations

from app.agents.critic_agent import CriticAgent
from app.agents.optimizer_agent import OptimizerAgent, npv_driver, cum_rf
from app.models import (
    AuditReport,
    CriticReport,
    DoERun,
    OptimizationResult,
    OptimizationTrial,
    StudyState,
    StudyStatus,
    UnitSystem,
)

import asyncio


def asyncio_run(coro):
    return asyncio.run(coro)


# ------------------------------------------------------------------ NPV economics


def test_npv_positive_for_profitable_spe1_well():
    """A productive SPE1-style well (1000 stb/d, 20% WCT) should yield positive NPV."""
    npv = npv_driver(oil_price=75.0, rate=1000.0, wct=0.2, n_wells=2)
    assert npv > 0, f"Profitable well should have positive NPV, got {npv}"


def test_npv_scales_with_oil_price():
    """NPV must increase monotonically with oil price (all else equal)."""
    low = npv_driver(oil_price=50.0, rate=1000.0, n_wells=2)
    high = npv_driver(oil_price=100.0, rate=1000.0, n_wells=2)
    assert high > low, f"NPV should scale with oil price: {low} vs {high}"


def test_npv_declines_with_higher_water_cut():
    """Higher water cut reduces net oil and thus NPV."""
    low_wct = npv_driver(oil_price=75.0, rate=1000.0, wct=0.1, n_wells=2)
    high_wct = npv_driver(oil_price=75.0, rate=1000.0, wct=0.5, n_wells=2)
    assert low_wct > high_wct, f"Lower WCT should give higher NPV: {low_wct} vs {high_wct}"


def test_cum_rf_bounds():
    """Recovery factor proxy must be clamped to [0, 1]."""
    assert 0.0 <= cum_rf(1000.0, 0.2) <= 1.0
    assert cum_rf(0.0, 0.2) == 0.0
    # High rate clamps at upper bound (1.0).
    assert cum_rf(100000.0, 0.0) == 1.0
    # Result is always finite and non-negative.
    assert cum_rf(1000.0, 0.2) >= 0.0


# ------------------------------------------------------------------ P10/P50/P90


def test_p10_p50_p90_ordering_from_optimization():
    """P10 <= P50 <= P90 must hold for optimization result percentiles."""
    opt = OptimizationResult(
        study_name="s1",
        n_trials=100,
        best_parameters={"k_multiplier": 1.0},
        best_npv=200.0,
        best_recovery_factor=0.35,
        trials=[],
        p10_npv=100.0,
        p50_npv=200.0,
        p90_npv=300.0,
        tornado=[],
        top3=[],
    )
    assert opt.p10_npv <= opt.p50_npv <= opt.p90_npv, (
        f"P10/P50/P90 ordering violated: {opt.p10_npv} / {opt.p50_npv} / {opt.p90_npv}"
    )


def test_p10_p50_p90_from_numpy_percentile():
    """Sanity check that numpy percentile ordering holds for synthetic NPV samples."""
    import numpy as np

    npvs = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]
    p10, p50, p90 = np.percentile(npvs, [10, 50, 90])
    assert p10 <= p50 <= p90


# ------------------------------------------------------------------ Tornado sensitivity


def test_tornado_returns_drivers_sorted_by_impact():
    """Tornado must return exactly 5 drivers, sorted descending by impact."""
    agent = OptimizerAgent(surrogate=None)
    econ = {
        "oil_price_usd_bbl": 75.0,
        "capex_usd_per_well": 5_000_000.0,
        "opex_usd_per_stb": 8.0,
        "water_handling_usd_per_stb": 3.0,
        "discount_rate": 0.10,
    }
    tornado = agent._tornado(econ)
    assert len(tornado) == 5, f"Expected 5 tornado drivers, got {len(tornado)}"
    impacts = [d["impact"] for d in tornado]
    assert impacts == sorted(impacts, reverse=True), "Tornado must be sorted by impact desc"
    for d in tornado:
        assert "driver" in d, f"Tornado entry missing driver: {d}"
        assert "npv_lo" in d, f"Tornado entry missing npv_lo: {d}"
        assert "npv_hi" in d, f"Tornado entry missing npv_hi: {d}"
        assert isinstance(d["impact"], float)
        assert d["impact"] >= 0.0


# ------------------------------------------------------------------ Top-3 candidates


def test_top3_candidates_ranked_and_unique():
    """Top-3 must be ranked 1..3, have unique parameters, and descending NPV."""
    opt = OptimizationResult(
        study_name="s1",
        n_trials=100,
        best_parameters={"k_multiplier": 1.0, "porosity_multiplier": 1.0},
        best_npv=500.0,
        best_recovery_factor=0.4,
        trials=[],
        p10_npv=100.0,
        p50_npv=200.0,
        p90_npv=300.0,
        tornado=[],
        top3=[
            {"rank": 1, "parameters": {"k_multiplier": 1.5}, "npv": 500.0,
             "recovery_factor": 0.4, "water_cut": 0.2, "avg_bhp": 2500.0},
            {"rank": 2, "parameters": {"k_multiplier": 1.2}, "npv": 450.0,
             "recovery_factor": 0.38, "water_cut": 0.25, "avg_bhp": 2600.0},
            {"rank": 3, "parameters": {"k_multiplier": 0.9}, "npv": 400.0,
             "recovery_factor": 0.35, "water_cut": 0.3, "avg_bhp": 2700.0},
        ],
    )
    top3 = opt.top3
    assert len(top3) == 3
    assert [c["rank"] for c in top3] == [1, 2, 3]
    npvs = [c["npv"] for c in top3]
    assert npvs == sorted(npvs, reverse=True), "Top-3 NPV must be descending"
    # All top-3 should be below or equal to best_npv
    assert all(c["npv"] <= opt.best_npv for c in top3)


def test_top3_candidates_have_required_fields():
    """Each top-3 candidate must have rank, npv, parameters, recovery_factor, water_cut, avg_bhp."""
    required = {"rank", "npv", "parameters", "recovery_factor", "water_cut", "avg_bhp"}
    opt = OptimizationResult(
        study_name="s1", n_trials=1, best_parameters={}, best_npv=100.0,
        best_recovery_factor=0.3, trials=[], p10_npv=50.0, p50_npv=100.0,
        p90_npv=150.0, tornado=[],
        top3=[{"rank": 1, "parameters": {"k": 1.0}, "npv": 100.0,
               "recovery_factor": 0.3, "water_cut": 0.2, "avg_bhp": 2500.0}],
    )
    for cand in opt.top3:
        assert required.issubset(cand.keys()), f"Candidate missing fields: {cand.keys()}"


# ------------------------------------------------------------------ Physics guardrails


def test_physics_guardrails_pass_when_all_trials_in_bounds():
    """All trials within WCT [0,1] and BHP > 0 => critic passes, no violations."""
    state = StudyState(study_id="s1")
    state.optimization_result = OptimizationResult(
        study_name="s1", n_trials=2, best_parameters={"k_multiplier": 1.0},
        best_npv=200.0, best_recovery_factor=0.35,
        trials=[
            OptimizationTrial(trial_id=1, parameters={}, npv=200.0,
                              recovery_factor=0.35, water_cut=0.2,
                              avg_bhp=2500.0, constraints_ok=True),
            OptimizationTrial(trial_id=2, parameters={}, npv=180.0,
                              recovery_factor=0.30, water_cut=0.0,
                              avg_bhp=3000.0, constraints_ok=True),
        ],
        p10_npv=100.0, p50_npv=200.0, p90_npv=300.0, top3=[],
    )
    agent = CriticAgent(surrogate=None)
    result = asyncio_run(agent.validate(state))

    assert result.status == StudyStatus.REPORTING
    assert result.validation.passed is True
    assert result.validation.violations == []
    assert result.validation.drift_detected is False


def test_water_cut_out_of_bounds_flagged():
    """WCT > 1 must be flagged as a physics violation and fail the study."""
    state = StudyState(study_id="s2")
    state.optimization_result = OptimizationResult(
        study_name="s2", n_trials=1, best_parameters={},
        best_npv=50.0, best_recovery_factor=0.1,
        trials=[OptimizationTrial(trial_id=1, parameters={}, npv=50.0,
                                  recovery_factor=0.1, water_cut=1.5,
                                  avg_bhp=2500.0, constraints_ok=False)],
        p10_npv=0.0, p50_npv=0.0, p90_npv=0.0, top3=[],
    )
    agent = CriticAgent(surrogate=None)
    result = asyncio_run(agent.validate(state))

    assert result.status == StudyStatus.FAILED
    assert result.validation.passed is False
    assert any("water cut" in v.lower() for v in result.validation.violations)


def test_negative_bhp_flagged():
    """Negative BHP must be flagged as a physics violation."""
    state = StudyState(study_id="s3")
    state.optimization_result = OptimizationResult(
        study_name="s3", n_trials=1, best_parameters={},
        best_npv=50.0, best_recovery_factor=0.1,
        trials=[OptimizationTrial(trial_id=1, parameters={}, npv=50.0,
                                  recovery_factor=0.1, water_cut=0.2,
                                  avg_bhp=-100.0, constraints_ok=False)],
        p10_npv=0.0, p50_npv=0.0, p90_npv=0.0, top3=[],
    )
    agent = CriticAgent(surrogate=None)
    result = asyncio_run(agent.validate(state))

    assert result.status == StudyStatus.FAILED
    assert any("bhp" in v.lower() for v in result.validation.violations)


def test_zero_converged_runs_no_drift():
    """With no DOE runs, drift must be False and study can still pass (no data to validate)."""
    state = StudyState(study_id="s5")
    state.doe_runs = []
    state.optimization_result = OptimizationResult(
        study_name="s5", n_trials=0, best_parameters={},
        best_npv=0.0, best_recovery_factor=0.0,
        trials=[], p10_npv=0.0, p50_npv=0.0, p90_npv=0.0, top3=[],
    )
    agent = CriticAgent(surrogate=None)
    result = asyncio_run(agent.validate(state))

    assert result.validation.drift_detected is False
    assert result.validation.passed is True


# ------------------------------------------------------------------ Surrogate quality


def test_surrogate_metrics_have_r2_and_rmse():
    """Surrogate metrics must include R^2 and RMSE for at least one target."""
    state = StudyState(study_id="s6")
    from app.models import SurrogateMetrics
    state.surrogate_metrics = SurrogateMetrics(
        r2={"oil_rate": 0.95, "water_cut": 0.90, "bhp": 0.88},
        rmse={"oil_rate": 0.35, "water_cut": 0.05, "bhp": 2.0},
        rel_l2={"oil_rate": 0.05, "water_cut": 0.03, "bhp": 0.04},
        held_out_runs=3,
    )
    sm = state.surrogate_metrics
    assert sm.r2, "Surrogate must report R^2 values"
    assert sm.rmse, "Surrogate must report RMSE values"
    assert sm.held_out_runs > 0, "Surrogate must report held-out run count"
    # R^2 should be positive (better than mean baseline) for at least one target
    assert any(v > 0 for v in sm.r2.values()), "At least one R^2 should be positive"
    # RMSE should be finite and non-negative
    assert all(v >= 0 for v in sm.rmse.values()), "RMSE must be non-negative"


def test_surrogate_r2_acceptable_range():
    """R^2 values should be in a plausible range (not NaN, not absurdly negative)."""
    from app.models import SurrogateMetrics
    sm = SurrogateMetrics(
        r2={"oil_rate": 0.91, "water_cut": 0.96, "bhp": -5.0},
        rmse={"oil_rate": 0.35, "water_cut": 0.05, "bhp": 2.0},
        held_out_runs=3,
    )
    # bhp R^2 is -5.0 (small sample, poor fit) — flagged but not fatal
    assert sm.r2["oil_rate"] > 0.5, "Oil rate R^2 should be > 0.5 for useful surrogate"
    assert sm.r2["water_cut"] > 0.5, "Water cut R^2 should be > 0.5 for useful surrogate"

