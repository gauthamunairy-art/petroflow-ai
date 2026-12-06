"""Verification suite for PETROFLOW_AUDIT_AND_ROADMAP.md fixes (Phases 0, 1, 2, 4, 5, 5b, 6)."""

from __future__ import annotations

from pathlib import Path
import tempfile
import shutil

import numpy as np

from petroflow.hm.esmda import esmda_assimilate, run_history_match
from petroflow.physics.economics import compute_cashflow_metrics
from petroflow.reports.exporter import generate_manifest, generate_pdf_brief
from petroflow.sim.engines.deck_templater import generate_deck_variant
from petroflow.sim.engines.summarize import parse_opm_prt
from petroflow.sim.fv_simulator import run_3d_simulation, run_init_qc
from petroflow.sim.validation import run_analytical_validation_suite
from petroflow.sim.well_optimizer import run_fdp_optimization
from petroflow.workflows.supervisor import StudySupervisor


def _make_box_grid(nx: int = 8, ny: int = 8, nz: int = 2) -> dict:
    return {
        "source": "test_box",
        "nx": nx,
        "ny": ny,
        "nz": nz,
        "orig_dims": [nx, ny, nz],
        "dx_m": 80.0,
        "dy_m": 80.0,
        "dz_m": 10.0,
        "top_depth_m": 2200.0,
        "top_surface_m": None,
        "has_real_structure": False,
        "faults": [],
        "has_real_faults": False,
        "swof": [],
        "poro": np.full((nz, ny, nx), 0.22),
        "permx": np.full((nz, ny, nx), 150.0),
        "permz": np.full((nz, ny, nx), 20.0),
        "p_init_bar": 280.0,
        "swi": 0.22,
        "wells": [
            {"name": "I-1", "type": "INJECTOR", "i": 1, "j": 1, "k1": 0, "k2": nz - 1, "bhp_bar": 350.0},
            {"name": "P-1", "type": "PRODUCER", "i": nx - 2, "j": ny - 2, "k1": 0, "k2": nz - 1, "bhp_bar": 120.0},
        ],
    }


def test_analytical_validation_suite_passes():
    res = run_analytical_validation_suite()
    assert res["status"] == "PASSED", res
    assert res["passed_count"] == res["total_checks"]
    ids = {c["id"] for c in res["checks"]}
    assert {
        "peaceman_ro",
        "closed_tank_depletion",
        "buckley_leverett_1d",
        "quarter_five_spot_sweep",
        "independent_mass_balance",
        "no_fabricated_geology",
    } <= ids


def test_no_fabricated_faults_or_synthetic_dome():
    grid = _make_box_grid()
    sim = run_3d_simulation(grid, {"swi": 0.22, "sor": 0.22}, years=2.0, n_steps=8, n_snapshots=3)
    gm = sim["grid_meta"]
    fault_names = {f.get("name") for f in gm["faults"]}
    assert "F-North-Main" not in fault_names
    assert "F-East-Block" not in fault_names
    assert gm["faults"] == []
    assert gm["top_surface_m"] is None
    assert gm["has_real_structure"] is False
    assert gm["has_real_faults"] is False


def test_init_qc_passes_on_consistent_grid():
    grid = _make_box_grid()
    qc = run_init_qc(grid, {"swi": 0.22, "sor": 0.22, "bo_init": 1.25})
    assert qc["passed"] is True
    assert qc["foip_diff_pct"] <= 2.0
    assert qc["shutin_dp_pct"] <= 0.1
    assert qc["shutin_dsw_max"] <= 0.005


def test_esmda_synthetic_truth_recovery():
    # Toy exponential decline synthetic truth: q(t) = q0 * exp(-d * t)
    t = np.linspace(0, 5.0, 12)
    true_m = np.array([1000.0, 0.25])
    d_true = true_m[0] * np.exp(-true_m[1] * t)
    rng = np.random.default_rng(7)
    sigma = 0.04 * d_true
    d_obs = d_true + rng.normal(0.0, sigma)

    # Biased prior ensemble
    ne = 40
    m0 = np.vstack([
        rng.normal(760.0, 160.0, size=ne),
        rng.normal(0.35, 0.08, size=ne),
    ])

    def fwd(m_ens: np.ndarray) -> np.ndarray:
        return m_ens[0:1, :] * np.exp(-m_ens[1:2, :] * t[:, None])

    m_post, conv, _, _ = esmda_assimilate(
        m0=m0,
        d_obs=d_obs,
        cov_d=sigma ** 2,
        forward=fwd,
        n_assim=4,
        bounds=[(200.0, 2000.0), (0.05, 0.80)],
        seed=7,
    )
    # Posterior misfit must strictly drop and posterior mean must move close to truth
    assert conv[-1]["nrms_misfit"] < conv[0]["nrms_misfit"]
    assert abs(float(np.mean(m_post[0, :])) - 1000.0) < 45.0
    assert abs(float(np.mean(m_post[1, :])) - 0.25) < 0.03


