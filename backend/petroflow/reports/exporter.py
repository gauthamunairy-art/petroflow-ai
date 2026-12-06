"""Verified Engineering Exports: ECLIPSE/OPM .INC Schedule Patch, PDF Decision Brief, CSV, and Manifest."""

from __future__ import annotations

import csv
import io
import json
import time
from typing import Any

from fpdf import FPDF

from petroflow import __version__
from petroflow.sim.engines.overrides import (
    Completion,
    InjectorControl,
    NewWell,
    ProducerControl,
    SchedulePatch,
)


def generate_schedule_patch(study: dict[str, Any]) -> str:
    """Generate a strict typed-schema ECLIPSE/OPM SCHEDULE include patch (Phase 2.1 exact WCONPROD order)."""
    results = study.get("results") or {}
    opt = results.get("optimization") or {}
    rec_wells = opt.get("recommended_wells") or []
    opt_sim = opt.get("optimal_sim") or results.get("simulation") or {}
    wells = rec_wells if rec_wells else (opt_sim.get("wells") or [])[:4]

    patch = SchedulePatch()
    for w in wells:
        is_inj = w.get("type") == "INJECTOR"
        wi = max(1, int(w.get("i", 0)) + 1)
        wj = max(1, int(w.get("j", 0)) + 1)
        k1 = max(1, int(w.get("k1", 0)) + 1)
        k2 = max(k1, int(w.get("k2", 2)) + 1)
        wname = str(w.get("name", "INF1"))[:16]
        patch.wells.append(NewWell(name=wname, group="G1", i=wi, j=wj, phase="WATER" if is_inj else "OIL"))
        patch.completions.append(Completion(well=wname, i=wi, j=wj, k1=k1, k2=k2, status="OPEN", wellbore_diam_m=0.2159))
        if is_inj:
            patch.injectors.append(
                InjectorControl(well=wname, fluid="WATER", status="OPEN", control_mode="BHP", bhp=max(50.0, float(w.get("bhp_bar", 360.0))))
            )
        else:
            patch.producers.append(
                ProducerControl(well=wname, status="OPEN", control_mode="BHP", bhp=max(20.0, float(w.get("bhp_bar", 100.0))))
            )

    header = (
        f"PetroFlow AI v{__version__} - Study {study.get('name')} ({study.get('id')}) "
        f"| Tier: {results.get('solver_tier', 'unknown')}"
    )
    return patch.to_eclipse_inc(header_comment=header)


def generate_timeseries_csv(study: dict[str, Any]) -> str:
    results = study.get("results") or {}
    opt = results.get("optimization") or {}
    sim = opt.get("optimal_sim") or results.get("simulation") or {}
    ts = sim.get("timeseries") or {}
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["day", "oil_rate_sm3d", "water_rate_sm3d", "gas_rate_sm3d", "water_inj_rate_sm3d", "water_cut", "avg_pressure_bar", "cum_oil_sm3"])
    days = ts.get("days") or []
    for i in range(len(days)):
        writer.writerow([
            days[i],
            ts["oil_rate_sm3d"][i],
            ts["water_rate_sm3d"][i],
            ts["gas_rate_sm3d"][i],
            ts["water_inj_rate_sm3d"][i],
            ts["water_cut"][i],
            ts["avg_pressure_bar"][i],
            ts["cum_oil_sm3"][i],
        ])
    return buf.getvalue()


def _latin1(text: str) -> str:
    """Sanitize Unicode engineering glyphs to ASCII/Latin-1 so FPDF Helvetica never fails."""
    repl = {
        "—": "-",
        "–": "-",
        "·": "|",
        "×": "x",
        "σ": "sigma",
        "Δ": "Delta",
        "φ": "phi",
        "±": "+/-",
        "≤": "<=",
        "≥": ">=",
        "★": "*",
        "“": '"',
        "”": '"',
        "’": "'",
    }
    out = str(text)
    for k, v in repl.items():
        out = out.replace(k, v)
    return out.encode("latin-1", "replace").decode("latin-1")


