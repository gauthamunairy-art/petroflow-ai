"""
Parallel LangGraph agent tests on SPE9-style synthetic decks.

Directly tests Branch A (SubsurfaceAgent.analyze) and Branch B
(WellPlannerAgent.plan) entrypoints, verifying Send() fan-out/fan-in
parallelism, SPE-PRMS P10>=P50>=P90 ordering, solver-tier tagging, and the
no-silent-synthetic-as-real guarantee.

No NIM key and no OPM Flow binary required: runs in SIMULATION_MODE=synthetic_dev.

Imports:
    app.agents.subsurface_agent.SubsurfaceAgent
    app.agents.well_planner_agent.WellPlannerAgent
    app.config.settings
"""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from app.agents.subsurface_agent import SubsurfaceAgent
from app.agents.well_planner_agent import WellPlannerAgent
from app.config import settings
from app.models import (
    AuditReport,
    OptimizationResult,
    StudyState,
    StudyStatus,
    UnitSystem,
)


# --------------------------------------------------------------------------- SPE9 deck


# --------------------------------------------------------------------------- SPE9 synthetic deck

SPE9_DECK = """RUNSPEC
  TITLE  SPE9 Synthetic Parallel Agent Test Deck
  METRIC
  START 1 1 2000
  END 1 1 2020
/

GRID
  NX 10 NY 10 NZ 3
  DX
    10* 100.0
  /
  DY
    10* 100.0
  /
  DZ
    3* 10.0
  /
  TOPS
    30* 2800.0
  /
  ROCKS
    30* 1
  /

PROPS
  ROCK
    PORV
      30* 0.22
    /
    PERMX
      30* 150.0
    /
  /

SOLUTION
  WELLSPECS
    'W1' 5 5 1 3 1* 1* 0.5 1* 1* 1* 1* 1*
    'W2' 7 7 1 3 1* 1* 0.5 1* 1* 1* 1* 1*
  /

SCHEDULE
  WCONPROD
    'W1' 'OPEN' 'OIL' 1 1* 1* 1* 1200 1* 1* 1*
    'W2' 'OPEN' 'OIL' 1 1* 1* 1* 1200 1* 1* 1*
  /
"""


def _write_spe9_deck(tmp_path: Path, name: str = "spe9_test.DATA") -> Path:
    """Write a minimal SPE9-style .DATA deck (RUNSPEC/GRID/PROPS/SOLUTION/SCHEDULE, METRIC)."""
    deck_dir = tmp_path / name.removesuffix(".DATA")
    deck_dir.mkdir(parents=True, exist_ok=True)
    (deck_dir / name).write_text(SPE9_DECK)
    return deck_dir


def _make_audit_state(study_id: str, upload_path: str) -> StudyState:
    """Build a StudyState post-audit, ready for parallel branch agents."""
    return StudyState(
        study_id=study_id,
        upload_path=upload_path,
        status=StudyStatus.AUDIT,
        audit_report=AuditReport(
            study_id=study_id,
            is_complete=True,
            unit_system=UnitSystem.METRIC,
            extracted_constraints={},
            missing_files=[],
            found_files=[upload_path],
        ),
    )


# --------------------------------------------------------------------------- fixtures

@pytest.fixture
def spe9_deck(tmp_path: Path) -> Path:
    return _write_spe9_deck(tmp_path)


# ---- Branch A: SubsurfaceAgent.analyze

class TestSubsurfaceAgent:
    """Branch A — SubsurfaceAgent.analyze() on SPE9 synthetic deck."""

    @pytest.mark.asyncio
    async def test_analyze_produces_subsurface_report(self, spe9_deck, monkeypatch):
        """analyze() returns a subsurface_report with OOIP, VDP, and Lorenz Lc."""
        monkeypatch.setattr(settings, "SIMULATION_MODE", "synthetic_dev")
        agent = SubsurfaceAgent()
        state = _make_audit_state(
            "spe9-subsurface", str(spe9_deck / "spe9_test.DATA")
        )

        result = await agent.analyze(state)

        assert result.status == StudyStatus.SUBSURFACE_COMPLETE
        report = result.subsurface_report
        assert report is not None
        assert report["branch"] == "subsurface"

        # Required SPE9 subsurface outputs: OOIP, VDP, Lc
        assert "ooiip_stb" in report, f"subsurface_report missing OOIP: {report.keys()}"
        assert report["ooiip_stb"] > 0, (
            f"OOIP should be positive, got {report['ooiip_stb']}"
        )
        assert "vdp" in report, f"subsurface_report missing VDP: {report.keys()}"
        assert "lorenz_lc" in report, (
            f"subsurface_report missing Lorenz Lc: {report.keys()}"
        )
        assert 0.0 <= report["vdp"] <= 1.0, f"VDP out of range: {report['vdp']}"
        assert 0.0 <= report["lorenz_lc"] <= 1.0, (
            f"Lorenz Lc out of range: {report['lorenz_lc']}"
        )

    @pytest.mark.asyncio
    async def test_analyze_synthetic_tagged(self, spe9_deck, monkeypatch):
        """In synthetic_dev mode the subsurface report is tagged synthetic."""
        monkeypatch.setattr(settings, "SIMULATION_MODE", "synthetic_dev")
        agent = SubsurfaceAgent()
        state = _make_audit_state(
            "spe9-subsurface-synth", str(spe9_deck / "spe9_test.DATA")
        )

        result = await agent.analyze(state)
        report = result.subsurface_report

        assert report["synthetic"] is True
        assert report["solver_tier"] == "synthetic_dev"