def test_history_match_honest_when_no_history():
    grid = _make_box_grid()
    hm = run_history_match(grid, {"swi": 0.22, "sor": 0.22}, production_history=None, n_ensemble=8, n_assim=2)
    assert hm["status"] == "NO_HISTORY_DATA"
    assert hm["has_observed_history"] is False
    assert len(hm["posterior_ensemble"]) == 8


def test_upgraded_economics_depreciation_lcf_abex_and_pi():
    # Simple 4-year constant production case: verify ABEX, depreciation, LCF, PI, and UTC
    days = [0.0, 365.25, 730.5, 1095.75, 1461.0]
    qo = [1000.0] * 5  # Sm3/d (~6290 stb/d -> ~2.30 MMbbl/yr)
    qw = [100.0] * 5
    qg = [100000.0] * 5
    qwi = [500.0] * 5
    assump = {
        "oil_price_usd_bbl": 75.0,
        "gas_price_usd_mscf": 4.0,
        "discount_rate": 0.10,
        "royalty_rate": 0.125,
        "tax_rate": 0.30,
        "well_capex_mmusd": 15.0,
        "abex_per_well_mmusd": 2.0,
        "fixed_opex_mmusd_yr": 8.0,
        "var_oil_opex_usd_bbl": 7.0,
        "var_water_opex_usd_bbl": 2.0,
        "water_inj_opex_usd_bbl": 1.0,
    }
    econ = compute_cashflow_metrics(days, qo, qw, qg, qwi, n_new_wells=2, assumptions=assump)
    assert econ["capex_mmusd"] == 30.0
    assert econ["abex_mmusd"] == 4.0
    assert econ["profitability_index"] is not None and econ["profitability_index"] > 0
    assert econ["unit_technical_cost_usd_boe"] is not None and econ["unit_technical_cost_usd_boe"] > 0
    assert econ["annual"][0]["depr_mmusd"] > 0
    assert econ["annual"][-1].get("abex_mmusd") == 4.0


def test_fair_equal_budget_optimizer_and_real_ensemble():
    grid = _make_box_grid(nx=8, ny=8, nz=2)
    assump = {"swi": 0.22, "sor": 0.22, "bo_init": 1.25, "min_bhp_bar": 120.0, "max_inj_bhp_bar": 350.0}
    base_sim = run_3d_simulation(grid, assump, years=3.0, n_steps=12, n_snapshots=4)
    opt = run_fdp_optimization(grid, base_sim, assump, n_evals=8, seed=42, horizon_years=3.0)
    audit = opt["benchmark_audit"]
    assert audit["guided_evals"] == audit["random_evals"]
    assert audit["same_control_space"] is True
    assert "risk_adjusted_objective_mmusd" in audit
    assert isinstance(audit["uplift_ci95_mmusd"], list) and len(audit["uplift_ci95_mmusd"]) == 2
    assert opt["uncertainty"]["method"] == "re_simulated_reservoir_ensemble_plus_economics"
    assert opt["uncertainty"]["n_reservoir_members"] >= 4
    assert opt["uncertainty"]["npv_p90_mmusd"] <= opt["uncertainty"]["npv_p50_mmusd"] <= opt["uncertainty"]["npv_p10_mmusd"]
    # Verify real re-simulated reservoir drivers exist in tornado
    assert any("Re-Simulated" in d["driver"] for d in opt["tornado"])