def generate_manifest(study: dict[str, Any]) -> dict[str, Any]:
    results = study.get("results") or {}
    hm = results.get("history_match") or {}
    sup = results.get("supervisor") or {}
    opt = results.get("optimization") or {}
    return {
        "schema_version": "2.1",
        "petroflow_version": __version__,
        "exported_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "study_id": study["id"],
        "study_name": study["name"],
        "status": study["status"],
        "unit_system": study["unit_system"],
        "solver_tier": results.get("solver_tier", "none"),
        "solver_name": results.get("solver_name", "none"),
        "relperm_source": results.get("relperm_source", "unknown"),
        "horizon_years": results.get("horizon_years"),
        "proxy_applicability": results.get("proxy_applicability"),
        "init_qc": results.get("init_qc"),
        "history_match": {
            "status": hm.get("status", "NOT_RUN"),
            "has_observed_history": hm.get("has_observed_history", False),
            "gates": hm.get("gates"),
            "seed": hm.get("seed", 42),
        },
        "benchmark_audit": opt.get("benchmark_audit"),
        "supervisor": {
            "autonomy_level": sup.get("autonomy_level", "L2"),
            "budget": sup.get("budget"),
            "gate_decisions": sup.get("gate_decisions", []),
            "recovery_actions": sup.get("recovery_actions", []),
        },
        "files": [
            {"rel_path": f["rel_path"], "sha256": f["sha256"], "size_bytes": f["size_bytes"]}
            for f in (study.get("files") or [])
        ],
        "assumptions": study.get("assumptions") or [],
        "summary": study.get("summary") or {},
        "verification": results.get("verification") or {},
    }


