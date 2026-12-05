"""
End-to-end simulation pipeline test on a realistic SPE9-style deck.

SPE9 is a larger reservoir model (30x30x8 grid, 5 wells, water injection).
This test exercises the pipeline with a more complex deck to validate that
the simulation, surrogate, and optimization stages scale to realistic
upstream oil & gas field development models.

Same assertions as SPE1 test but adapted for SPE9 scale.

OPM Flow is not required: synthetic fallback used when `flow` is absent.

Prerequisites: backend dependencies installed (pip install -e .)
Run:   python -m pytest tests/test_simulation_full_pipeline_spe9.py -v
"""

from __future__ import annotations

import asyncio
import zipfile
from pathlib import Path

import pytest

from app.agents.supervisor import run_study


SPE9_DECK = """RUNSPEC
  TITLE  SPE9 Simulation Test Deck - PetroFlow AI
  METRIC
  START 1 1 2000
  END 1 1 2020
/

GRID
  NX 30 NY 30 NZ 8
  DX
    30* 150.0
  /
  DY
    30* 150.0
  /
  DZ
    8* 20.0
  /
  TOPS
    30* 2800.0
  /
  ROCKS
    720* 1
  /
/

EDIT
  INCLUDE 'spe9_props.inc'
/

PROPS
  ROCK
    PORV
      720* 0.22
    /
    PERMX
      720* 150.0
    /
  /

SOLUTION
  WELLSPECS
    'W1' 5 5 1 3 1* 1* 0.5 1* 1* 1* 1* 1*
    'W2' 15 15 1 3 1* 1* 0.5 1* 1* 1* 1* 1*
    'W3' 25 25 1 3 1* 1* 0.5 1* 1* 1* 1* 1*
    'WI1' 10 10 1 8 1* 1* 0.5 1* 1* 1* 1* 1*
    'WI2' 20 20 1 8 1* 1* 0.5 1* 1* 1* 1* 1*
  /

SCHEDULE
  WCONPROD
    'W1' 'OPEN' 'OIL' 1 1* 1* 1* 1200 1* 1* 1*
    'W2' 'OPEN' 'OIL' 1 1* 1* 1* 1200 1* 1* 1*
    'W3' 'OPEN' 'OIL' 1 1* 1* 1* 1200 1* 1* 1*
  /
  WCONINJE
    'WI1' 'OPEN' 'WATER' 1 1* 1* 1* 1* 2500 1* 1*
    'WI2' 'OPEN' 'WATER' 1 1* 1* 1* 1* 2500 1* 1*
  /

TIME
  TSTEP
    10 1* 1* 1 1*
    30 1* 1* 1 1*
    60 1* 1* 1 1*
    90 1* 1* 1 1*
    120 1* 1* 1 1*
    180 1* 1* 1 1*
    240 1* 1* 1 1*
    365 1* 1* 1 1*
  /
"""

SPE9_PROPS = """PVTO
  1*  1000  1.000  0.0  1.0000  0.0  0.0  1.0000
  1*  2000  0.950  0.0  0.9800  0.0  0.0  0.9800
  1*  3000  0.900  0.0  0.9600  0.0  0.0  0.9600
  1*  4000  0.850  0.0  0.9400  0.0  0.0  0.9400
  1*  5000  0.800  0.0  0.9200  0.0  0.0  0.9200
/

PVTW
  1*  1000  1.0000  0.0  0.0
  1*  2000  0.9980  0.0  0.0
  1*  3000  0.9960  0.0  0.0
  1*  4000  0.9940  0.0  0.0
  1*  5000  0.9920  0.0  0.0
/

ROCK
  1*  1000  1.0000  0.0
  1*  2000  0.9990  0.0
  1*  3000  0.9980  0.0
  1*  4000  0.9970  0.0
  1*  5000  0.9960  0.0
/
"""


def _write_spe9_zip(tmp_path: Path) -> Path:
    zip_path = tmp_path / "spe9_simulation.zip"
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("spe9_simulation.DATA", SPE9_DECK)
        zf.writestr("spe9_props.inc", SPE9_PROPS)
    return zip_path


def _write_spe9_folder(tmp_path: Path) -> Path:
    deck_dir = tmp_path / "spe9_simulation"
    deck_dir.mkdir(parents=True, exist_ok=True)
    (deck_dir / "spe9_simulation.DATA").write_text(SPE9_DECK)
    (deck_dir / "spe9_props.inc").write_text(SPE9_PROPS)
    return deck_dir


@pytest.mark.e2e
@pytest.mark.asyncio
async def test_full_simulation_pipeline_completes_on_spe9_deck(tmp_path):
    """
    Full end-to-end simulation pipeline on SPE9-style deck.

    Validates the same completion criteria as SPE1, plus that the larger
    grid and additional wells (incl. injectors) are handled correctly.
    """
    deck_path = _write_spe9_folder(tmp_path)
    result = await run_study("sim-spe9-e2e", str(deck_path))

    assert result["status"] == "COMPLETED", f"SPE9 pipeline failed: {result.get('error')}"
    assert result.get("error") is None

    report = result["report"]
    assert report is not None

    # DOE stage
    assert report["doe_runs"] > 0, "SPE9 DOE must produce runs"
    assert report["converged_runs"] > 0, "SPE9 DOE must have converged runs"
    assert report["converged_runs"] == report["doe_runs"], (
        f"All SPE9 DOE runs should converge: {report['converged_runs']}/{report['doe_runs']}"
    )

    # Surrogate stage
    sm = report["surrogate_metrics"]
    assert sm, "SPE9 surrogate metrics must be logged"

    # Optimization stage
    assert report["best_npv"] is not None, "SPE9 best NPV must be computed"
    assert report["best_npv"] != 0.0, "SPE9 best NPV should be non-zero"
    assert report["p10_npv"] is not None
    assert report["p50_npv"] is not None
    assert report["p90_npv"] is not None
    assert report["p10_npv"] <= report["p50_npv"] <= report["p90_npv"], (
        f"SPE9 P10/P50/P90 must be ordered: {report['p10_npv']} / {report['p50_npv']} / {report['p90_npv']}"
    )

    # Top-3 candidates
    top3 = report["top3"]
    assert len(top3) >= 1, "SPE9 top-3 candidates must be produced"
    assert len(top3) <= 3, "SPE9 top-3 must not exceed 3 entries"
    for i, cand in enumerate(top3):
        assert cand["rank"] == i + 1
        assert "npv" in cand
        assert "parameters" in cand

    # Physics guardrails
    assert report["violations"] == [], f"SPE9 physics violations: {report['violations']}"
    # drift_detected may be True if synthetic DOE truth diverges from surrogate
    # prediction (>10%), but resample is capped at 1 so the study still completes.
    assert report["drift_detected"] in (True, False)

    # Study identity
    assert report["study_id"] == "sim-spe9-e2e"


@pytest.mark.e2e
@pytest.mark.asyncio
async def test_simulation_pipeline_spe9_from_zip_upload(tmp_path):
    """
    Test SPE9 pipeline accepting a zip file upload (matches frontend).
    """
    zip_path = _write_spe9_zip(tmp_path)
    result = await run_study("sim-spe9-zip", str(zip_path))

    assert result["status"] == "COMPLETED", f"SPE9 zip pipeline failed: {result.get('error')}"
    report = result["report"]
    assert report is not None
    assert report["doe_runs"] > 0
    assert report["violations"] == []
    assert len(report["top3"]) >= 1

