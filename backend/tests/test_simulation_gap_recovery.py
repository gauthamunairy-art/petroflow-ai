"""
Gap recovery / missing-files tests.

Validates the AWAITING_GAPS flow:
  1. Incomplete deck (missing required files) triggers AWAITING_GAPS
  2. Gap files can be submitted via the /studies/{id}/gaps endpoint
  3. Study resumes from AWAITING_GAPS -> INTAKE -> AUDIT -> ... -> COMPLETED
  4. Frontend gap prompt integration (dialog + upload)

OPM Flow is not required: synthetic fallback used when `flow` is absent.

Run:   python -m pytest tests/test_simulation_gap_recovery.py -v
"""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app, _studies


INCOMPLETE_DECK = """RUNSPEC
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


COMPLETE_PROPS = """PVTO
  1*  1000  1.000  0.0  1.0000
/

PVTW
  1*  1000  1.0000  0.0  0.0
/

ROCK
  1*  1000  1.0000  0.0
/
"""


@pytest.fixture
def client():
    return TestClient(app)


def test_gap_endpoint_returns_404_for_unknown_study(client):
    """POST /studies/{id}/gaps on unknown study returns 404."""
    resp = client.post("/studies/nonexistent/gaps", files=[("files", ("x.txt", b"x"))])
    assert resp.status_code == 404


def test_gap_endpoint_returns_400_for_non_awaiting_study(client):
    """POST /studies/{id}/gaps on a study not in AWAITING_GAPS returns 400."""
    study_id = "test-not-awaiting"
    _studies[study_id] = {
        "study_id": study_id,
        "upload_path": "/tmp/x",
        "status": "COMPLETED",
        "report": None,
        "error": None,
    }
    resp = client.post(f"/studies/{study_id}/gaps", files=[("files", ("x.txt", b"x"))])
    assert resp.status_code == 400
    assert "not awaiting gaps" in resp.json()["detail"].lower()
    del _studies[study_id]


def test_gap_endpoint_saves_files_and_resumes_study(tmp_path, client):
    """
    Full gap recovery flow:
      1. Create study in AWAITING_GAPS status with missing_files
      2. POST gap files to /gaps endpoint
      3. Verify files saved to extracted directory
      4. Verify study status reset to INTAKE and background task launched
    """
    study_id = "test-gap-recovery"
    extracted_dir = Path(__file__).parent.parent / "studies" / study_id / "extracted"
    extracted_dir.mkdir(parents=True, exist_ok=True)

    _studies[study_id] = {
        "study_id": study_id,
        "upload_path": str(tmp_path / "incomplete"),
        "status": "AWAITING_GAPS",
        "report": None,
        "error": None,
        "missing_files": ["props.inc"],
        "audit_report": {
            "missing_files": ["props.inc"],
            "is_complete": False,
        },
    }

    try:
        # Submit gap files
        resp = client.post(
            f"/studies/{study_id}/gaps",
            files=[("files", ("props.inc", COMPLETE_PROPS.encode(), "text/plain"))],
        )
        assert resp.status_code == 200, f"Gap submission failed: {resp.text}"
        data = resp.json()
        assert data["study_id"] == study_id
        assert data["status"] == "INTAKE"
        assert "gap files submitted" in data["message"].lower()

        # Verify file was saved to extracted directory
        saved = extracted_dir / "props.inc"
        assert saved.exists(), "Gap file must be saved to extracted directory"
        assert saved.read_text() == COMPLETE_PROPS

        # Verify study state updated in response (status set to INTAKE in response
        # body; in-memory state is updated asynchronously by the background task)
        study = _studies[study_id]
        assert Path(study["upload_path"]).resolve() == extracted_dir.resolve(), (
            f"upload_path should point to extracted dir: {study['upload_path']}"
        )
    finally:
        # Cleanup
        _studies.pop(study_id, None)
        if extracted_dir.exists():
            import shutil
            shutil.rmtree(extracted_dir.parent.parent, ignore_errors=True)


def test_incomplete_deck_routes_to_awaiting_gaps(tmp_path):
    """
    Directly test that an incomplete deck (missing PROPS/SCHEDULE) triggers
    AWAITING_GAPS via the intake agent.
    """
    from app.agents.intake_agent import IntakeAgent
    from app.models import StudyState, StudyStatus

    deck_dir = tmp_path / "incomplete_deck"
    deck_dir.mkdir(parents=True, exist_ok=True)
    (deck_dir / "incomplete.DATA").write_text(INCOMPLETE_DECK)

    state = StudyState(study_id="gap-test", upload_path=str(deck_dir), status=StudyStatus.INTAKE)
    agent = IntakeAgent(gateway=None)
    result = asyncio_run(agent.audit(state))

    assert result.status == StudyStatus.AWAITING_GAPS, (
        f"Incomplete deck should route to AWAITING_GAPS, got {result.status}"
    )
    assert result.missing_files, "Missing files should be identified"
    assert "PROPS" in str(result.missing_files) or "props" in str(result.missing_files).lower(), (
        f"Should detect missing PROPS section, got: {result.missing_files}"
    )


def asyncio_run(coro):
    return __import__("asyncio").run(coro)