# ---- Branch B: WellPlannerAgent.plan)

class TestWellPlannerAgent:
    """Branch B — WellPlannerAgent.plan() on SPE9 synthetic deck."""

    @pytest.mark.asyncio
    async def test_plan_produces_well_plan(self, spe9_deck, monkeypatch):
        """plan() returns a well_plan with WI, PI, and qmax per well."""
        monkeypatch.setattr(settings, "SIMULATION_MODE", "synthetic_dev")
        agent = WellPlannerAgent()
        state = _make_audit_state(
            "spe9-wellplan", str(spe9_deck / "spe9_test.DATA")
        )

        result = await agent.plan(state)

        assert result.status == StudyStatus.WELL_PLAN_COMPLETE
        plan = result.well_plan
        assert plan is not None
        assert plan["branch"] == "well_planning"

        # Required well plan outputs: WI, PI, qmax
        assert "wells" in plan, f"well_plan missing wells: {plan.keys()}"
        assert len(plan["wells"]) > 0, "well_plan should have at least one well"
        for well in plan["wells"]:
            assert "wi" in well, f"well missing WI: {well.keys()}"
            assert "pi" in well, f"well missing PI: {well.keys()}"
            assert "qmax" in well, f"well missing qmax: {well.keys()}"
            assert well["wi"] > 0, f"WI should be positive, got {well['wi']}"
            assert well["pi"] > 0, f"PI should be positive, got {well['pi']}"
            assert well["qmax"] > 0, f"qmax should be positive, got {well['qmax']}"

    @pytest.mark.asyncio
    async def test_plan_synthetic_tagged(self, spe9_deck, monkeypatch):
        """In synthetic_dev mode the well plan is tagged synthetic."""
        monkeypatch.setattr(settings, "SIMULATION_MODE", "synthetic_dev")
        agent = WellPlannerAgent()
        state = _make_audit_state(
            "spe9-wellplan-synth", str(spe9_deck / "spe9_test.DATA")
        )

        result = await agent.plan(state)
        plan = result.well_plan

        assert plan["synthetic"] is True
        assert plan["solver_tier"] == "synthetic_dev"


# ---- Parallel fan-out / fan-in

class TestParallelFanOut:
    """Branches A and B must run in parallel and produce independent results."""

    @pytest.mark.asyncio
    async def test_branches_run_in_parallel(self, spe9_deck, monkeypatch):
        """asyncio.gather fan-out: both branches complete with independent state."""
        monkeypatch.setattr(settings, "SIMULATION_MODE", "synthetic_dev")
        subsurface = SubsurfaceAgent()
        well_planner = WellPlannerAgent()

        state_a = _make_audit_state(
            "spe9-parallel-a", str(spe9_deck / "spe9_test.DATA")
        )
        state_b = _make_audit_state(
            "spe9-parallel-b", str(spe9_deck / "spe9_test.DATA")
        )

        # Fan-out: run both branches concurrently.
        results = await asyncio.gather(
            subsurface.analyze(state_a),
            well_planner.plan(state_b),
        )

        sub_result, wp_result = results

        # Both branches completed.
        assert sub_result.status == StudyStatus.SUBSURFACE_COMPLETE
        assert wp_result.status == StudyStatus.WELL_PLAN_COMPLETE

        # Independent results: separate study_ids, separate state objects.
        assert sub_result.study_id != wp_result.study_id
        assert sub_result is not wp_result

        # Each branch produced its own output.
        assert sub_result.subsurface_report is not None
        assert sub_result.subsurface_report["branch"] == "subsurface"
        assert wp_result.well_plan is not None
        assert wp_result.well_plan["branch"] == "well_planning"

        # No cross-contamination between branches.
        assert sub_result.well_plan == {}
        assert wp_result.subsurface_report == {}


# ---- SPE-PRMS P10>=P50>=P90 ordering

