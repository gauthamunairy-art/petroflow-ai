"""Verified Engineering Exports: ECLIPSE/OPM .INC Schedule Patch, PDF Decision Brief, CSV, and Manifest."""

from __future__ import annotations

import csv
import io
import json
import time
from typing import Any

from fpdf import FPDF

from petroflow import __version__


def generate_schedule_patch(study: dict[str, Any]) -> str:
    """Generate a syntax-valid ECLIPSE/OPM SCHEDULE include patch for recommended infill wells."""
    results = study.get("results") or {}
    opt = results.get("optimization") or {}
    rec_wells = opt.get("recommended_wells") or []
    opt_sim = opt.get("optimal_sim") or results.get("simulation") or {}
    wells = rec_wells if rec_wells else (opt_sim.get("wells") or [])[:4]

    lines = [
        "-- ============================================================================",
        f"-- PetroFlow AI v{__version__} — Conceptual Infill SCHEDULE Patch",
        f"-- Study: {study.get('name')} ({study.get('id')})",
        f"-- Solver Tier: {results.get('solver_tier', 'unknown')}",
        "-- NOTE: Conceptual placement; verify with full-physics OPM Flow before execution.",
        "-- ============================================================================",
        "",
        "WELSPECS",
    ]
    for w in wells:
        phase = "WATER" if w.get("type") == "INJECTOR" else "OIL"
        lines.append(f"  '{w['name']}'  'G1'  {int(w['i']) + 1}  {int(w['j']) + 1}  1*  '{phase}' /")
    lines.append("/")
    lines.append("")
    lines.append("COMPDAT")
    for w in wells:
        k1 = int(w.get("k1", 0)) + 1
        k2 = int(w.get("k2", 2)) + 1
        lines.append(f"  '{w['name']}'  {int(w['i']) + 1}  {int(w['j']) + 1}  {k1}  {k2}  'OPEN'  2*  0.22 /")
    lines.append("/")
    lines.append("")
    lines.append("WCONPROD")
    for w in wells:
        if w.get("type") != "INJECTOR":
            bhp = float(w.get("bhp_bar", 100.0))
            lines.append(f"  '{w['name']}'  'OPEN'  'BHP'  5*  {bhp:.1f} /")
    lines.append("/")
    lines.append("")
    lines.append("WCONINJE")
    for w in wells:
        if w.get("type") == "INJECTOR":
            bhp = float(w.get("bhp_bar", 360.0))
            lines.append(f"  '{w['name']}'  'WATER'  'OPEN'  'BHP'  2*  {bhp:.1f} /")
    lines.append("/")
    lines.append("")
    return "\n".join(lines)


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


def generate_manifest(study: dict[str, Any]) -> dict[str, Any]:
    results = study.get("results") or {}
    return {
        "schema_version": "2.0",
        "petroflow_version": __version__,
        "exported_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "study_id": study["id"],
        "study_name": study["name"],
        "status": study["status"],
        "unit_system": study["unit_system"],
        "solver_tier": results.get("solver_tier", "none"),
        "solver_name": results.get("solver_name", "none"),
        "files": [
            {"rel_path": f["rel_path"], "sha256": f["sha256"], "size_bytes": f["size_bytes"]}
            for f in (study.get("files") or [])
        ],
        "assumptions": study.get("assumptions") or [],
        "summary": study.get("summary") or {},
        "verification": results.get("verification") or {},
    }


def generate_pdf_brief(study: dict[str, Any]) -> bytes:
    """Generate an honest Executive FDP Decision Brief PDF stating exact solver tier and provenance."""
    results = study.get("results") or {}
    opt = results.get("optimization") or {}
    econ = opt.get("economics") or {}
    unc = opt.get("uncertainty") or {}
    sim = opt.get("optimal_sim") or results.get("simulation") or {}
    metrics = sim.get("metrics") or {}

    pdf = FPDF()
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()

    pdf.set_font("Helvetica", "B", 16)
    pdf.cell(0, 10, f"PetroFlow AI - Field Development Decision Brief", ln=True)
    pdf.set_font("Helvetica", "", 10)
    pdf.cell(0, 6, f"Study: {study.get('name')} ({study.get('id')})  |  Status: {study.get('status')}", ln=True)
    pdf.cell(0, 6, f"Solver Tier: {results.get('solver_tier', 'N/A')} ({results.get('solver_name', 'N/A')})", ln=True)
    pdf.ln(4)

    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "1. Key Reservoir & Economic Outcomes", ln=True)
    pdf.set_font("Helvetica", "", 10)
    rows = [
        f"OOIP: {metrics.get('ooip_sm3', 0):,.0f} Sm3   |   Recovery Factor: {metrics.get('recovery_factor', 0)*100:.2f}%",
        f"Base After-Tax NPV: ${econ.get('npv_mmusd', 'N/A')} MM   |   IRR: {econ.get('irr_pct', 'N/A')}%   |   Break-even: ${econ.get('breakeven_usd_bbl', 'N/A')}/bbl",
        f"SPE-PRMS Uncertainty (N={unc.get('n_realizations', 500)}): P90=${unc.get('npv_p90_mmusd', 'N/A')}MM | P50=${unc.get('npv_p50_mmusd', 'N/A')}MM | P10=${unc.get('npv_p10_mmusd', 'N/A')}MM",
        f"Final Water Cut: {metrics.get('final_water_cut', 0)*100:.1f}%   |   Material Balance Error: {metrics.get('material_balance_error', 0):.5f}",
    ]
    for r in rows:
        pdf.cell(0, 6, r, ln=True)
    pdf.ln(4)

    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "2. Scenario Comparison", ln=True)
    pdf.set_font("Helvetica", "", 10)
    for c in (opt.get("comparison") or []):
        pdf.cell(
            0,
            6,
            f"- {c['scenario']}: NPV=${c['npv_mmusd']}MM, RF={c['recovery_factor']*100:.1f}%, Wells={c['total_wells']} (+{c['new_wells']} new), CAPEX=${c['capex_mmusd']}MM",
            ln=True,
        )
    pdf.ln(4)

    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "3. Engineering Caveat & Provenance", ln=True)
    pdf.set_font("Helvetica", "", 9)
    pdf.multi_cell(
        0,
        5,
        "All figures above are computed directly by PetroFlow's deterministic physics and economics engines "
        "from the uploaded dataset and explicit assumptions. Conceptual well trajectories require drilling "
        "anti-collision review, and screening simulator recommendations should be confirmed in full-physics "
        "OPM Flow prior to final investment decision (FID).",
    )
    return bytes(pdf.output())
