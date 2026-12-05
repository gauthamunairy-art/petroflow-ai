"""End-to-end autonomous pipeline test on a spe1-like deck (spec Section 9).

Runs the full Supervisor state machine INTAKE -> AUDIT -> DOE -> SURROGATE ->
OPTIMIZATION -> CRITIC -> REPORTING -> COMPLETED using synthetic OPM runs
(OPM Flow is not installed on this host), asserting every stage produces
plausible outputs.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from app.agents.supervisor import run_study


SPE1_DECK = """RUNSPEC
  TITLE  SPE1 minimal
  METRIC
  START 1 1 2000
  END 1 1 2010
/

GRID
  NX 10 NY 10 NZ 3
/

EDIT
  INCLUDE 'props.inc'
/

PROPS
  ROCK
    PORV
     1* 0.2
  /

SOLUTION
  WELLSPECS
    'W1' 1 1 1 1*
  /

SCHEDULE
  WCONPROD
    'W1' 'OPEN' 'OIL' 1 1* 1* 1* 1000 1* 1* 1*
  /

TIME
  TSTEP
    10 1* 1* 1 1*
  /
"""


def _write_deck(tmp_path: Path) -> Path:
    main = tmp_path / "spe1.DATA"
    main.write_text(SPE1_DECK)
    inc = tmp_path / "props.inc"
    inc.write_text(INC_DECK)
    return main


INC_DECK = """INCLUDE 'props.inc'
/"""


@pytest.mark.e2e
@pytest.mark.asyncio
async def test_full_pipeline_completes_on_spe1_like_deck(tmp_path):
    deck = _write_deck(tmp_path)
    result = await run_study("e2e-spe1", str(deck))

    assert result["status"] == "COMPLETED", result.get("error")
    report = result["report"]
    assert report is not None
    assert report["doe_runs"] > 0
    assert report["converged_runs"] > 0
    assert report["surrogate_metrics"], "surrogate metrics must be logged"
    assert report["best_npv"] != float("-inf")
    assert report["p50_npv"] is not None
    assert len(report["top3"]) >= 1, "top-3 candidates must be produced"
    assert report["violations"] == [], f"physics violations: {report['violations']}"
    assert result["error"] is None


# ------------------------------------------------------------------ helpers

