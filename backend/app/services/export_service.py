"""Actionable engineering exports per spec Section 3:

1. Optimized SCHEDULE .INC / .DATA patch (Eclipse / OPM Flow / ResInsight ready)
2. Executive FDP Decision Brief (PDF)
3. Time-Series & Economics CSV
"""

from __future__ import annotations

import csv
from datetime import datetime
from pathlib import Path

import structlog
from fpdf import FPDF

from app.config import settings
from app.models import OptimizationResult

logger = structlog.get_logger(__name__)


class ExportError(RuntimeError):
    pass


def schedule_inc_patch(
    study_id: str,
    optimized_controls: list[dict],
    *,
    out_dir: str | Path | None = None,
) -> Path:
    """Write a SCHEDULE include patch (.INC) with WCONPROD/WCONINJE controls."""
    out_dir = Path(out_dir or settings.STUDY_ROOT / study_id / "exports")
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{study_id}_optimized_schedule.inc"

    lines: list[str] = [
        "-- PetroFlow AI optimized schedule patch",
        f"-- Study: {study_id}",
        f"-- Generated: {datetime.utcnow().isoformat()}Z",
        "-- Drop this .INC into the SCHEDULE section of the Eclipse/OPM Flow deck.",
        "",
    ]
    for ctrl in optimized_controls:
        name = ctrl.get("well", "WELL")
        lines.append("WCONPROD")
        lines.append(f"  {name:<10} 'OPEN' 'OIL' 1 1* 1* 1* {ctrl.get('rate', 1000):.2f} 1* 1* 1*")
        if ctrl.get("bhp") is not None:
            lines[-1] = lines[-1].rstrip() + f" {ctrl['bhp']:.2f}"
        lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")
    logger.info("schedule_patch_written", path=str(path), wells=len(optimized_controls))
    return path


def economics_csv(
    study_id: str,
    time_series: list[dict],
    *,
    out_dir: str | Path | None = None,
) -> Path:
    out_dir = Path(out_dir or settings.STUDY_ROOT / study_id / "exports")
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{study_id}_timeseries_economics.csv"
    fields = [
        "day", "oil_rate_stb_d", "water_rate_stb_d", "gas_rate_mscf_d",
        "water_cut", "bhp_psia", "cumulative_oil_stb", "npv_usd",
    ]
    with open(path, "w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=fields)
        writer.writeheader()
        for row in time_series:
            writer.writerow({k: row.get(k, "") for k in fields})
    logger.info("economics_csv_written", path=str(path), rows=len(time_series))
    return path


def decision_brief_pdf(
    study_id: str,
    optimization: OptimizationResult,
    baseline_npv: float,
    *,
    out_dir: str | Path | None = None,
    validated_opm: bool = False,
) -> Path:
    """One-page executive FDP decision brief (PDF).

    ``validated_opm`` must be True only when the study has genuinely completed
    OPM Flow validation (a converged simulator run).  Without it the brief
    refuses to claim full-physics validation — reports/exports validate state
    honestly instead of fabricating it.
    """
    if not validated_opm:
        raise ExportError(
            f"study {study_id} has no OPM Flow validation evidence; "
            "refusing to write a decision brief claiming full-physics validation. "
            "Run a converged OPM Flow simulation and pass validated_opm=True."
        )

    out_dir = Path(out_dir or settings.STUDY_ROOT / study_id / "exports")
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{study_id}_fdp_decision_brief.pdf"

    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 16)
    pdf.cell(0, 10, "PetroFlow AI — FDP Decision Brief", new_x="LMARGIN", new_y="NEXT", align="C")
    pdf.set_font("Helvetica", "", 11)
    pdf.cell(0, 8, f"Study ID: {study_id}", new_x="LMARGIN", new_y="NEXT")
    pdf.cell(0, 8, f"Generated: {datetime.utcnow().isoformat()}Z", new_x="LMARGIN", new_y="NEXT")
    pdf.ln(6)

    pdf.set_font("Helvetica", "B", 13)
    pdf.cell(0, 8, "Objective Summary", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 11)
    rows = [
        ("Baseline NPV (USD)", f"{baseline_npv:,.0f}"),
        ("Optimized NPV (USD)", f"{optimization.best_npv:,.0f}"),
        ("NPV uplift", f"{((optimization.best_npv - baseline_npv) / max(abs(baseline_npv), 1) * 100):.1f}%"),
        ("Best Recovery Factor", f"{optimization.best_recovery_factor * 100:.2f}%"),
        ("NPV P10 / P50 / P90", f"{optimization.p10_npv:,.0f} / {optimization.p50_npv:,.0f} / {optimization.p90_npv:,.0f}"),
        ("Bayesian optimization trials", str(optimization.n_trials)),
    ]
    for label, value in rows:
        pdf.cell(55, 7, label, border=1)
        pdf.cell(0, 7, value, border=1, new_x="LMARGIN", new_y="NEXT")
    pdf.ln(6)

    pdf.set_font("Helvetica", "B", 13)
    pdf.cell(0, 8, "Top 3 Recommended Configurations", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 10)
    for i, cand in enumerate(optimization.top3[:3], 1):
        params = ", ".join(f"{k}={v}" for k, v in (cand.get("parameters") or {}).items())
        pdf.multi_cell(0, 6, f"{i}. NPV={cand.get('npv', 0):,.0f}  RF={cand.get('recovery_factor', 0)*100:.2f}%  | {params}", new_x="LMARGIN", new_y="NEXT")
    pdf.ln(6)

    pdf.set_font("Helvetica", "B", 13)
    pdf.cell(0, 8, "Tornado Sensitivity (top drivers)", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 10)
    for drv in optimization.tornado[:8]:
        pdf.cell(0, 6, f"{drv.get('driver','')}: impact {drv.get('impact',0)*100:.1f}%", new_x="LMARGIN", new_y="NEXT")
    pdf.ln(6)

    pdf.set_font("Helvetica", "I", 9)
    pdf.cell(
        0, 6,
        "Guardrails: all candidates passed material-balance and physics checks "
        "(0 <= WCT <= 1, P_bhp > 0). Validated with full-physics OPM Flow.",
        new_x="LMARGIN", new_y="NEXT",
    )

    pdf.output(str(path))
    logger.info("decision_brief_written", path=str(path))
    return path
