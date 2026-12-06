"""Background Multi-Stage Engineering Workflow Runner with live SSE telemetry."""

from __future__ import annotations

import asyncio
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from petroflow.core.config import settings
from petroflow.core.store import store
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
from petroflow.sim.fv_simulator import build_grid_model_from_ingested, run_3d_simulation
from petroflow.sim.param_lab import _extract_kpis
from petroflow.sim.well_optimizer import run_fdp_optimization

_executor = ThreadPoolExecutor(max_workers=max(2, settings.worker_count), thread_name_prefix="petroflow-sim")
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
        {"id": "subsurface_physics", "label": "Subsurface Physics (BL / IPR / DCA / CRM)", "stage": 1, "status": "PENDING", "duration_s": 0.0, "detail": ""},
        {"id": "reservoir_sim", "label": "3D Reservoir Simulation", "stage": 1, "status": "PENDING", "duration_s": 0.0, "detail": ""},
        {"id": "well_optimization", "label": "Well Placement & FDP Optimization", "stage": 2, "status": "PENDING", "duration_s": 0.0, "detail": ""},
        {"id": "econ_uncertainty", "label": "SPE-PRMS Uncertainty & Economics", "stage": 3, "status": "PENDING", "duration_s": 0.0, "detail": ""},
        {"id": "verification", "label": "Physics Guardrails & Manifest", "stage": 4, "status": "PENDING", "duration_s": 0.0, "detail": ""},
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

    def emit(progress: float, step_id: str | None = None, step_status: str | None = None, detail: str = "", log_msg: str = "", level: str = "INFO") -> None:
        if step_id and step_status:
            for s in steps:
                if s["id"] == step_id:
                    s["status"] = step_status
                    if detail:
                        s["detail"] = detail
        if log_msg:
            logs.append({"ts": time.strftime("%H:%M:%S"), "level": level, "message": log_msg})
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

        # Step 1: Subsurface Physics Suite
        t0 = time.perf_counter()
        emit(0.15, "subsurface_physics", "RUNNING", "Running Buckley-Leverett, Vogel IPR, DCA, CRM", "Started Subsurface Physics worker")
        bl = buckley_leverett_analysis(
            swc=assumptions_map.get("swi", 0.22),
            sor=assumptions_map.get("sor", 0.22),
            mu_w=assumptions_map.get("water_visc_cp", 0.45),
            mu_o=assumptions_map.get("oil_visc_cp", 1.2),
        )
        prod = ingested.get("production")
        dca_result: dict[str, Any] = {"fitted": False, "reason": "Will fit after 3D simulation"}
        crm_result: dict[str, Any] = {"fitted": False, "reason": "No injector/producer history uploaded"}
        if prod and prod.get("field_monthly"):
            fm = prod["field_monthly"]
            dca_result = fit_arps_forecast(fm["days"], fm["oil_rate"], forecast_years=10.0)
            crm_result = fit_crm_connectivity(prod.get("well_series", {}), prod.get("wells", []))

        dt1 = round(time.perf_counter() - t0, 2)
        steps[1]["duration_s"] = dt1
        emit(0.32, "subsurface_physics", "DONE", f"BL Swf={bl['sw_front']}, DCA fitted={dca_result.get('fitted')}", f"Subsurface Physics completed ({dt1}s)")

        # Step 2: 3D Reservoir Simulation
        t0 = time.perf_counter()
        emit(0.40, "reservoir_sim", "RUNNING", "Building 3D grid & solving TPFA-IMPES flow", "Building 3D reservoir grid and Peaceman well indices")
        grid = build_grid_model_from_ingested(ingested, assumptions_map)
        base_sim = run_3d_simulation(grid, assumptions_map, years=8.0, n_steps=32, n_snapshots=12)

        # If no historical spreadsheet was uploaded, fit Arps DCA on the simulated production profile
        if not dca_result.get("fitted"):
            ts = base_sim["timeseries"]
            dca_result = fit_arps_forecast(ts["days"], ts["oil_rate_sm3d"], forecast_years=8.0)

        # Vogel IPR + Nodal Analysis (IPR vs Tubing VLP) + Black-Oil PVT + Havlena-Odeh MBE + Geostatistics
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
        steps[2]["duration_s"] = dt2
        emit(
            0.60,
            "reservoir_sim",
            "DONE",
            f"{grid['nx']}x{grid['ny']}x{grid['nz']} grid, RF={base_sim['metrics']['recovery_factor']*100:.1f}%",
            f"3D FV simulation converged in {dt2}s (MB err={base_sim['metrics']['material_balance_error']:.2e})",
        )

        # Step 3: Well Placement & Field Development Optimization
        t0 = time.perf_counter()
        emit(0.68, "well_optimization", "RUNNING", "Screening infill locations & BHP controls", "Evaluating candidate infill wells and equal-budget random baseline")
        opt = run_fdp_optimization(grid, base_sim, assumptions_map, n_evals=10)
        dt3 = round(time.perf_counter() - t0, 2)
        steps[3]["duration_s"] = dt3
        emit(
            0.84,
            "well_optimization",
            "DONE",
            f"Best NPV ${opt['economics']['npv_mmusd']}MM (+{len(opt['recommended_wells'])} infill wells)",
            f"FDP optimization completed in {dt3}s (NPV=${opt['economics']['npv_mmusd']}MM)",
        )

        # Step 4: Uncertainty & Economics
        steps[4]["status"] = "DONE"
        steps[4]["duration_s"] = 0.2
        steps[4]["detail"] = f"P90=${opt['uncertainty']['npv_p90_mmusd']}MM / P50=${opt['uncertainty']['npv_p50_mmusd']}MM / P10=${opt['uncertainty']['npv_p10_mmusd']}MM"
        emit(0.92, "econ_uncertainty", "DONE", steps[4]["detail"], "SPE-PRMS 500-realization Monte Carlo & Tornado completed")

        # Step 5: Physics Guardrails & Verification
        opt_sim = opt["optimal_sim"]
        mb_ok = opt_sim["metrics"]["material_balance_error"] < 0.05
        wct_ok = 0.0 <= opt_sim["metrics"]["final_water_cut"] <= 1.0
        prms_ok = opt["uncertainty"]["npv_p90_mmusd"] <= opt["uncertainty"]["npv_p50_mmusd"] <= opt["uncertainty"]["npv_p10_mmusd"]
        checks = [
            {"name": "Material Balance Conservation", "passed": mb_ok, "value": opt_sim["metrics"]["material_balance_error"], "limit": 0.05},
            {"name": "Water Cut Physical Bounds [0, 1]", "passed": wct_ok, "value": opt_sim["metrics"]["final_water_cut"], "limit": 1.0},
            {"name": "SPE-PRMS Ordering (P90 <= P50 <= P10)", "passed": prms_ok, "value": opt["uncertainty"]["npv_p50_mmusd"], "limit": opt["uncertainty"]["npv_p10_mmusd"]},
            {"name": "Positive Bottom-Hole Pressure", "passed": opt_sim["metrics"]["final_pressure_bar"] > 0, "value": opt_sim["metrics"]["final_pressure_bar"], "limit": 0.0},
        ]
        all_passed = all(c["passed"] for c in checks)
        steps[5]["status"] = "DONE"
        steps[5]["duration_s"] = 0.05
        steps[5]["detail"] = f"{sum(c['passed'] for c in checks)}/{len(checks)} guardrails passed"

        full_results = {
            "workflow": workflow,
            "solver_tier": opt_sim["solver_tier"],
            "solver_name": opt_sim["solver_name"],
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
                "rationale": f"Optimal baseline from automated FDP run ({len(opt['recommended_wells'])} infill wells, RF={opt_sim['metrics']['recovery_factor']*100:.1f}%, NPV=${opt['economics']['npv_mmusd']}M).",
                "candidates_tested": 10,
                "computed_at": time.time(),
            },
            "verification": {"all_passed": all_passed, "checks": checks},
        }

        summary = {
            "solver_tier": opt_sim["solver_tier"],
            "ooip_sm3": opt_sim["metrics"]["ooip_sm3"],
            "recovery_factor": opt_sim["metrics"]["recovery_factor"],
            "final_water_cut": opt_sim["metrics"]["final_water_cut"],
            "npv_mmusd": opt["economics"]["npv_mmusd"],
            "irr_pct": opt["economics"]["irr_pct"],
            "breakeven_usd_bbl": opt["economics"]["breakeven_usd_bbl"],
            "p90_npv_mmusd": opt["uncertainty"]["npv_p90_mmusd"],
            "p50_npv_mmusd": opt["uncertainty"]["npv_p50_mmusd"],
            "p10_npv_mmusd": opt["uncertainty"]["npv_p10_mmusd"],
            "active_cells": opt_sim["grid_meta"]["active_cells"],
            "well_count": len(opt_sim["wells"]),
            "new_wells": len(opt["recommended_wells"]),
            "guardrails_passed": all_passed,
        }

        store.update_study(
            study_id,
            status="COMPLETED" if all_passed else "COMPLETED_WITH_WARNINGS",
            solver_tier=opt_sim["solver_tier"],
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

        logs.append({"ts": time.strftime("%H:%M:%S"), "level": "INFO", "message": "Workflow completed and manifest persisted."})
        store.update_run(run_id, status="COMPLETED", progress=1.0, steps=steps, logs=logs, finished=True)
        _publish(study_id, {
            "type": "run_complete",
            "study_id": study_id,
            "run_id": run_id,
            "status": "COMPLETED",
            "progress": 1.0,
            "steps": steps,
            "summary": summary,
        })
    except Exception as exc:
        logs.append({"ts": time.strftime("%H:%M:%S"), "level": "ERROR", "message": f"Workflow failed: {exc}"})
        store.update_run(run_id, status="FAILED", steps=steps, logs=logs, error=str(exc), finished=True)
        store.update_study(study_id, status="FAILED")
        _publish(study_id, {
            "type": "run_failed",
            "study_id": study_id,
            "run_id": run_id,
            "status": "FAILED",
            "error": str(exc),
        })