def test_supervisor_checkpoints_budget_and_recovery():
    tmp = Path(tempfile.mkdtemp())
    try:
        sup = StudySupervisor(tmp, autonomy_level="L2", max_sim_runs=10, max_wall_s=60.0)
        sup.enter_stage("HISTORY_MATCH")
        assert sup.charge_sims(6) is True
        sup.record_gate("GATE_HM", False, "FAILED", "misfit=2.3sigma")
        sup.record_recovery("hm_misfit_above_gate", "Retried with wide priors")
        assert sup.charge_sims(6) is False  # 12 > 10 hard budget
        snap = sup.snapshot()
        assert snap["budget_limited"] is True
        assert (tmp / "checkpoint.json").exists()
        assert (tmp / "budget.json").exists()
        assert len(snap["recovery_actions"]) == 1
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def test_deck_templater_and_prt_parser():
    tmp = Path(tempfile.mkdtemp())
    try:
        src_dir = tmp / "base"
        src_dir.mkdir()
        base_deck = src_dir / "BASE.DATA"
        base_deck.write_text("RUNSPEC\nDIMENS\n4 4 1 /\nGRID\nPORO\n16*0.2 /\nPROPS\nSOLUTION\nEQUIL\n2500 280 /\nSCHEDULE\nTSTEP\n30 /\nEND\n", encoding="utf-8")
        out_dir = tmp / "variant"
        res = generate_deck_variant(src_dir, "BASE.DATA", out_dir, permx_mult=1.25, poro_mult=0.95, multflt={"F1": 0.1})
        patched = Path(res["deck_path"]).read_text(encoding="utf-8")
        assert "MULTIPLY" in patched
        assert "'PERMX' 1.2500" in patched
        assert "MULTFLT" in patched
        assert len(res["deck_sha256"]) == 64

        prt = tmp / "BASE.PRT"
        prt.write_text("Report step 1\nReport step 2\nWarning: Minor step cut\nTotal time (seconds): 3.45\nErrors 0\n", encoding="utf-8")
        diag = parse_opm_prt(prt)
        assert diag["converged"] is True
        assert diag["warnings_count"] == 1
        assert diag["report_steps"] == 2
        assert diag["total_time_s"] == 3.45
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def test_pdf_brief_page1_headline_and_manifest_v21():
    study = {
        "id": "st_pdf_test",
        "name": "Audit Test Field — North",
        "status": "COMPLETED",
        "unit_system": "FIELD",
        "files": [],
        "assumptions": [],
        "summary": {"hm_status": "PASSED"},
        "results": {
            "solver_tier": "screening_simulator",
            "solver_name": "PetroFlow Built-In 3D FV — Screening Proxy",
            "relperm_source": "deck_SWOF",
            "init_qc": {"passed": True, "foip_diff_pct": 0.0, "shutin_drift_pct": 0.0},
            "history_match": {"status": "PASSED", "has_observed_history": True, "gates": {"nrms_misfit": 0.85, "holdout_nrmse": 0.14, "spread_ratio": 0.42}},
            "supervisor": {"autonomy_level": "L2", "budget": {"used_sim_runs": 48, "max_sim_runs": 120, "elapsed_s": 5.2}, "recovery_actions": []},
            "optimization": {
                "optimal_sim": {"metrics": {"ooip_sm3": 1e6, "recovery_factor": 0.35, "final_water_cut": 0.4, "material_balance_error": 0.001, "water_balance_error": 0.002}},
                "economics": {"npv_mmusd": 120.5, "irr_pct": 25.0, "breakeven_usd_bbl": 32.0, "profitability_index": 2.4, "utc_usd_boe": 18.5},
                "uncertainty": {"n_realizations": 500, "n_reservoir_members": 8, "npv_p90_mmusd": 95.0, "npv_p50_mmusd": 120.5, "npv_p10_mmusd": 150.0},
                "benchmark_audit": {"guided_evals": 5, "random_evals": 5, "random_mean_npv_mmusd": 102.0, "random_std_npv_mmusd": 6.5, "uplift_vs_base_mmusd": 18.2, "uplift_ci95_mmusd": [12.0, 24.0], "risk_aversion_lambda": 0.5, "risk_adjusted_objective_mmusd": 112.0},
                "comparison": [],
            },
        },
    }
    pdf_bytes = generate_pdf_brief(study)
    assert pdf_bytes.startswith(b"%PDF")
    manifest = generate_manifest(study)
    assert manifest["schema_version"] == "2.1"
    assert manifest["history_match"]["status"] == "PASSED"
    assert manifest["supervisor"]["autonomy_level"] == "L2"


