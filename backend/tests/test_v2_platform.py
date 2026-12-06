"""Comprehensive test suite for PetroFlow AI v2 backend (security, physics, ingestion, 3D FV sim, API)."""

from __future__ import annotations

import io
import time
import zipfile
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient

from petroflow.api.app import app
from petroflow.core.provenance import PetroFlowError
from petroflow.core.security import (
    SlidingWindowRateLimiter,
    confine_path,
    create_session_token,
    hash_password,
    safe_extract_zip,
    verify_password,
    verify_session_token,
)
from petroflow.ingest.deck_parser import parse_deck
from petroflow.physics.analytics import (
    arps_rate,
    buckley_leverett_analysis,
    ooip_field_stb,
    vogel_ipr_curve,
)
from petroflow.physics.economics import compute_cashflow_metrics, monte_carlo_and_tornado

client = TestClient(app)


# ---------------------------------------------------------------------------
# 1. Security Tests
# ---------------------------------------------------------------------------
def test_password_and_session_tokens():
    h = hash_password("Str0ng!Reservoir#2026")
    assert verify_password("Str0ng!Reservoir#2026", h)
    assert not verify_password("wrong", h)

    tok = create_session_token("usr_1", "eng@field.com", "engineer")
    payload = verify_session_token(tok)
    assert payload is not None and payload["email"] == "eng@field.com"
    assert verify_session_token(tok + "tampered") is None


def test_path_confinement_and_zip_slip(tmp_path: Path):
    with pytest.raises(PetroFlowError):
        confine_path(tmp_path, "../../etc/passwd")
    with pytest.raises(PetroFlowError):
        confine_path(tmp_path, "/abs/path.inc")

    bad_zip = tmp_path / "evil.zip"
    with zipfile.ZipFile(bad_zip, "w") as zf:
        zf.writestr("../escape.txt", "pwned")
    with pytest.raises(PetroFlowError):
        safe_extract_zip(bad_zip, tmp_path / "out")


def test_sliding_window_rate_limiter():
    lim = SlidingWindowRateLimiter(max_requests=35, window_seconds=60.0)
    t0 = 1000.0
    for i in range(35):
        ok, rem, _ = lim.allow("nim", now=t0 + i * 0.1)
        assert ok
    ok, rem, retry = lim.allow("nim", now=t0 + 10.0)
    assert not ok and rem == 0 and retry > 45.0
    # After window expires
    ok2, _, _ = lim.allow("nim", now=t0 + 61.0)
    assert ok2


def test_deck_parser_blocks_pyaction_and_missing_include(tmp_path: Path):
    deck = tmp_path / "CASE.DATA"
    deck.write_text(
        "RUNSPEC\nDIMENS\n 5 5 2 /\nFIELD\nGRID\nINCLUDE\n 'MISSING_PERM.INC' /\n"
        "PYACTION\n 'evil' /\nPROPS\nSOLUTION\nSCHEDULE\n",
        encoding="utf-8",
    )
    res = parse_deck(deck, tmp_path)
    assert not res["is_complete"]
    assert any("MISSING_PERM.INC" in m["filename"] for m in res["missing_files"])
    assert any("PYACTION" in i["issue"] for i in res["issues"])


# ---------------------------------------------------------------------------
# 2. Physics Golden-Value Tests
# ---------------------------------------------------------------------------
def test_physics_golden_values():
    # Volumetrics: A=640, h=50, phi=0.20, Swi=0.25, Boi=1.25 -> 29,790,720 stb
    assert abs(ooip_field_stb(640, 50, 0.20, 0.25, 1.25) - 29_790_720.0) < 1.0

    # Buckley-Leverett Welge front: Swc=0.2, Sor=0.2, krw_max=0.3, kro_max=0.8, nw=no=2, muw=0.5, muo=2.0
    bl = buckley_leverett_analysis(swc=0.2, sor=0.2, krw_max=0.3, kro_max=0.8, nw=2.0, no=2.0, mu_w=0.5, mu_o=2.0, n_pts=401)
    assert abs(bl["sw_front"] - 0.5795) < 0.01
    assert abs(bl["pv_breakthrough"] - 0.4649) < 0.01

    # Vogel IPR: Pr=3000, q=500 at Pwf=2000 -> qmax=978.26
    ipr = vogel_ipr_curve(p_res_bar=3000.0, q_test_sm3d=500.0, pwf_test_bar=2000.0)
    assert abs(ipr["qmax_sm3d"] - 978.26) < 0.5

    # Arps hyperbolic: qi=1000, Di=0.5/yr, b=0.5, t=5yr -> 197.531
    q5 = float(arps_rate([5.0], 1000.0, 0.5, 0.5)[0])
    assert abs(q5 - 197.531) < 0.1

    # SPE-PRMS ordering P90 <= P50 <= P10
    days = [i * 90.0 for i in range(25)]
    qo = [800.0 * (0.94 ** i) for i in range(25)]
    qw = [100.0 * (1.05 ** i) for i in range(25)]
    qg = [x * 100.0 for x in qo]
    qwi = [900.0 for _ in range(25)]
    mc = monte_carlo_and_tornado(days, qo, qw, qg, qwi, n_new_wells=2, assumptions={"oil_price_usd_bbl": 75.0}, n_realizations=200)
    u = mc["uncertainty"]
    assert u["npv_p90_mmusd"] <= u["npv_p50_mmusd"] <= u["npv_p10_mmusd"]