def generate_pdf_brief(study: dict[str, Any]) -> bytes:
    """Generate an honest Executive FDP Decision Brief PDF stating exact HM status, solver tier, and provenance (Phase 9)."""
    results = study.get("results") or {}
    opt = results.get("optimization") or {}
    econ = opt.get("economics") or {}
    unc = opt.get("uncertainty") or {}
    hm = results.get("history_match") or {}
    init_qc = results.get("init_qc") or {}
    audit = opt.get("benchmark_audit") or {}
    sup = results.get("supervisor") or {}
    sim = opt.get("optimal_sim") or results.get("simulation") or {}
    metrics = sim.get("metrics") or {}

    hm_status = hm.get("status", "NOT_RUN")
    opm_base_ok = bool((results.get("opm_base_run") or {}).get("converged"))
    opm_rec_ok = bool((results.get("opm_recommended_run") or {}).get("converged"))
    solver_tier = results.get("solver_tier", "N/A")
    base_fidelity = "OPM Flow Verified" if opm_base_ok else "Screening Proxy (2-Phase IMPES)"
    rec_fidelity = "OPM Flow Verified" if opm_rec_ok else "Screening Proxy (not yet OPM verified)"
    mb_val = metrics.get("material_balance_error")
    wmb_val = metrics.get("water_balance_error")
    mb_str = f"{mb_val:.5f}" if isinstance(mb_val, (int, float)) else "not computed"
    wmb_str = f"{wmb_val:.5f}" if isinstance(wmb_val, (int, float)) else "not computed"

    pdf = FPDF()
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()

    pdf.set_font("Helvetica", "B", 16)
    pdf.cell(0, 10, _latin1("PetroFlow AI - Field Development Decision Brief"), ln=True)
    # Mandatory Phase 9 + Phase 2.5 Page-1 Headline Banner (separate Base vs Recommended tiers!)
    pdf.set_font("Helvetica", "B", 10)
    pdf.cell(0, 7, _latin1(f"Status: HM {hm_status} | Base: {base_fidelity} | Rec: {rec_fidelity}"), ln=True)
    pdf.set_font("Helvetica", "", 10)
    pdf.cell(0, 6, _latin1(f"Study: {study.get('name')} ({study.get('id')})  |  Run Status: {study.get('status')}"), ln=True)
    pdf.cell(0, 6, _latin1(f"Solver Tier: {solver_tier} ({results.get('solver_name', 'N/A')})  |  RelPerm: {results.get('relperm_source', 'N/A')}"), ln=True)
    if init_qc:
        pdf.cell(0, 6, _latin1(f"Init QC (t=0): {'PASS' if init_qc.get('passed') else 'WARN'} (FOIP diff {init_qc.get('foip_diff_pct', 'N/A')}%, shut-in drift {init_qc.get('shutin_drift_pct', 'N/A')}%)"), ln=True)
    pdf.ln(3)

    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, _latin1("1. Key Reservoir, History Match & Economic Outcomes (Generic Fiscal Model)"), ln=True)
    pdf.set_font("Helvetica", "", 10)
    hm_gates = hm.get("gates") or {}
    rows = [
        f"OOIP: {metrics.get('ooip_sm3', 0):,.0f} Sm3   |   Recovery Factor: {metrics.get('recovery_factor', 0)*100:.2f}%",
        f"After-Tax NPV: ${econ.get('npv_mmusd', 'N/A')} MM (Delta vs Base: {audit.get('uplift_vs_base_mmusd', 0):+.1f} MM)  |  IRR: {econ.get('irr_pct', 'N/A')}%  |  Break-even: ${econ.get('breakeven_usd_bbl', 'N/A')}/bbl",
        f"Risk-Adjusted Objective J (lambda={audit.get('risk_aversion_lambda', 0.5)}): ${audit.get('risk_adjusted_objective_mmusd', 'N/A')} MM  |  PI: {econ.get('profitability_index', 'N/A')}x  |  UTC: ${econ.get('utc_usd_boe', 'N/A')}/boe",
        f"Re-Simulated Uncertainty (N={unc.get('n_realizations', 500)}, {unc.get('n_reservoir_members', 1)} ens members): P90=${unc.get('npv_p90_mmusd', 'N/A')}MM | P50=${unc.get('npv_p50_mmusd', 'N/A')}MM | P10=${unc.get('npv_p10_mmusd', 'N/A')}MM",
        f"History Match ({hm_status}): Misfit={hm_gates.get('nrms_misfit', 'N/A')} sigma  |  Holdout NRMSE={hm_gates.get('holdout_nrmse', 'N/A')}  |  Spread={hm_gates.get('spread_ratio', 'N/A')}",
        f"Oil MB Err: {mb_str}  |  Water MB Err: {wmb_str}  |  Final Water Cut: {metrics.get('final_water_cut', 0)*100:.1f}%",
    ]
    for r in rows:
        pdf.cell(0, 6, _latin1(r), ln=True)
    pdf.ln(3)

    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, _latin1("2. Scenario Comparison & Equal-Budget Benchmark"), ln=True)
    pdf.set_font("Helvetica", "", 10)
    for c in (opt.get("comparison") or []):
        pdf.cell(
            0,
            6,
            _latin1(f"- {c['scenario']}: NPV=${c['npv_mmusd']}MM (Delta={c.get('delta_npv_vs_base_mmusd', 0):+.1f}MM), RF={c['recovery_factor']*100:.1f}%, Wells={c['total_wells']} (+{c['new_wells']} new), CAPEX=${c['capex_mmusd']}MM"),
            ln=True,
        )
    if audit:
        ci = audit.get("uplift_ci95_mmusd") or [0, 0]
        pdf.cell(
            0,
            6,
            _latin1(f"Benchmark Audit: Guided={audit.get('guided_evals')} vs Random={audit.get('random_evals')} evals | Random Mean=${audit.get('random_mean_npv_mmusd')} +/- ${audit.get('random_std_npv_mmusd')}MM | 95% CI Uplift=[{ci[0]:+.1f}, {ci[1]:+.1f}]MM"),
            ln=True,
        )
    if sup.get("budget"):
        b = sup["budget"]
        pdf.cell(
            0,
            6,
            _latin1(f"Autonomous Supervisor ({sup.get('autonomy_level', 'L2')}): {b.get('used_sim_runs', 0)}/{b.get('max_sim_runs', 120)} sim runs used ({b.get('elapsed_s', 0)}s), {len(sup.get('recovery_actions', []))} recovery actions"),
            ln=True,
        )
    pdf.ln(3)

    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, _latin1("3. Engineering Caveat & Provenance"), ln=True)
    pdf.set_font("Helvetica", "", 9)
    pdf.multi_cell(
        0,
        5,
        _latin1(
            "All figures above are computed directly by PetroFlow's deterministic physics and economics engines "
            "from the uploaded dataset and explicit assumptions. Screening proxy recommendations should be "
            "confirmed in full-physics OPM Flow prior to Final Investment Decision (FID), and any FAILED or "
            "NO_HISTORY_DATA match status disqualifies forecasts from reserve booking."
        ),
    )
    return bytes(pdf.output())