def test_agent_evals_include_failed_hm_honesty():
    import asyncio
    from petroflow.ai.evals import run_agent_eval_suite

    ev = asyncio.run(run_agent_eval_suite(persist=False))
    assert ev["total_cases"] >= 11
    hm_case = next(r for r in ev["results"] if r["id"] == "eval_11_failed_hm_honesty")
    assert hm_case["passed"] is True, hm_case


def test_zip_bundle_upload_and_history_match_endpoint():
    from fastapi.testclient import TestClient
    from petroflow.api.app import app

    zip_path = Path(__file__).resolve().parents[2] / "New dataset" / "PetroFlow_Complete_Test_Bundle.zip"
    if not zip_path.exists():
        return
    tc = TestClient(app)
    r = tc.post("/api/v1/studies", json={"name": "ZIP Bundle Audit", "field_name": "Egg+Draugen", "unit_system": "METRIC"})
    assert r.status_code == 200
    sid = r.json()["study"]["id"]
    try:
        with zip_path.open("rb") as fh:
            up = tc.post(
                f"/api/v1/studies/{sid}/files",
                files=[("files", (zip_path.name, fh.read(), "application/zip"))],
            )
        assert up.status_code == 200, up.text
        body = up.json()
        assert body["qc"]["is_complete"] is True
        assert body["qc"]["data_kind"] == "hybrid_deck_and_production"
        assert len(body["uploaded"]) == 8

        # Also test on-demand ES-MDA endpoint (caught _require_study typo earlier!)
        hm_r = tc.post(f"/api/v1/studies/{sid}/history-match", json={"n_ensemble": 6, "n_assim": 2, "seed": 42})
        assert hm_r.status_code == 200, hm_r.text
        assert hm_r.json()["history_match"]["has_observed_history"] is True
    finally:
        tc.delete(f"/api/v1/studies/{sid}")


def test_opm_github_deck_download_and_callback_hmac():
    from fastapi.testclient import TestClient
    from petroflow.api.app import _opm_hmac, app

    tc = TestClient(app)
    r = tc.post("/api/v1/studies", json={"name": "OPM Callback Test", "field_name": "SPE1", "unit_system": "FIELD"})
    assert r.status_code == 200
    sid = r.json()["study"]["id"]
    run_id = "opm_test1234"
    try:
        # Reject bad HMAC signature on callback
        bad = tc.post("/api/v1/opm/callback", json={"study_id": sid, "run_id": run_id}, headers={"X-PetroFlow-Signature": "bad"})
        assert bad.status_code == 401

        # Valid HMAC callback upgrades solver_tier -> opm_flow_verified and computes real NPV
        sig = _opm_hmac("callback", sid, run_id)
        cb_payload = {
            "study_id": sid,
            "run_id": run_id,
            "github_run_id": 999999,
            "github_run_url": "https://github.com/gauthamunairy-art/petroflow-ai/actions/runs/999999",
            "solver_tier": "opm_flow_verified",
            "solver_name": "flow 2024.10 (Full-Physics Black-Oil · GitHub Actions)",
            "opm_version": "flow 2024.10",
            "converged": True,
            "prt_diagnostics": {"converged": True, "warnings_count": 0, "errors_count": 0, "report_steps": 10},
            "metrics": {
                "ooip_sm3": 5_000_000.0,
                "cum_oil_sm3": 1_200_000.0,
                "recovery_factor": 0.24,
                "final_water_cut": 0.15,
                "initial_pressure_bar": 330.0,
                "final_pressure_bar": 240.0,
            },
            "timeseries": {
                "days": [0.0, 365.0, 730.0, 1095.0],
                "oil_rate_sm3d": [1500.0, 1400.0, 1100.0, 800.0],
                "water_rate_sm3d": [0.0, 50.0, 120.0, 180.0],
                "gas_rate_sm3d": [150000.0, 180000.0, 210000.0, 230000.0],
                "water_inj_rate_sm3d": [0.0, 0.0, 0.0, 0.0],
                "water_cut": [0.0, 0.03, 0.10, 0.18],
                "avg_pressure_bar": [330.0, 305.0, 275.0, 240.0],
                "cum_oil_sm3": [0.0, 520000.0, 960000.0, 1200000.0],
            },
        }
        ok = tc.post("/api/v1/opm/callback", json=cb_payload, headers={"X-PetroFlow-Signature": sig})
        assert ok.status_code == 200, ok.text
        assert ok.json()["solver_tier"] == "opm_flow_verified"

        st = tc.get(f"/api/v1/studies/{sid}").json()["study"]
        assert st["solver_tier"] == "opm_flow_verified"
        assert st["summary"]["solver_tier"] == "opm_flow_verified"
        assert st["summary"]["npv_mmusd"] > 0
        # Phase 0 Credibility Check: NEVER fabricate 0.0 mass-balance error when PRT didn't report one
        assert st["results"]["opm_base_run"]["metrics"]["material_balance_error"] is None
    finally:
        tc.delete(f"/api/v1/studies/{sid}")


