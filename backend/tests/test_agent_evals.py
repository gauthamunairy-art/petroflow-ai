"""Formal Agent Evaluation & Advanced Screens API Test Suite."""

from __future__ import annotations

import asyncio
from fastapi.testclient import TestClient

from petroflow.ai.evals import run_agent_eval_suite
from petroflow.api.app import app

client = TestClient(app)


def test_agent_eval_suite_100_percent():
    """All 10 golden benchmark cases (tools, groundedness, anti-injection, popups, routing) MUST pass."""
    eval_run = asyncio.run(run_agent_eval_suite(persist=False))
    failed = [r for r in eval_run["results"] if not r["passed"]]
    assert not failed, f"Agent eval failures: {failed}"
    assert eval_run["total_cases"] >= 11
    assert eval_run["passed_cases"] == eval_run["total_cases"]
    assert eval_run["score_pct"] == 100.0
    assert eval_run["metrics"]["tool_selection_accuracy_pct"] == 100.0
    assert eval_run["metrics"]["numeric_groundedness_pct"] == 100.0
    assert eval_run["metrics"]["prompt_injection_defense_pct"] == 100.0
    assert eval_run["metrics"]["routing_accuracy_pct"] == 100.0


def test_advanced_endpoints_and_eval_api():
    """Verify /ai/evals/run and all 4 advanced screens (/correlation, /nodal, /rig-schedule, /scenarios) on a real study."""
    r_eval = client.post("/api/v1/ai/evals/run")
    assert r_eval.status_code == 200
    ev = r_eval.json()["eval_run"]
    assert ev["score_pct"] == 100.0

    # Ensure at least one completed study exists (use existing or load SPE1)
    studies = client.get("/api/v1/studies").json()["studies"]
    completed = [s for s in studies if s.get("status") == "COMPLETED"]
    if completed:
        sid = completed[0]["id"]
    else:
        cr = client.post("/api/v1/studies/from-dataset", json={"dataset_id": "opm_spe1", "auto_run": False})
        assert cr.status_code == 200
        sid = cr.json()["study"]["id"]

    r_corr = client.get(f"/api/v1/studies/{sid}/correlation?unit_system=FIELD")
    assert r_corr.status_code == 200
    assert "wells" in r_corr.json()

    r_nodal = client.get(f"/api/v1/studies/{sid}/nodal?unit_system=FIELD")
    assert r_nodal.status_code == 200
    nod = r_nodal.json()
    assert len(nod["curves"]["vlp_3_5_psia"]) > 10
    assert len(nod["curves"]["vlp_4_5_psia"]) > 10
    assert len(nod["curves"]["vlp_5_5_psia"]) > 10
    assert len(nod["esp_table"]) == 5

    r_nodal_calc = client.post(
        f"/api/v1/studies/{sid}/nodal/calc",
        json={"p_res_psia": 3850, "water_cut_pct": 38, "gor_scf_stb": 620, "skin": 2.5, "choke_64": 48, "unit_system": "FIELD"},
    )
    assert r_nodal_calc.status_code == 200
    assert r_nodal_calc.json()["kpis"]["choke_label"] == "48/64 in"

    r_rig = client.get(f"/api/v1/studies/{sid}/rig-schedule?unit_system=FIELD")
    assert r_rig.status_code == 200
    rig = r_rig.json()
    assert rig["summary"]["active_rigs"] == 2
    assert len(rig["gantt"]) >= 8
    assert len(rig["cashflow"]["months"]) >= 36

    r_scen = client.get(f"/api/v1/studies/{sid}/scenarios?unit_system=FIELD")
    assert r_scen.status_code == 200
    sc = r_scen.json()
    assert len(sc["scenarios"]) == 4
    assert len(sc["radar_axes"]) == 5
    for s in sc["scenarios"]:
        assert s["p90_npv_mmusd"] <= s["p50_npv_mmusd"] <= s["p10_npv_mmusd"]
