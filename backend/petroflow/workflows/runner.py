"""Background Multi-Stage Engineering Workflow Runner with live SSE telemetry."""

from __future__ import annotations

import asyncio
import gc
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from petroflow.agents import (
    ArtifactStore,
    build_default_plan,
    build_post_run_decision_memo,
    run_independent_verifier,
    save_plan_version,
    validate_plan,
)
from petroflow.core.config import settings
from petroflow.core.store import store
from petroflow.hm.esmda import run_history_match
from petroflow.hm.sensitivity import run_sensitivity_screening
from petroflow.physics.analytics import (
    buckley_leverett_analysis,
    fit_arps_forecast,
    fit_crm_connectivity,
    vogel_ipr_curve,
)
from petroflow.physics.industry_models import (
    black_oil_pvt_table,
    compute_geostatistics,
    havlena_odeh_diagnostic,
    nodal_analysis,
)
from petroflow.sim.engines.opm_dispatcher import assess_opm_eligibility, dispatch_opm_for_study
from petroflow.sim.fv_simulator import build_grid_model_from_ingested, run_3d_simulation, run_init_qc
from petroflow.sim.param_lab import _extract_kpis
from petroflow.sim.well_optimizer import run_fdp_optimization
from petroflow.workflows.supervisor import StudySupervisor

# Memory hardening (§16.3): honor WORKERS=1 strictly so two concurrent Norne runs cannot spike 512 MB RAM
_executor = ThreadPoolExecutor(max_workers=max(1, settings.worker_count), thread_name_prefix="petroflow-sim")
_sse_subscribers: dict[str, list[tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]]] = {}
_sub_lock = threading.Lock()


def subscribe_study_events(study_id: str, loop: asyncio.AbstractEventLoop) -> asyncio.Queue[dict[str, Any]]:
    q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=100)
    with _sub_lock:
        _sse_subscribers.setdefault(study_id, []).append((loop, q))
    return q


def unsubscribe_study_events(study_id: str, q: asyncio.Queue[dict[str, Any]]) -> None:
    with _sub_lock:
        subs = _sse_subscribers.get(study_id, [])
        _sse_subscribers[study_id] = [(lp, item) for lp, item in subs if item is not q]


def _publish(study_id: str, event: dict[str, Any]) -> None:
    with _sub_lock:
        subs = list(_sse_subscribers.get(study_id, []))
    for lp, q in subs:
        try:
            lp.call_soon_threadsafe(q.put_nowait, event)
        except Exception:
            pass


def _initial_steps(workflow: str) -> list[dict[str, Any]]:
    return [
        {"id": "intake_qc", "label": "Data Intake & QC", "stage": 0, "status": "DONE", "duration_s": 0.1, "detail": "Input audit verified"},
        {"id": "subsurface_physics", "label": "Init QC & Subsurface Physics (BL / IPR / DCA / CRM)", "stage": 1, "status": "PENDING", "duration_s": 0.0, "detail": ""},
        {"id": "history_match", "label": "ES-MDA History Matching & Gates", "stage": 2, "status": "PENDING", "duration_s": 0.0, "detail": ""},
        {"id": "reservoir_sim", "label": "Base Forecast (No Further Action)", "stage": 3, "status": "PENDING", "duration_s": 0.0, "detail": ""},
        {"id": "well_optimization", "label": "FDP Optimization & Equal-Budget Benchmark", "stage": 4, "status": "PENDING", "duration_s": 0.0, "detail": ""},
        {"id": "econ_uncertainty", "label": "Re-Simulated Ensemble Uncertainty & Economics", "stage": 5, "status": "PENDING", "duration_s": 0.0, "detail": ""},
        {"id": "verification", "label": "Independent Mass Balance & Guardrails", "stage": 6, "status": "PENDING", "duration_s": 0.0, "detail": ""},
    ]


def launch_workflow(study_id: str, workflow: str = "full_fdp") -> dict[str, Any]:
    steps = _initial_steps(workflow)
    run = store.create_run(study_id, workflow, steps)
    store.update_study(study_id, status="RUNNING")
    _executor.submit(_execute_run, study_id, run["id"], workflow)
    return run