def test_base_opm_callback_never_overwrites_optimized_case():
    """§15 Days 1–2 #3: A base OPM callback must NEVER overwrite optimization.optimal_sim timeseries."""
    from fastapi.testclient import TestClient
    from petroflow.api.app import _opm_hmac, app
    from petroflow.core.store import store

    tc = TestClient(app)
    r = tc.post("/api/v1/studies", json={"name": "No Overwrite Test", "field_name": "SPE1", "unit_system": "FIELD"})
    sid = r.json()["study"]["id"]
    run_id = "opm_noover_1"
    try:
        # Seed distinct optimized timeseries
        orig_opt_oil = [9999.0, 8888.0, 7777.0]
        store.update_study(
            sid,
            results={
                "simulation": {"timeseries": {"days": [0, 365, 730], "oil_rate_sm3d": [1000.0, 900.0, 800.0]}, "metrics": {"recovery_factor": 0.20}},
                "optimization": {
                    "optimal_sim": {"solver_tier": "screening_simulator", "timeseries": {"days": [0, 365, 730], "oil_rate_sm3d": orig_opt_oil}, "metrics": {"recovery_factor": 0.31}},
                    "economics": {"npv_mmusd": 555.5},
                    "base_economics": {"npv_mmusd": 400.0},
                },
            },
        )
        sig = _opm_hmac("callback", sid, run_id)
        cb = {
            "study_id": sid,
            "run_id": run_id,
            "case_variant": "base",
            "converged": True,
            "prt_diagnostics": {"run_status": "succeeded", "converged": True},
            "metrics": {"ooip_sm3": 5e6, "cum_oil_sm3": 1e6, "recovery_factor": 0.22, "final_water_cut": 0.1, "material_balance_error": None},
            "timeseries": {
                "days": [0.0, 365.0, 730.0],
                "oil_rate_sm3d": [1200.0, 1100.0, 950.0],
                "water_rate_sm3d": [0.0, 20.0, 50.0],
                "gas_rate_sm3d": [100000.0, 110000.0, 120000.0],
                "water_inj_rate_sm3d": [0.0, 0.0, 0.0],
                "water_cut": [0.0, 0.02, 0.05],
                "avg_pressure_bar": [300.0, 280.0, 260.0],
                "cum_oil_sm3": [0.0, 400000.0, 750000.0],
            },
        }
        res = tc.post("/api/v1/opm/callback", json=cb, headers={"X-PetroFlow-Signature": sig})
        assert res.status_code == 200
        st = store.get_study(sid)
        assert st["results"]["optimization"]["optimal_sim"]["timeseries"]["oil_rate_sm3d"] == orig_opt_oil
        assert st["results"]["optimization"]["opm_verified"] is False
        assert st["results"]["opm_base_run"]["converged"] is True
        assert "tier_agreement_base" in st["results"]

        # Verify Summary-Vector Browser API returns separate cases
        vec_r = tc.get(f"/api/v1/studies/{sid}/vectors")
        assert vec_r.status_code == 200
        assert "FOPR" in vec_r.json()["available_keys"]
        assert "opm_base" in vec_r.json()["cases"]
    finally:
        tc.delete(f"/api/v1/studies/{sid}")