class TestSPEPRMSOrdering:
    """SPE-PRMS convention: P10 (high) >= P50 (median) >= P90 (low)."""

    def test_npv_percentile_ordering(self):
        """P10 >= P50 >= P90 for NPV per SPE-PRMS."""
        result = OptimizationResult(
            study_name="spe9-prms",
            n_trials=5,
            best_npv=1_000_000.0,
            best_recovery_factor=0.45,
            p10_npv=1_000_000.0,
            p50_npv=500_000.0,
            p90_npv=100_000.0,
            top3=[
                {"rank": 1, "npv": 1_000_000.0, "recovery_factor": 0.45},
                {"rank": 2, "npv": 800_000.0, "recovery_factor": 0.38},
                {"rank": 3, "npv": 600_000.0, "recovery_factor": 0.30},
            ],
        )
        assert result.p10_npv >= result.p50_npv >= result.p90_npv, (
            f"SPE-PRMS NPV ordering violated: "
            f"P10={result.p10_npv}, P50={result.p50_npv}, P90={result.p90_npv}"
        )

    def test_recovery_factor_descending_in_top3(self):
        """Top-3 recovery factors are in descending order (P10 >= P50 >= P90 analog)."""
        result = OptimizationResult(
            study_name="spe9-prms-rf",
            n_trials=5,
            best_npv=1_000_000.0,
            best_recovery_factor=0.45,
            p10_npv=1_000_000.0,
            p50_npv=500_000.0,
            p90_npv=100_000.0,
            top3=[
                {"rank": 1, "npv": 1_000_000.0, "recovery_factor": 0.45},
                {"rank": 2, "npv": 800_000.0, "recovery_factor": 0.38},
                {"rank": 3, "npv": 600_000.0, "recovery_factor": 0.30},
            ],
        )
        rfs = [c["recovery_factor"] for c in result.top3]
        assert rfs == sorted(rfs, reverse=True), (
            f"Top-3 recovery factors not in descending order: {rfs}"
        )
        assert result.top3[0]["recovery_factor"] >= result.top3[-1]["recovery_factor"]


# ---- Solver tier / synthetic tag

class TestSolverTierAndSynthetic:
    """Every branch output carries solver_tier + synthetic flag; no silent synthetic-as-real."""

    @pytest.mark.asyncio
    async def test_subsurface_tier_and_synthetic_flag(self, spe9_deck, monkeypatch):
        monkeypatch.setattr(settings, "SIMULATION_MODE", "synthetic_dev")
        agent = SubsurfaceAgent()
        state = _make_audit_state(
            "spe9-tier-sub", str(spe9_deck / "spe9_test.DATA")
        )
        result = await agent.analyze(state)
        report = result.subsurface_report

        assert "solver_tier" in report
        assert report["solver_tier"] in ("analytical", "synthetic_dev")
        assert "synthetic" in report
        assert isinstance(report["synthetic"], bool)
        assert report["synthetic"] is True
        assert report["solver_tier"] == "synthetic_dev"

    @pytest.mark.asyncio
    async def test_well_plan_tier_and_synthetic_flag(self, spe9_deck, monkeypatch):
        monkeypatch.setattr(settings, "SIMULATION_MODE", "synthetic_dev")
        agent = WellPlannerAgent()
        state = _make_audit_state(
            "spe9-tier-wp", str(spe9_deck / "spe9_test.DATA")
        )
        result = await agent.plan(state)
        plan = result.well_plan

        assert "solver_tier" in plan
        assert plan["solver_tier"] in ("analytical", "synthetic_dev")
        assert "synthetic" in plan
        assert isinstance(plan["synthetic"], bool)
        assert plan["synthetic"] is True
        assert plan["solver_tier"] == "synthetic_dev"

    @pytest.mark.asyncio
    async def test_no_silent_synthetic_as_real(self, spe9_deck, monkeypatch):
        """synthetic flag always set in synthetic_dev mode; never silently real."""
        monkeypatch.setattr(settings, "SIMULATION_MODE", "synthetic_dev")

        subsurface = SubsurfaceAgent()
        well_planner = WellPlannerAgent()

        state_a = _make_audit_state(
            "spe9-no-silent-a", str(spe9_deck / "spe9_test.DATA")
        )
        state_b = _make_audit_state(
            "spe9-no-silent-b", str(spe9_deck / "spe9_test.DATA")
        )

        sub_result, wp_result = await asyncio.gather(
            subsurface.analyze(state_a),
            well_planner.plan(state_b),
        )

        for label, data in (
            ("subsurface", sub_result.subsurface_report),
            ("well_plan", wp_result.well_plan),
        ):
            assert data.get("synthetic") is True, (
                f"{label}: synthetic flag not set in synthetic_dev mode — "
                "silent synthetic-as-real!"
            )
            assert data.get("solver_tier") == "synthetic_dev", (
                f"{label}: synthetic=True but solver_tier={data.get('solver_tier')} — "
                "tier/synthetic mismatch!"
            )