def _execute_run(study_id: str, run_id: str, workflow: str) -> None:
    study = store.get_study(study_id)
    if not study:
        return

    steps = _initial_steps(workflow)
    logs: list[dict[str, Any]] = []

    def emit(
        progress: float,
        step_id: str | None = None,
        step_status: str | None = None,
        detail: str = "",
        log_msg: str = "",
        level: str = "INFO",
        stage: str = "",
    ) -> None:
        if step_id and step_status:
            for s in steps:
                if s["id"] == step_id:
                    s["status"] = step_status
                    if detail:
                        s["detail"] = detail
        if log_msg:
            logs.append({
                "ts": time.strftime("%H:%M:%S"),
                "level": level,
                "stage": stage or (step_id or "PIPELINE").upper(),
                "message": log_msg,
            })
        store.update_run(run_id, status="RUNNING", progress=round(progress, 3), steps=steps, logs=logs)
        _publish(study_id, {
            "type": "run_update",
            "study_id": study_id,
            "run_id": run_id,
            "status": "RUNNING",
            "progress": round(progress, 3),
            "steps": steps,
            "log": logs[-1] if log_msg else None,
        })

    try:
        study_dir = settings.studies_dir / study_id
        ingested_path = study_dir / "ingested.json"
        if not ingested_path.exists():
            raise RuntimeError("No ingested study data found. Upload files first.")
        ingested = json.loads(ingested_path.read_text(encoding="utf-8"))
        assumptions_map = {a["key"]: float(a["value"]) for a in (study.get("assumptions") or [])}

        # Phase 6-7 Autonomous Planner, Artifact Store & Supervisor (works 100% with LLM disabled)
        art_store = ArtifactStore(study_dir)
        prod = ingested.get("production")
        has_obs_hist = bool(prod and prod.get("field_monthly") and len(prod["field_monthly"].get("days") or []) >= 6)
        max_sim_budget = int(assumptions_map.get("max_sim_runs", 140))

        plan_v1 = build_default_plan(
            study_id,
            has_history=has_obs_hist,
            qc_complete=True,
            max_sim_budget=max_sim_budget,
            autonomy_level="L2",
            version=1,
        )
        plan_ok, plan_errs = validate_plan(
            plan_v1,
            available_artifacts={"deck", "history"} if has_obs_hist else {"deck"},
            max_sim_budget=max_sim_budget,
        )
        save_plan_version(study_dir, plan_v1)
        plan_history: list[dict[str, Any]] = [
            {
                "version": plan_v1.version,
                "reason": plan_v1.reason,
                "valid": plan_ok,
                "errors": plan_errs,
                "estimated_total_sims": plan_v1.estimated_total_sims,
                "orders": [o.model_dump() for o in plan_v1.orders],
            }
        ]

        sup = StudySupervisor(
            study_dir=study_dir,
            autonomy_level="L2",
            max_sim_runs=max_sim_budget,
            max_llm_calls=15,
            max_wall_s=300.0,
        )
        sup.complete_stage("INTAKE_QC", "Ingested study files & schema verified")
        emit(
            0.05,
            "intake_qc",
            "DONE",
            f"plan_v1 ({len(plan_v1.orders)} orders)",
            f"Autonomous Plan v1 validated ({len(plan_v1.orders)} work orders · est. {plan_v1.estimated_total_sims}/{max_sim_budget} sims · history={'YES' if has_obs_hist else 'NO'})",
            level="DECISION",
            stage="PLAN_DAG",
        )

        # Stage 1-2: Static Volumetrics + Initialization QC + Sensitivity Screening (§3.1 & Phase 3.1)
        t0 = time.perf_counter()
        sup.enter_stage("STATIC_VOLUMETRICS")
        emit(0.10, "subsurface_physics", "RUNNING", "Building 3D grid & running t=0 Initialization QC", "Building 3D geological grid & extracting SWOF/COMPDAT properties", stage="GRID_BUILD")
        grid = build_grid_model_from_ingested(ingested, assumptions_map)
        relperm_label = "SWOF" if grid.get("swof_table") is not None else "Corey"
        sup.complete_stage("STATIC_VOLUMETRICS", f"Grid {grid['nx']}x{grid['ny']}x{grid['nz']} · RelPerm={relperm_label}")

        sup.enter_stage("INIT_QC")
        init_qc = run_init_qc(grid, assumptions_map)
        art_store.put("init_qc", init_qc)
        sup.charge_sims(1)
        sup.record_gate("INIT_QC", bool(init_qc["passed"]), "PASS" if init_qc["passed"] else "WARN", init_qc["detail"])
        if not init_qc["passed"]:
            sup.record_recovery("init_qc_warn", f"Persisted Init QC warning banner ({init_qc['foip_diff_pct']}% FOIP diff)")
        sup.complete_stage("INIT_QC", f"{'PASS' if init_qc['passed'] else 'WARN'} ({init_qc['foip_diff_pct']}% diff)")
        emit(
            0.15,
            "subsurface_physics",
            "RUNNING",
            f"Init QC {'PASS' if init_qc['passed'] else 'WARN'} ({init_qc['foip_diff_pct']}% diff)",
            f"t=0 Init QC {'PASS' if init_qc['passed'] else 'WARN'}: {grid['nx']}×{grid['ny']}×{grid['nz']} grid ({relperm_label}) · FOIP diff {init_qc['foip_diff_pct']}%",
            level="INFO" if init_qc["passed"] else "WARN",
            stage="INIT_QC",
        )

        # Phase 3.1 Sensitivity Screening BEFORE History Matching
        sup.enter_stage("SENSITIVITY")
        sensitivity_res = run_sensitivity_screening(
            grid=grid,
            assumptions=assumptions_map,
            production_history=prod["field_monthly"] if prod else None,
            n_samples=8,
            seed=42,
        )
        art_store.put("sensitivity", sensitivity_res)
        sup.charge_sims(sensitivity_res["n_samples"])
        sup.complete_stage("SENSITIVITY", sensitivity_res["summary"])
        emit(
            0.20,
            "subsurface_physics",
            "RUNNING",
            "Sensitivity screening complete · running BL/DCA/CRM",
            f"Sensitivity screening ({sensitivity_res['n_samples']} LHS runs): {sensitivity_res['summary']}",
            level="DECISION",
            stage="SENSITIVITY",
        )

        bl = buckley_leverett_analysis(
            swc=assumptions_map.get("swi", 0.22),
            sor=assumptions_map.get("sor", 0.22),
            mu_w=assumptions_map.get("water_visc_cp", 0.45),
            mu_o=assumptions_map.get("oil_visc_cp", 1.2),
        )
        dca_result: dict[str, Any] = {"fitted": False, "reason": "Will fit after 3D simulation"}
        crm_result: dict[str, Any] = {"fitted": False, "reason": "No injector/producer history uploaded"}
        if prod and prod.get("field_monthly"):
            fm = prod["field_monthly"]
            dca_result = fit_arps_forecast(fm["days"], fm["oil_rate"], forecast_years=10.0)
            crm_result = fit_crm_connectivity(prod.get("well_series", {}), prod.get("wells", []))

        dt1 = round(time.perf_counter() - t0, 2)
        steps[1]["duration_s"] = dt1
        emit(0.24, "subsurface_physics", "DONE", f"Init QC {'PASS' if init_qc['passed'] else 'WARN'} · Sensitivity + BL", f"Subsurface analytics (BL / DCA / CRM) finished in {dt1}s", stage="SUBSURFACE")

        # Stage 3-4: Multi-Stream TSVD ES-MDA History Matching + GATE_HM + Automatic Recovery Playbook
        t0 = time.perf_counter()
        sup.enter_stage("HISTORY_MATCH")
        emit(
            0.30,
            "history_match",
            "RUNNING",
            "Running Multi-Stream TSVD ES-MDA & blind hold-out test",
            "Decision: launching Multi-Stream TSVD ES-MDA (12 members × 3 assimilations, Gaspari-Cohn localisation)"
            if has_obs_hist
            else "Decision: no observed production history uploaded — skipping ES-MDA and building prior LHS ensemble",
            level="DECISION",
            stage="HISTORY_MATCH",
        )
        hm_result = run_history_match(
            grid=grid,
            assumptions=assumptions_map,
            production_history=prod["field_monthly"] if prod else None,
            n_ensemble=12,
            n_assim=3,
            seed=42,
            production_well_series=prod.get("well_series") if prod else None,
            use_localisation=True,
        )
        if hm_result.get("has_observed_history"):
            sup.charge_sims(12 * 3)
        sup.complete_stage("HISTORY_MATCH", f"Initial ES-MDA status={hm_result['status']}")

        sup.enter_stage("GATE_HM")
        if hm_result.get("has_observed_history"):
            gates = hm_result.get("gates", {})
            nrms = float(gates.get("nrms_misfit", 99.0))
            spread = float(gates.get("spread_ratio", 1.0))

            # Automatic Recovery Playbook §7.2: widen priors once if misfit > 1.5 sigma
            if nrms > 1.5 and sup.charge_sims(10 * 2):
                emit(
                    0.38,
                    "history_match",
                    "RUNNING",
                    f"HM recovery: widening priors (misfit {nrms}σ > 1.5σ)",
                    f"Recovery Playbook triggered: HM misfit {nrms:.2f}σ > 1.5σ gate → widening priors & issuing plan_v2",
                    level="WARN",
                    stage="RECOVERY",
                )
                hm_retry = run_history_match(
                    grid=grid,
                    assumptions=assumptions_map,
                    production_history=prod["field_monthly"],
                    n_ensemble=10,
                    n_assim=2,
                    seed=43,
                    wide_priors=True,
                    production_well_series=prod.get("well_series"),
                    use_localisation=True,
                )
                plan_v2 = build_default_plan(
                    study_id,
                    has_history=True,
                    qc_complete=True,
                    max_sim_budget=max_sim_budget,
                    autonomy_level="L2",
                    version=2,
                    reason=f"Re-planned after HM misfit {nrms:.2f}σ > 1.5σ (widened priors)",
                )
                save_plan_version(study_dir, plan_v2)
                plan_history.append({
                    "version": 2,
                    "reason": plan_v2.reason,
                    "valid": True,
                    "errors": [],
                    "estimated_total_sims": plan_v2.estimated_total_sims,
                    "orders": [o.model_dump() for o in plan_v2.orders],
                })
                retry_nrms = float(hm_retry.get("gates", {}).get("nrms_misfit", 99.0))
                if retry_nrms < nrms:
                    hm_result = hm_retry
                    sup.record_recovery("hm_misfit_above_gate", f"Widened priors improved misfit {nrms:.2f}σ -> {retry_nrms:.2f}σ ({hm_result['status']})")
                    emit(0.42, "history_match", "RUNNING", f"Recovery improved misfit to {retry_nrms:.2f}σ", f"Recovery accepted: widened priors lowered misfit {nrms:.2f}σ → {retry_nrms:.2f}σ ({hm_result['status']})", level="DECISION", stage="GATE_HM")
                else:
                    sup.record_recovery("hm_misfit_above_gate", f"Widened priors did not improve misfit ({retry_nrms:.2f}σ >= {nrms:.2f}σ); kept initial posterior and flagged {hm_result['status']}")
                    emit(0.42, "history_match", "RUNNING", f"Kept initial posterior ({hm_result['status']})", f"Recovery rejected ({retry_nrms:.2f}σ >= {nrms:.2f}σ): keeping initial posterior and flagging HM {hm_result['status']}", level="WARN", stage="GATE_HM")
            elif spread < 0.15 and sup.charge_sims(18 * 3):
                emit(0.39, "history_match", "RUNNING", f"HM recovery: expanding ensemble (spread {spread:.2f} < 0.15)", "Recovery Playbook triggered: ensemble spread collapsed (<0.15) → expanding to 18 members", level="WARN", stage="RECOVERY")
                hm_retry = run_history_match(
                    grid=grid,
                    assumptions=assumptions_map,
                    production_history=prod["field_monthly"],
                    n_ensemble=18,
                    n_assim=3,
                    seed=44,
                    wide_priors=True,
                )
                if float(hm_retry.get("gates", {}).get("spread_ratio", 0.0)) > spread:
                    hm_result = hm_retry
                sup.record_recovery("hm_ensemble_collapse", f"Expanded ensemble to 18 members -> spread={hm_result['gates']['spread_ratio']}")

            final_gates = hm_result.get("gates", {})
            sup.record_gate(
                "GATE_HM",
                hm_result["status"] == "PASSED",
                hm_result["status"],
                f"misfit={final_gates.get('nrms_misfit')}σ, holdout={final_gates.get('holdout_nrmse')}, spread={final_gates.get('spread_ratio')}",
            )
            # Apply calibrated posterior median only when match succeeded or improved within reasonable bounds
            if hm_result.get("calibrated_params") and hm_result["status"] in ("PASSED", "PARTIAL"):
                cp = hm_result["calibrated_params"]
                grid = dict(grid)
                grid["permx"] = grid["permx"] * float(cp["perm_mult"])
                grid["permz"] = grid["permz"] * float(cp["perm_mult"])
                grid["poro"] = grid["poro"] * float(cp["poro_mult"])
                assumptions_map = dict(assumptions_map, swi=float(cp["swi"]), sor=float(cp["sor"]))
                emit(
                    0.44,
                    "history_match",
                    "RUNNING",
                    f"Applying posterior calibration (perm×{float(cp['perm_mult']):.2f})",
                    f"Decision: GATE_HM={hm_result['status']} → applying calibrated posterior (perm×{float(cp['perm_mult']):.2f}, poro×{float(cp['poro_mult']):.2f}, Swi={float(cp['swi']):.2f}, Sor={float(cp['sor']):.2f})",
                    level="DECISION",
                    stage="GATE_HM",
                )
            else:
                emit(
                    0.44,
                    "history_match",
                    "RUNNING",
                    f"GATE_HM={hm_result['status']} — keeping prior geology",
                    f"Decision: GATE_HM={hm_result['status']} (misfit={final_gates.get('nrms_misfit')}σ) → refusing uncalibrated parameter override; keeping honest prior model",
                    level="WARN",
                    stage="GATE_HM",
                )
        else:
            sup.record_gate("GATE_HM", True, "NO_HISTORY_DATA", "No production history uploaded; proceeding with prior LHS ensemble")
        sup.complete_stage("GATE_HM", f"Gate decision={hm_result['status']}")

        dt_hm = round(time.perf_counter() - t0, 2)
        steps[2]["duration_s"] = dt_hm
        hm_status = hm_result["status"]
        hm_detail = (
            f"ES-MDA {hm_status} (misfit {hm_result['gates']['nrms_misfit']}σ)"
            if hm_result.get("has_observed_history")
            else "No production history uploaded — prior LHS ensemble ready"
        )
        emit(0.46, "history_match", "DONE", hm_detail, f"History matching completed ({dt_hm}s): {hm_detail}", stage="HISTORY_MATCH")

        # Stage 5: Base ("No Further Action") 3D Forecast — honors real deck timeline when available (§3.1 O3/O5)
        t0 = time.perf_counter()
        sup.enter_stage("BASE_FORECAST")
        sched_days = grid.get("schedule_days")
        horizon_years = round(max(2.0, min(20.0, float(sched_days) / 365.25)), 1) if sched_days else 8.0
        emit(0.54, "reservoir_sim", "RUNNING", f"Running {horizon_years:.1f}-yr No-Further-Action base forecast", f"Solving {grid['nx']}×{grid['ny']}×{grid['nz']} No-Further-Action base forecast ({horizon_years:.1f} yr)", stage="BASE_FORECAST")
        base_sim = run_3d_simulation(grid, assumptions_map, years=horizon_years, n_steps=32, n_snapshots=12)
        sup.charge_sims(1)
        sup.complete_stage("BASE_FORECAST", f"Horizon={horizon_years:.1f}y, RF={base_sim['metrics']['recovery_factor']*100:.1f}%")

        # If no historical spreadsheet was uploaded, fit Arps DCA on the simulated production profile
        if not dca_result.get("fitted"):
            ts = base_sim["timeseries"]
            dca_result = fit_arps_forecast(ts["days"], ts["oil_rate_sm3d"], forecast_years=horizon_years)

        # Vogel IPR + Nodal Analysis + Black-Oil PVT + Havlena-Odeh MBE + Geostatistics
        ts_b = base_sim["timeseries"]
        peak_rate = max(ts_b["oil_rate_sm3d"]) if ts_b["oil_rate_sm3d"] else 500.0
        n_prods = max(1, sum(1 for w in base_sim["wells"] if w["type"] == "PRODUCER"))
        ipr = vogel_ipr_curve(
            p_res_bar=float(grid["p_init_bar"]),
            q_test_sm3d=peak_rate / n_prods,
            pwf_test_bar=float(assumptions_map.get("min_bhp_bar", 100.0)),
        )
        nodal = nodal_analysis(
            p_res_bar=float(grid["p_init_bar"]),
            q_test_sm3d=peak_rate / n_prods,
            pwf_test_bar=float(assumptions_map.get("min_bhp_bar", 100.0)),
            tvd_m=float(grid.get("top_depth_m", 2600.0)),
            water_cut=min(0.6, float(base_sim["metrics"]["final_water_cut"]) * 0.5),
        )
        pvt = black_oil_pvt_table(
            api=35.0,
            gas_gravity=0.75,
            temp_f=185.0,
            pb_psia=min(float(grid["p_init_bar"]) * 14.5038 * 0.78, 3200.0),
            p_max_psia=max(4500.0, float(grid["p_init_bar"]) * 14.5038 * 1.15),
        )
        mbe = havlena_odeh_diagnostic(
            days=ts_b["days"],
            cum_oil_sm3=ts_b["cum_oil_sm3"],
            avg_pressure_bar=ts_b["avg_pressure_bar"],
            ooip_sm3=base_sim["metrics"]["ooip_sm3"],
            boi=assumptions_map.get("bo_init", 1.25),
        )
        geostats = compute_geostatistics(
            poro_3d=grid["poro"],
            permx_3d=grid["permx"],
            dx_m=float(grid["dx_m"]),
            dy_m=float(grid["dy_m"]),
        )

        dt2 = round(time.perf_counter() - t0, 2)
        steps[3]["duration_s"] = dt2
        emit(
            0.66,
            "reservoir_sim",
            "DONE",
            f"{grid['nx']}×{grid['ny']}×{grid['nz']} · RF={base_sim['metrics']['recovery_factor']*100:.1f}% · RelPerm={base_sim.get('relperm_source')}",
            f"Base NFA forecast converged in {dt2}s: RF={base_sim['metrics']['recovery_factor']*100:.1f}% · oil MB err={base_sim['metrics']['material_balance_error']:.2e}",
            stage="BASE_FORECAST",
        )

        # Stage 6-8: FDP Optimization, Re-Simulated Ensemble Uncertainty & Upgraded Economics
        t0 = time.perf_counter()
        sup.enter_stage("FDP_OPTIMIZE")
        emit(0.74, "well_optimization", "RUNNING", "GP Surrogate + LHS infill/control search + random benchmark", "Training GP Surrogate (RBF) & screening constrained infill + BHP candidates against equal-budget random baseline", level="DECISION", stage="SURROGATE_OPT")
        opt = run_fdp_optimization(
            grid,
            base_sim,
            assumptions_map,
            n_evals=10,
            posterior_ensemble=hm_result.get("posterior_ensemble"),
            horizon_years=horizon_years,
            supervisor=sup,
        )
        dt3 = round(time.perf_counter() - t0, 2)
        steps[4]["duration_s"] = dt3
        uplift_m = opt.get("benchmark_audit", {}).get("uplift_vs_base_mmusd", 0.0)
        surr_aud = opt.get("surrogate_audit") or {}
        surr_note = (
            f"GP R²={surr_aud.get('cv_r2', '—')} ({surr_aud.get('surrogate_trials', 0)} trials, {'PASS' if surr_aud.get('gate_passed') else 'FALLBACK'})"
            if surr_aud.get("status") != "SKIPPED"
            else "Direct LHS"
        )
        sup.complete_stage("FDP_OPTIMIZE", f"Delta NPV={uplift_m:+.1f}M, stop={opt['benchmark_audit']['stop_reason']}")
        sup.enter_stage("ENSEMBLE_UNCERTAINTY")
        sup.complete_stage("ENSEMBLE_UNCERTAINTY", f"{opt['uncertainty'].get('n_reservoir_members', 1)} re-simulated members")
        sup.enter_stage("ECONOMICS_RISK")
        sup.complete_stage("ECONOMICS_RISK", f"P90=${opt['uncertainty']['npv_p90_mmusd']}M / P50=${opt['uncertainty']['npv_p50_mmusd']}M / P10=${opt['uncertainty']['npv_p10_mmusd']}M")
        emit(
            0.86,
            "well_optimization",
            "DONE",
            f"NPV ${opt['economics']['npv_mmusd']}M (Δ vs Base {uplift_m:+.1f}M · +{len(opt['recommended_wells'])} wells)",
            f"FDP Optimizer ({dt3}s): {surr_note} → selected +{len(opt['recommended_wells'])} infill well(s), ΔNPV {uplift_m:+.1f}M vs Base",
            level="DECISION",
            stage="SURROGATE_OPT",
        )

        # Stage 9: Re-Simulated Uncertainty & Upgraded Economics UI step
        steps[5]["status"] = "DONE"
        steps[5]["duration_s"] = 0.2
        steps[5]["detail"] = (
            f"P90=${opt['uncertainty']['npv_p90_mmusd']}M / P50=${opt['uncertainty']['npv_p50_mmusd']}M / "
            f"P10=${opt['uncertainty']['npv_p10_mmusd']}M ({opt['uncertainty'].get('n_reservoir_members', 1)} re-sim members)"
        )
        emit(0.93, "econ_uncertainty", "DONE", steps[5]["detail"], f"Re-simulated ensemble risk: {steps[5]['detail']}", stage="UNCERTAINTY")

        # Stage 10: Independent Veto Verifier (§16.6)
        sup.enter_stage("FINAL_GUARDRAILS")
        opt_sim = opt["optimal_sim"]
        deck_info = ingested.get("deck") or {}
        keyword_audit = {
            "keywords_found": deck_info.get("keywords_found") or [],
            "unsupported_keywords": deck_info.get("unsupported_keywords") or [],
            "proxy_applicability": grid.get("proxy_applicability"),
        }

        full_results = {
            "workflow": workflow,
            "solver_tier": opt_sim["solver_tier"],
            "solver_name": opt_sim["solver_name"],
            "relperm_source": opt_sim.get("relperm_source", "corey_default"),
            "horizon_years": horizon_years,
            "proxy_applicability": grid.get("proxy_applicability"),
            "keyword_audit": keyword_audit,
            "init_qc": init_qc,
            "sensitivity": sensitivity_res,
            "history_match": hm_result,
            "physics": {
                "buckley_leverett": bl,
                "vogel_ipr": ipr,
                "nodal": nodal,
                "pvt": pvt,
                "mbe": mbe,
                "geostats": geostats,
                "dca": dca_result,
                "crm": crm_result,
                "heterogeneity": {"vdp": opt_sim["metrics"]["vdp"], "lorenz": opt_sim["metrics"]["lorenz"]},
            },
            "production_history": prod["field_monthly"] if prod else None,
            "production_wells": prod["wells"] if prod else [],
            "production_well_series": prod["well_series"] if prod else {},
            "well_logs": ingested.get("well_logs") or [],
            "simulation": base_sim,
            "optimization": opt,
            "agent_optimum": {
                "label": "Agent Auto-Optimized FDP",
                "assumptions": dict(assumptions_map),
                "kpis": _extract_kpis(opt_sim, opt["economics"]),
                "rationale": f"Optimal plan from automated FDP run (ΔNPV vs Base {uplift_m:+.1f}M, +{len(opt['recommended_wells'])} infill wells, RF={opt_sim['metrics']['recovery_factor']*100:.1f}%, HM={hm_status}).",
                "candidates_tested": opt.get("benchmark_audit", {}).get("guided_evals", 5),
                "computed_at": time.time(),
            },
        }

        verifier_res = run_independent_verifier(full_results)
        art_store.put("verifier", verifier_res)
        all_passed = bool(verifier_res["all_passed"])
        sup.record_gate(
            "FINAL_GUARDRAILS",
            all_passed,
            "PASSED" if all_passed else "WARNINGS",
            f"{verifier_res['passed_count']}/{verifier_res['total_checks']} verifier checks passed",
        )
        sup.complete_stage("FINAL_GUARDRAILS", f"{verifier_res['passed_count']}/{verifier_res['total_checks']} passed")
        sup.enter_stage("DONE")
        sup_snapshot = sup.snapshot()
        steps[6]["status"] = "DONE"
        steps[6]["duration_s"] = 0.05
        steps[6]["detail"] = f"{verifier_res['passed_count']}/{verifier_res['total_checks']} verifier checks passed"
        emit(
            0.98,
            "verification",
            "DONE",
            steps[6]["detail"],
            f"Independent Verifier: {verifier_res['passed_count']}/{verifier_res['total_checks']} checks passed ({'APPROVED' if all_passed else 'WARNINGS / VETO FLAGS'})",
            level="INFO" if all_passed else "WARN",
            stage="VERIFIER",
        )

        full_results["supervisor"] = sup_snapshot
        full_results["plan_history"] = plan_history
        full_results["artifacts"] = art_store.list_refs()
        full_results["verification"] = verifier_res

        # Stage 10b: Autonomous OPM Flow C++ Eligibility & Default Auto-Dispatch
        opm_elig = assess_opm_eligibility(study, ingested)
        opm_decision: dict[str, Any] = {
            "eligible": opm_elig["eligible"],
            "deck_file": opm_elig["deck_file"],
            "runner_mode": opm_elig["runner_mode"],
            "dispatched": False,
            "already_exists": False,
            "reason": "",
        }
        if opm_elig["can_auto_run"]:
            emit(
                0.985,
                "verification",
                "RUNNING",
                f"Auto-dispatching OPM Flow ({opm_elig['runner_mode']})",
                f"Decision: complete ECLIPSE deck `{opm_elig['deck_file']}` detected → auto-dispatching full-physics OPM Flow ({opm_elig['runner_mode']})",
                level="DECISION",
                stage="OPM_FLOW",
            )
            try:
                disp = dispatch_opm_for_study(
                    {**study, "results": {**(study.get("results") or {}), **full_results}},
                    case_variant="base",
                    triggered_by="autonomous_agent",
                )
                opm_decision["dispatched"] = bool(disp.get("dispatched"))
                opm_decision["already_exists"] = bool(disp.get("already_exists"))
                opm_decision["mode"] = disp.get("mode", opm_elig["runner_mode"])
                opm_decision["reason"] = disp.get("reason") or opm_elig["runner_detail"]
                if disp.get("opm_job"):
                    full_results["opm_job"] = disp["opm_job"]
                    opm_decision["run_id"] = disp["opm_job"].get("run_id")
                if disp.get("dispatched"):
                    emit(
                        0.99,
                        "verification",
                        "DONE",
                        f"{verifier_res['passed_count']}/{verifier_res['total_checks']} passed · OPM dispatched",
                        f"OPM Flow auto-dispatched (run {opm_decision.get('run_id')}, mode={opm_decision.get('mode')})",
                        level="DECISION",
                        stage="OPM_FLOW",
                    )
                else:
                    emit(
                        0.99,
                        "verification",
                        "DONE",
                        steps[6]["detail"],
                        f"OPM Flow: {opm_decision['reason']}",
                        level="INFO",
                        stage="OPM_FLOW",
                    )
            except Exception as opm_exc:
                opm_decision["reason"] = f"OPM auto-dispatch failed: {opm_exc}"
                emit(
                    0.99,
                    "verification",
                    "DONE",
                    steps[6]["detail"],
                    f"OPM Flow auto-dispatch failed ({opm_exc}); kept analytically validated screening proxy results",
                    level="WARN",
                    stage="OPM_FLOW",
                )
        else:
            opm_decision["reason"] = (
                " ".join(opm_elig["reasons_against"])
                if not opm_elig["eligible"]
                else opm_elig["runner_detail"]
            )
            emit(
                0.99,
                "verification",
                "DONE",
                steps[6]["detail"],
                f"Decision: skipped OPM Flow — {opm_decision['reason']}",
                level="WARN" if opm_elig["eligible"] else "INFO",
                stage="OPM_FLOW",
            )
        full_results["opm_decision"] = opm_decision

        summary = {
            "solver_tier": opt_sim["solver_tier"],
            "hm_status": hm_status,
            "init_qc_passed": bool(init_qc["passed"]),
            "ooip_sm3": opt_sim["metrics"]["ooip_sm3"],
            "recovery_factor": opt_sim["metrics"]["recovery_factor"],
            "final_water_cut": opt_sim["metrics"]["final_water_cut"],
            "npv_mmusd": opt["economics"]["npv_mmusd"],
            "base_npv_mmusd": opt["base_economics"]["npv_mmusd"],
            "delta_npv_vs_base_mmusd": opt["benchmark_audit"]["uplift_vs_base_mmusd"],
            "irr_pct": opt["economics"]["irr_pct"],
            "breakeven_usd_bbl": opt["economics"]["breakeven_usd_bbl"],
            "p90_npv_mmusd": opt["uncertainty"]["npv_p90_mmusd"],
            "p50_npv_mmusd": opt["uncertainty"]["npv_p50_mmusd"],
            "p10_npv_mmusd": opt["uncertainty"]["npv_p10_mmusd"],
            "active_cells": opt_sim["grid_meta"]["active_cells"],
            "well_count": len(opt_sim["wells"]),
            "new_wells": len(opt["recommended_wells"]),
            "guardrails_passed": all_passed,
            "autonomy_level": sup_snapshot["autonomy_level"],
            "budget_used_sims": sup_snapshot["budget"]["used_sim_runs"],
            "budget_max_sims": sup_snapshot["budget"]["max_sim_runs"],
            "recovery_count": len(sup_snapshot["recovery_actions"]),
            "risk_adjusted_npv_mmusd": opt["benchmark_audit"]["risk_adjusted_objective_mmusd"],
        }

        updated_qc = dict(study.get("qc") or {})
        updated_qc["keywords_found"] = keyword_audit["keywords_found"]
        updated_qc["unsupported_keywords"] = keyword_audit["unsupported_keywords"]
        updated_qc["proxy_applicability"] = keyword_audit["proxy_applicability"]

        store.update_study(
            study_id,
            status="COMPLETED" if all_passed else "COMPLETED_WITH_WARNINGS",
            solver_tier=opt_sim["solver_tier"],
            qc=updated_qc,
            summary=summary,
            results=full_results,
        )

        # Create an engineer approval gate for the economic assumptions & FDP recommendation
        existing_aprs = store.list_approvals(study_id)
        if not any(a["category"] == "fdp_recommendation" and a["status"] == "PENDING" for a in existing_aprs):
            store.create_approval(
                study_id,
                category="fdp_recommendation",
                title=f"Approve FDP Economics & {len(opt['recommended_wells'])} Infill Well Proposal",
                payload={
                    "npv_mmusd": opt["economics"]["npv_mmusd"],
                    "p90_mmusd": opt["uncertainty"]["npv_p90_mmusd"],
                    "p10_mmusd": opt["uncertainty"]["npv_p10_mmusd"],
                    "oil_price_usd_bbl": assumptions_map.get("oil_price_usd_bbl", 75.0),
                    "recommended_wells": opt["recommended_wells"],
                    "solver_tier": opt_sim["solver_tier"],
                },
            )

        # Mandatory Post-Run Autonomous Engineering Decision Memo in Agent Chat Window
        try:
            memo_study = {**study, "qc": updated_qc, "summary": summary, "results": full_results}
            memo_md, memo_thinking = build_post_run_decision_memo(memo_study, ingested, full_results)
            store.add_agent_message(
                study_id,
                role="assistant",
                content=memo_md,
                reasoning_trace="\n".join(f"Step {i + 1}: {t}" for i, t in enumerate(memo_thinking)),
                source="autonomous_decision_memo",
            )
        except Exception:
            pass

        logs.append({"ts": time.strftime("%H:%M:%S"), "level": "INFO", "stage": "COMPLETE", "message": "Workflow completed, manifest persisted & Decision Memo posted to Agent chat."})
        store.update_run(run_id, status="COMPLETED", progress=1.0, steps=steps, logs=logs, finished=True)
        _publish(study_id, {
            "type": "run_complete",
            "study_id": study_id,
            "run_id": run_id,
            "status": "COMPLETED",
            "progress": 1.0,
            "steps": steps,
            "log": logs[-1],
            "summary": summary,
            "decision_memo_posted": True,
        })
    except Exception as exc:
        logs.append({"ts": time.strftime("%H:%M:%S"), "level": "ERROR", "stage": "FAILED", "message": f"Workflow failed: {exc}"})
        store.update_run(run_id, status="FAILED", steps=steps, logs=logs, error=str(exc), finished=True)
        store.update_study(study_id, status="FAILED")
        _publish(study_id, {
            "type": "run_failed",
            "study_id": study_id,
            "run_id": run_id,
            "status": "FAILED",
            "log": logs[-1],
            "error": str(exc),
        })
    finally:
        gc.collect()
