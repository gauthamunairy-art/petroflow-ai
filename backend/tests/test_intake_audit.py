"""Intake & Audit Agent tests (spec Section 2)."""

from __future__ import annotations

from pathlib import Path

import pytest

from app.agents.intake_agent import IntakeAgent
from app.models import StudyState, StudyStatus, UnitSystem


SPE1_DECK = """RUNSPEC
  TITLE  SPE1 Benchmark (minimal)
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

INC_DECK = """INCLUDE 'props.inc'
/"""


def _write_deck(tmp_path: Path, name: str, text: str) -> Path:
    p = tmp_path / name
    p.write_text(text)
    return p


@pytest.mark.asyncio
async def test_complete_deck_audit_passes(tmp_path):
    main = _write_deck(tmp_path, "spe1.DATA", SPE1_DECK)
    inc = _write_deck(tmp_path, "props.inc", INC_DECK)

    state = StudyState(study_id="s1", upload_path=str(tmp_path))
    agent = IntakeAgent(gateway=None)
    result = await agent.audit(state)

    assert result.status == StudyStatus.AUDIT
    assert result.audit_report is not None
    assert result.audit_report.is_complete is True
    assert result.audit_report.unit_system == UnitSystem.METRIC
    assert result.audit_report.missing_files == []
    assert result.audit_report.deck_sha256 != ""


@pytest.mark.asyncio
async def test_missing_include_triggers_awaiting_gaps(tmp_path):
    _write_deck(tmp_path, "spe1.DATA", SPE1_DECK)
    # props.inc is referenced but NOT present.

    state = StudyState(study_id="s2", upload_path=str(tmp_path))
    agent = IntakeAgent(gateway=None)
    result = await agent.audit(state)

    assert result.status == StudyStatus.AWAITING_GAPS
    assert result.audit_report is not None
    assert result.audit_report.is_complete is False
    assert any("props.inc" in m for m in result.missing_files)


@pytest.mark.asyncio
async def test_unit_detection_field(tmp_path):
    _write_deck(tmp_path, "field.DATA", SPE1_DECK.replace("METRIC", "FIELD"))

    state = StudyState(study_id="s3", upload_path=str(tmp_path))
    agent = IntakeAgent(gateway=None)
    result = await agent.audit(state)

    assert result.audit_report.unit_system == UnitSystem.FIELD


@pytest.mark.asyncio
async def test_unit_detection_unknown(tmp_path):
    unknown = "RUNSPEC\n  TITLE x\n/\nSCHEDULE\n/\n"
    state = StudyState(study_id="s4", upload_path=str(tmp_path))
    _write_deck(tmp_path, "unk.DATA", unknown)
    agent = IntakeAgent(gateway=None)
    result = await agent.audit(state)

    assert result.audit_report.unit_system == UnitSystem.UNKNOWN


@pytest.mark.asyncio
async def test_upload_nonexistent_path_fails():
    state = StudyState(study_id="s5", upload_path="/no/such/path.zip")
    agent = IntakeAgent(gateway=None)
    result = await agent.audit(state)

    assert result.status == StudyStatus.FAILED
    assert result.error is not None