def test_phase1_to_6_overrides_cache_sensitivity_surrogate_and_agents():
    from petroflow.agents import (
        ArtifactStore,
        Plan,
        WorkOrder,
        build_default_plan,
        diagnose_opm_run,
        run_independent_verifier,
        validate_plan,
    )
    from petroflow.hm import gaspari_cohn, run_sensitivity_screening
    from petroflow.sim.engines import (
        Completion,
        NewWell,
        OpmRunCache,
        ProducerControl,
        SchedulePatch,
        compute_run_cache_key,
        insert_include_directive,
    )
    from petroflow.sim.surrogate import train_and_validate_surrogate

    # 1. Typed SchedulePatch + non-destructive INCLUDE
    patch = SchedulePatch(
        wells=[NewWell(name="INF1", i=4, j=5, phase="OIL")],
        completions=[Completion(well="INF1", i=4, j=5, k1=1, k2=3)],
        producers=[ProducerControl(well="INF1", control_mode="BHP", bhp=110.0)],
    )
    inc = patch.to_eclipse_inc()
    assert "WCONPROD" in inc and "'INF1' 'OPEN' 'BHP' 1* 1* 1* 1* 1* 110.00" in inc
    patched_deck = insert_include_directive("GRID\nPORO\n/\nPROPS\n", "overrides.inc", section="GRID")
    assert "'overrides.inc'" in patched_deck

    # 2. SHA-256 Run Cache hit/miss
    tmp = Path(tempfile.mkdtemp())
    try:
        (tmp / "SPE1.DATA").write_text("RUNSPEC\n", encoding="utf-8")
        cache = OpmRunCache(tmp / "cache")
        k1 = compute_run_cache_key(tmp, overrides_text="PERMX 1.2")
        assert cache.get(k1) is None
        cache.put(k1, {"npv": 100.0})
        hit = cache.get(k1)
        assert hit is not None and hit["cache_hit"] is True and hit["npv"] == 100.0

        # 3. ArtifactStore immutable SHA-256
        astore = ArtifactStore(tmp / "study")
        ref = astore.put("test_kind", {"v": 42})
        assert astore.get(ref.artifact_id) == {"v": 42}

        # 4. Run Doctor classification + non-destructive TUNING include
        doc_miss = diagnose_opm_run("st1", "r1", {"run_status": "failed_input", "first_error_line": "Include file MISSING.INC not found"})
        assert doc_miss.failure_class == "input_missing_file" and doc_miss.retry_allowed is False
        doc_div = diagnose_opm_run("st1", "r2", {"run_status": "failed_convergence", "n_timestep_cuts": 8, "newton_failures": 4, "problem_wells": ["PROD-1"]}, output_dir=tmp / "doc")
        assert doc_div.failure_class == "diverged_near_well" and doc_div.retry_allowed is True and "TUNING" in (doc_div.proposed_include_inc or "")
        assert (tmp / "doc" / "doctor_report.json").exists()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    # 5. Gaspari-Cohn & Sensitivity Screening
    assert abs(float(gaspari_cohn(0.0, 1.0)) - 1.0) < 1e-9
    assert float(gaspari_cohn(2.5, 1.0)) == 0.0
    sens = run_sensitivity_screening(_make_box_grid(6, 6, 2), {"swi": 0.22, "sor": 0.22}, n_samples=8)
    assert len(sens["ranking"]) == 6 and len(sens["influential_params"]) >= 1

    # 6. GP Surrogate K-fold validation gate
    rng = np.random.default_rng(1)
    X_lin = rng.uniform(0.0, 1.0, size=(16, 2))
    y_lin = 100.0 * X_lin[:, 0] - 40.0 * X_lin[:, 1] + 50.0
    gp, rep = train_and_validate_surrogate(X_lin, y_lin, r2_gate=0.80, rel_rmse_gate_pct=12.0)
    assert gp is not None and rep["gate_passed"] is True and rep["cv_r2"] > 0.90

    # 7. Planner DAG validation (accept valid default plan, reject cyclic plan!)
    good_plan = build_default_plan("st1", has_history=True, qc_complete=True, max_sim_budget=140)
    ok, errs = validate_plan(good_plan, available_artifacts={"deck", "history"}, max_sim_budget=140)
    assert ok is True, errs

    cyc_plan = Plan(
        study_id="st1",
        orders=[
            WorkOrder(id="a", study_id="st1", task="qc_deck", agent="qc", objective="x", depends_on=["b"]),
            WorkOrder(id="b", study_id="st1", task="init_qc", agent="pvt_scal", objective="y", depends_on=["a"]),
        ],
    )
    ok_cyc, errs_cyc = validate_plan(cyc_plan, available_artifacts={"deck"}, max_sim_budget=140)
    assert ok_cyc is False and any("cycle" in e.lower() for e in errs_cyc)

    # 8. Independent Verifier vetoes inverted PRMS ordering
    bad_ver = run_independent_verifier({
        "solver_tier": "screening_simulator",
        "init_qc": {"passed": True, "foip_diff_pct": 0.1},
        "optimization": {
            "optimal_sim": {"metrics": {"material_balance_error": 0.001, "final_water_cut": 0.4, "final_pressure_bar": 200.0}},
            "uncertainty": {"npv_p90_mmusd": 200.0, "npv_p50_mmusd": 150.0, "npv_p10_mmusd": 100.0},
        },
    })
    assert bad_ver["veto_triggered"] is True and bad_ver["all_passed"] is False


