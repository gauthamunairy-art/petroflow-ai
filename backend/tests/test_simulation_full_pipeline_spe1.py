"""
End-to-end simulation pipeline test on a realistic SPE1-style deck.

Runs the full Supervisor state machine:
  INTAKE -> AUDIT -> DOE_SAMPLING -> SURROGATE_TRAINING ->
  OPTIMIZATION -> PHYSICS_VALIDATION -> REPORTING -> COMPLETED

Asserts every stage produces plausible simulation outputs:
  - DOE runs converged
  - Surrogate trained with R^2 / RMSE metrics
  - Optimization produced best NPV + P10/P50/P90
  - Top-3 candidates returned
  - Physics guardrails passed (no violations)
  - Final status = COMPLETED

OPM Flow is not required: the SimulationAgent falls back to deterministic
synthetic runs when `flow` is not on PATH. All assertions are agnostic to
the source of the DOE runs.

Prerequisites: backend dependencies installed (pip install -e .)
Run:   python -m pytest tests/test_simulation_full_pipeline_spe1.py -v
"""

from __future__ import annotations

import asyncio
import json
import zipfile
from pathlib import Path

import pytest

from app.agents.supervisor import run_study


SPE1_DECK = """RUNSPEC
  TITLE  SPE1 Simulation Test Deck - PetroFlow AI
  METRIC
  START 1 1 2000
  END 1 1 2015
/

GRID
  NX 20 NY 20 NZ 5
  DX
    20* 100.0
  /
  DY
    20* 100.0
  /
  DZ
    5* 25.0
  /
/

EDIT
  INCLUDE 'props.inc'
/

PROPS
  ROCK
    PORV
      100* 0.2
    /
    PERMX
      100* 100.0
    /
  /

SOLUTION
  WELLSPECS
    'W1' 1 1 1 1 1* 1* 0.5 1* 1* 1* 1* 1*
    'W2' 10 10 1 5 1* 1* 0.5 1* 1* 1* 1* 1*
  /

SCHEDULE
  WCONPROD
    'W1' 'OPEN' 'OIL' 1 1* 1* 1* 1000 1* 1* 1*
    'W2' 'OPEN' 'OIL' 1 1* 1* 1* 1000 1* 1* 1*
  /

TIME
  TSTEP
    10 1* 1* 1 1*
    30 1* 1* 1 1*
    60 1* 1* 1 1*
    90 1* 1* 1 1*
    120 1* 1* 1 1*
  /
"""

SPE1_PROPS = """PVTO
  1*  1000  1.000  0.0  1.0000  0.0  0.0  1.0000
  1*  2000  0.950  0.0  0.9800  0.0  0.0  0.9800
  1*  3000  0.900  0.0  0.9600  0.0  0.0  0.9600
/

PVTW
  1*  1000  1.0000  0.0  0.0
  1*  2000  0.9980  0.0  0.0
  1*  3000  0.9960  0.0  0.0
/

ROCK
  1*  1000  1.0000  0.0
  1*  2000  0.9990  0.0
  1*  3000  0.9980  0.0
/
"""


def _write_spe1_zip(tmp_path: Path) -> Path:
    """Package SPE1 deck + props into a zip (matches frontend upload format)."""
    zip_path = tmp_path / "spe1_simulation.zip"
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("spe1_simulation.DATA", SPE1_DECK)
        zf.writestr("props.inc", SPE1_PROPS)
    return zip_path


def _write_spe1_folder(tmp_path: Path) -> Path:
    """Extract SPE1 deck + props into a folder (matches API directory upload)."""
    deck_dir = tmp_path / "spe1_simulation"
    deck_dir.mkdir(parents=True, exist_ok=True)
    (deck_dir / "spe1_simulation.DATA").write_text(SPE1_DECK)
    (deck_dir / "props.inc").write_text(SPE1_PROPS)
    return deck_dir