# ---------------------------------------------------------------------------
# 3. End-to-End API Test: Excel Upload -> Audit -> 3D Sim -> Copilot -> Exports
# ---------------------------------------------------------------------------
def _make_sample_excel() -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Daily Production"
    ws.append(["DATEPRD", "NPD_WELL_BORE_NAME", "BORE_OIL_VOL", "BORE_WAT_VOL", "BORE_GAS_VOL", "BORE_WI_VOL", "AVG_DOWNHOLE_PRESSURE"])
    for m in range(1, 25):
        yr = 2022 + (m - 1) // 12
        mo = ((m - 1) % 12) + 1
        dt = f"{yr}-{mo:02d}-15"
        ws.append([dt, "15/9-F-12", round(18000 * (0.96 ** m), 1), round(3000 * (1.06 ** m), 1), 2200000, 0, round(240 - m * 1.5, 1)])
        ws.append([dt, "15/9-F-14", round(14000 * (0.95 ** m), 1), round(2500 * (1.07 ** m), 1), 1700000, 0, round(235 - m * 1.4, 1)])
        ws.append([dt, "15/9-F-4", 0, 0, 0, 32000, 330.0])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_e2e_excel_upload_simulation_copilot_exports():
    r = client.get("/healthz")
    assert r.status_code == 200
    assert r.headers.get("x-content-type-options") == "nosniff"

    # Create study
    r = client.post("/api/v1/studies", json={"name": "Volve Test Sector", "field_name": "Volve", "unit_system": "METRIC"})
    assert r.status_code == 200
    sid = r.json()["study"]["id"]

    # Upload Excel workbook
    xlsx = _make_sample_excel()
    r = client.post(
        f"/api/v1/studies/{sid}/files",
        files=[("files", ("volve_sample.xlsx", xlsx, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))],
    )
    assert r.status_code == 200
    qc = r.json()["qc"]
    assert qc["is_complete"] is True
    assert qc["data_kind"] == "production_spreadsheet"
    assert qc["detected"]["production_wells"] == 3

    # Start full FDP run
    r = client.post(f"/api/v1/studies/{sid}/runs", json={"workflow": "full_fdp"})
    assert r.status_code == 200

    # Wait for background completion (includes Init QC, ES-MDA + Recovery, Base Sim, Equal-Budget Opt, 8-Member Ensemble & Tornado)
    for _ in range(120):
        st = client.get(f"/api/v1/studies/{sid}").json()["study"]
        if st["status"] in ("COMPLETED", "COMPLETED_WITH_WARNINGS", "FAILED"):
            break
        time.sleep(0.25)
    assert st["status"] in ("COMPLETED", "COMPLETED_WITH_WARNINGS"), st
    assert st["summary"]["ooip_sm3"] > 0
    assert st["summary"]["guardrails_passed"] is True

    # 3D grid endpoint
    g = client.get(f"/api/v1/studies/{sid}/grid").json()
    assert g["grid_meta"]["active_cells"] > 0
    assert len(g["snapshots"]) >= 4
    assert len(g["wells"]) >= 3

    # Grounded What-If Copilot
    cop = client.post(f"/api/v1/studies/{sid}/copilot", json={"question": "What if oil drops to $55/bbl?"}).json()
    assert cop["scenario_delta"] is not None
    assert cop["scenario_delta"]["npv_delta_mmusd"] < 0
    assert cop["answer"]

    # Verified Exports
    assert client.get(f"/api/v1/studies/{sid}/exports/schedule_patch").status_code == 200
    assert client.get(f"/api/v1/studies/{sid}/exports/csv").status_code == 200
    assert client.get(f"/api/v1/studies/{sid}/exports/manifest").status_code == 200
    pdf_resp = client.get(f"/api/v1/studies/{sid}/exports/pdf_brief")
    assert pdf_resp.status_code == 200 and pdf_resp.content[:4] == b"%PDF"

    # Cleanup
    assert client.delete(f"/api/v1/studies/{sid}").status_code == 200