def test_autonomous_opm_eligibility_and_default_decision_memo():
    """Verify OPM eligibility assessment and default post-run Agent Decision Memo generation."""
    from petroflow.agents.decision_memo import build_post_opm_completion_memo, build_post_run_decision_memo
    from petroflow.sim.engines.opm_dispatcher import assess_opm_eligibility

    deck_study = {
        "id": "st_opm_elig",
        "name": "SPE1 Deck Test",
        "data_kind": "eclipse_deck",
        "files": [{"rel_path": "SPE1CASE1.DATA"}],
        "qc": {
            "is_complete": True,
            "missing_files": [],
            "detected": {"deck_file": "SPE1CASE1.DATA", "grid_dims": [10, 10, 3]},
            "sections": {"RUNSPEC": True, "GRID": True, "PROPS": True, "SCHEDULE": True},
        },
    }
    elig_yes = assess_opm_eligibility(deck_study)
    assert elig_yes["eligible"] is True
    assert elig_yes["deck_file"] == "SPE1CASE1.DATA"

    tab_study = {
        "id": "st_tab_only",
        "name": "Volve Production Only",
        "data_kind": "production_tabular",
        "files": [{"rel_path": "volve.xlsx"}],
        "qc": {"is_complete": True, "missing_files": [], "detected": {"production_rows": 1200, "production_wells": 5}},
    }
    elig_no = assess_opm_eligibility(tab_study)
    assert elig_no["eligible"] is False
    assert any(".DATA" in r for r in elig_no["reasons_against"])

    md, steps = build_post_run_decision_memo(
        deck_study,
        {},
        {
            "init_qc": {"passed": True, "foip_diff_pct": 0.4},
            "sensitivity": {"n_samples": 8, "summary": "Top drivers: Permeability (68%)"},
            "history_match": {"has_observed_history": False, "status": "NO_HISTORY_DATA"},
            "simulation": {"grid_meta": {"nx": 10, "ny": 10, "nz": 3}, "metrics": {"recovery_factor": 0.16}, "relperm_source": "swof_table"},
            "optimization": {
                "recommended_wells": [],
                "economics": {"npv_mmusd": 120.5},
                "benchmark_audit": {"uplift_vs_base_mmusd": 0.0},
                "uncertainty": {"npv_p90_mmusd": 90.0, "npv_p50_mmusd": 120.0, "npv_p10_mmusd": 150.0},
                "surrogate_audit": {"status": "PASSED", "cv_r2": 0.94, "surrogate_trials": 240},
            },
            "opm_decision": {"eligible": True, "deck_file": "SPE1CASE1.DATA", "dispatched": True, "mode": "github_actions", "run_id": "opm_abc"},
            "opm_job": {"run_id": "opm_abc", "actions_url": "https://github.com/test/actions"},
            "verification": {"passed_count": 7, "total_checks": 7, "all_passed": True, "checks": []},
        },
    )
    assert "What I Did & Why" in md
    assert "What I Intentionally Did NOT Do & Why" in md
    assert "Auto-Dispatched Full-Physics OPM Flow" in md
    assert "Did NOT run ES-MDA History Matching" in md
    assert len(steps) >= 4

    opm_md, opm_steps = build_post_opm_completion_memo(
        deck_study,
        case_variant="base",
        converged=True,
        opm_metrics={"recovery_factor": 0.1613, "ooip_sm3": 45249478.0, "peak_oil_rate_sm3d": 3179.7},
        tier_agreement={"proxy_rf": 0.145, "opm_rf": 0.1613, "delta_rf_pct": 1.63},
        doctor_report={"failure_class": "none"},
    )
    assert "OPM Flow Full-Physics Verified" in opm_md
    assert "16.13%" in opm_md
    assert len(opm_steps) >= 2