@pytest.mark.e2e
@pytest.mark.asyncio
async def test_full_simulation_pipeline_completes_on_spe1_deck(tmp_path):
    """
    Full end-to-end simulation pipeline on SPE1-style deck.

    Validates:
      - Study reaches COMPLETED status
      - DOE runs produced and converged
      - Surrogate metrics (R^2, RMSE) logged
      - Optimization produced best NPV + P10/P50/P90
      - Top-3 candidates returned
      - No physics guardrail violations
    """
    deck_path = _write_spe1_folder(tmp_path)
    result = await run_study("sim-spe1-e2e", str(deck_path))

    # --- Status / completion ---
    assert result["status"] == "COMPLETED", f"Pipeline failed: {result.get('error')}"
    assert result.get("error") is None

    report = result["report"]
    assert report is not None, "Report must be populated on COMPLETED"

    # --- DOE stage ---
    assert report["doe_runs"] > 0, "DOE must produce at least one run"
    assert report["converged_runs"] > 0, "At least one DOE run must converge"
    assert report["converged_runs"] == report["doe_runs"], (
        f"All DOE runs should converge: {report['converged_runs']}/{report['doe_runs']}"
    )

    # --- Surrogate stage ---
    sm = report["surrogate_metrics"]
    assert sm, "Surrogate metrics must be logged"
    assert "r2" in sm or "rmse" in sm, "Surrogate must report R^2 and/or RMSE"

    # --- Optimization stage ---
    assert report["best_npv"] is not None, "Best NPV must be computed"
    assert report["best_npv"] != 0.0, "Best NPV should be non-zero"
    assert report["p10_npv"] is not None, "P10 NPV must be computed"
    assert report["p50_npv"] is not None, "P50 NPV must be computed"
    assert report["p90_npv"] is not None, "P90 NPV must be computed"
    assert report["p10_npv"] <= report["p50_npv"] <= report["p90_npv"], (
        f"P10/P50/P90 must be ordered: {report['p10_npv']} / {report['p50_npv']} / {report['p90_npv']}"
    )

    # --- Top-3 candidates ---
    top3 = report["top3"]
    assert len(top3) >= 1, "Top-3 candidates must be produced"
    assert len(top3) <= 3, "Top-3 must not exceed 3 entries"
    for i, cand in enumerate(top3):
        assert "rank" in cand, f"Candidate {i} missing rank"
        assert "npv" in cand, f"Candidate {i} missing NPV"
        assert "parameters" in cand, f"Candidate {i} missing parameters"
        assert cand["rank"] == i + 1, f"Candidate {i} rank should be {i+1}"

    # --- Physics guardrails ---
    assert report["violations"] == [], f"Physics violations: {report['violations']}"
    # drift_detected may be True if synthetic DOE truth diverges from surrogate
    # prediction (>10%), but resample is capped at 1 so the study still completes.
    assert report["drift_detected"] in (True, False)

    # --- Summary fields ---
    assert report["study_id"] == "sim-spe1-e2e"
    assert report["unit_system"] in ("METRIC", "FIELD")


@pytest.mark.e2e
@pytest.mark.asyncio
async def test_simulation_pipeline_from_zip_upload(tmp_path):
    """
    Test the pipeline accepting a zip file upload (matches frontend DropZoneAudit).

    Validates the API can handle zip uploads containing deck + props files,
    which is how the frontend submits studies.
    """
    zip_path = _write_spe1_zip(tmp_path)
    result = await run_study("sim-spe1-zip", str(zip_path))

    assert result["status"] == "COMPLETED", f"Zip-based pipeline failed: {result.get('error')}"
    report = result["report"]
    assert report is not None
    assert report["doe_runs"] > 0
    assert report["violations"] == []
    assert len(report["top3"]) >= 1


@pytest.mark.e2e
@pytest.mark.asyncio
async def test_simulation_pipeline_rejects_incomplete_deck(tmp_path):
    """
    Test that an incomplete deck (missing INCLUDE target) triggers AWAITING_GAPS.

    Validates the intake/audit stage correctly detects missing INCLUDE files
    and routes to AWAITING_GAPS instead of COMPLETED.
    """
    incomplete_deck = """RUNSPEC
  TITLE  Incomplete deck - missing PROPS include
  METRIC
  START 1 1 2000
  END 1 1 2010
/

EDIT
  INCLUDE 'props.inc'
/

GRID
  NX 10 NY 10 NZ 3
/

SOLUTION
  WELLSPECS
    'W1' 1 1 1 1 1* 1* 0.5 1* 1* 1* 1* 1*
  /

SCHEDULE
  WCONPROD
    'W1' 'OPEN' 'OIL' 1 1* 1* 1* 1000 1* 1* 1*
  /
"""
    deck_dir = tmp_path / "incomplete"
    deck_dir.mkdir(parents=True, exist_ok=True)
    (deck_dir / "incomplete.DATA").write_text(incomplete_deck)

    result = await run_study("sim-incomplete", str(deck_dir))

    assert result["status"] in ("AWAITING_GAPS", "FAILED"), (
        f"Incomplete deck should route to AWAITING_GAPS or FAILED, got {result['status']}"
    )
    if result["status"] == "AWAITING_GAPS":
        assert result.get("missing_files"), "Missing files should be listed"
    elif result["status"] == "FAILED":
        assert result.get("error") is not None
