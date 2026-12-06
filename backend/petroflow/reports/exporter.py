"""Verified Engineering Exports: ECLIPSE/OPM .INC Schedule Patch, Executive Multi-Page PDF Report, CSV, and Manifest."""

from __future__ import annotations

import csv
import io
import re
import time
from typing import Any

from fpdf import FPDF
from fpdf.enums import XPos, YPos

from petroflow import __version__
from petroflow.agents.decision_memo import build_post_run_decision_memo
from petroflow.reports.report_charts import (
    render_2d_reservoir_maps,
    render_3d_reservoir_models,
    render_economics_and_risk_panel,
    render_history_match_and_sensitivity,
    render_production_and_opm_chart,
    render_subsurface_physics_panel,
)
from petroflow.sim.engines.overrides import (
    Completion,
    InjectorControl,
    NewWell,
    ProducerControl,
    SchedulePatch,
)

# Corporate Color Palette (RGB tuples)
C_NAVY = (15, 30, 54)
C_NAVY_MID = (26, 48, 82)
C_GOLD = (200, 155, 60)
C_INK = (24, 33, 47)
C_SLATE = (71, 85, 105)
C_MUTED = (100, 116, 139)
C_BG_SOFT = (244, 247, 251)
C_BG_ALT = (249, 250, 252)
C_LINE = (218, 226, 236)
C_GREEN_BG = (220, 252, 231)
C_GREEN_FG = (6, 95, 70)
C_AMBER_BG = (254, 243, 199)
C_AMBER_FG = (146, 64, 14)
C_RED_BG = (254, 226, 226)
C_RED_FG = (153, 27, 27)
C_BLUE_BG = (219, 234, 254)
C_BLUE_FG = (30, 64, 175)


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


def _latin1(text: Any) -> str:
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
        "→": "->",
        "↗": "",
        "⚠": "!",
        "✓": "OK",
        "“": '"',
        "”": '"',
        "’": "'",
        "³": "3",
        "²": "2",
        "`": "",
        "**": "",
    }
    out = str(text if text is not None else "")
    out = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r"\1 (\2)", out)
    out = re.sub(r"(?m)^#{1,4}\s+", "", out)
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


class _CorporateReportPDF(FPDF):
    """Branded multi-page executive & technical reservoir engineering PDF."""

    def __init__(self, study_name: str, study_id: str, generated_utc: str) -> None:
        super().__init__(orientation="P", unit="mm", format="A4")
        self.study_name = _latin1(study_name)
        self.study_id = _latin1(study_id)
        self.generated_utc = generated_utc
        self.alias_nb_pages()
        self.set_margins(14, 18, 14)
        self.set_auto_page_break(auto=True, margin=16)

    def header(self) -> None:
        if self.page_no() == 1:
            return
        self.set_y(7)
        self.set_font("Helvetica", "B", 8)
        self.set_text_color(*C_NAVY)
        self.cell(95, 5, _latin1("PETROFLOW AI  |  FIELD DEVELOPMENT & RESERVOIR REPORT"))
        self.set_font("Helvetica", "", 8)
        self.set_text_color(*C_MUTED)
        self.cell(0, 5, _latin1(f"{self.study_name[:46]} ({self.study_id})"), align="R")
        self.set_draw_color(*C_GOLD)
        self.set_line_width(0.45)
        self.line(14, 13.5, 196, 13.5)
        self.set_y(17)

    def footer(self) -> None:
        self.set_y(-12)
        self.set_draw_color(*C_LINE)
        self.set_line_width(0.25)
        self.line(14, self.get_y() - 1.5, 196, self.get_y() - 1.5)
        self.set_font("Helvetica", "", 7.5)
        self.set_text_color(*C_MUTED)
        self.cell(110, 5, _latin1("CONFIDENTIAL - ORGANIZATIONAL ENGINEERING & EXECUTIVE DECISION REPORT"))
        self.cell(0, 5, _latin1(f"{self.generated_utc}  |  Page {self.page_no()} of {{nb}}"), align="R")

    def section_heading(self, number: str, title: str, subtitle: str = "") -> None:
        if self.get_y() > 245:
            self.add_page()
        y0 = self.get_y()
        self.set_fill_color(*C_GOLD)
        self.rect(14, y0 + 0.5, 2.2, 6.2, style="F")
        self.set_xy(18.5, y0)
        self.set_font("Helvetica", "B", 11.5)
        self.set_text_color(*C_NAVY)
        self.cell(0, 6.8, _latin1(f"{number}  {title}"), new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        if subtitle:
            self.set_x(18.5)
            self.set_font("Helvetica", "", 8)
            self.set_text_color(*C_MUTED)
            self.cell(0, 4.2, _latin1(subtitle), new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.set_draw_color(*C_LINE)
        self.set_line_width(0.25)
        self.line(14, self.get_y() + 1, 196, self.get_y() + 1)
        self.ln(3.2)

    def pill(self, x: float, y: float, label: str, bg: tuple[int, int, int], fg: tuple[int, int, int]) -> float:
        txt = _latin1(label)
        self.set_font("Helvetica", "B", 7.5)
        w = max(24.0, self.get_string_width(txt) + 7.0)
        self.set_fill_color(*bg)
        self.set_text_color(*fg)
        self.rect(x, y, w, 5.8, style="F")
        self.set_xy(x, y + 0.4)
        self.cell(w, 5.0, txt, align="C")
        return w

    def kpi_card(self, x: float, y: float, w: float, h: float, title: str, value: str, sub: str, accent: tuple[int, int, int] = C_NAVY) -> None:
        self.set_fill_color(*C_BG_SOFT)
        self.set_draw_color(*C_LINE)
        self.set_line_width(0.25)
        self.rect(x, y, w, h, style="DF")
        self.set_fill_color(*accent)
        self.rect(x, y, w, 1.3, style="F")
        self.set_xy(x + 3.2, y + 2.6)
        self.set_font("Helvetica", "B", 7.2)
        self.set_text_color(*C_MUTED)
        self.cell(w - 6.4, 3.8, _latin1(title.upper()))
        self.set_xy(x + 3.2, y + 7.2)
        self.set_font("Helvetica", "B", 13)
        self.set_text_color(*C_NAVY)
        self.cell(w - 6.4, 6.0, _latin1(value))
        self.set_xy(x + 3.2, y + 14.0)
        self.set_font("Helvetica", "", 7.3)
        self.set_text_color(*C_SLATE)
        self.cell(w - 6.4, 4.0, _latin1(sub[:46]))

    def callout_box(self, title: str, body: str, accent: tuple[int, int, int] = C_GOLD, bg: tuple[int, int, int] = C_BG_SOFT) -> None:
        clean_body = _latin1(body)
        self.set_font("Helvetica", "", 8.6)
        lines = self.multi_cell(174, 4.4, clean_body, dry_run=True, output="LINES")
        box_h = max(14.0, 9.5 + len(lines) * 4.4)
        if self.get_y() + box_h > 276:
            self.add_page()
        y0 = self.get_y()
        self.set_fill_color(*bg)
        self.set_draw_color(*C_LINE)
        self.rect(14, y0, 182, box_h, style="DF")
        self.set_fill_color(*accent)
        self.rect(14, y0, 2.5, box_h, style="F")
        self.set_xy(19.5, y0 + 2.2)
        self.set_font("Helvetica", "B", 8.8)
        self.set_text_color(*C_NAVY)
        self.cell(174, 4.6, _latin1(title), new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.set_x(19.5)
        self.set_font("Helvetica", "", 8.4)
        self.set_text_color(*C_INK)
        self.multi_cell(174, 4.4, clean_body, align="L")
        self.set_y(y0 + box_h + 3.0)

    def styled_table(
        self,
        headers: list[str],
        rows: list[list[str]],
        col_widths: list[float],
        aligns: list[str] | None = None,
        font_size: float = 7.8,
    ) -> None:
        if not rows:
            return
        aligns = aligns or ["L"] * len(headers)
        row_h = 5.8
        # Header
        if self.get_y() + row_h * 3 > 276:
            self.add_page()
        self.set_fill_color(*C_NAVY)
        self.set_text_color(255, 255, 255)
        self.set_font("Helvetica", "B", font_size)
        for h, w, al in zip(headers, col_widths, aligns):
            self.cell(w, 6.5, _latin1(h), border=0, align=al, fill=True)
        self.ln(6.5)

        # Rows
        self.set_font("Helvetica", "", font_size)
        for r_idx, row in enumerate(rows):
            if self.get_y() + row_h > 277:
                self.add_page()
                self.set_fill_color(*C_NAVY)
                self.set_text_color(255, 255, 255)
                self.set_font("Helvetica", "B", font_size)
                for h, w, al in zip(headers, col_widths, aligns):
                    self.cell(w, 6.5, _latin1(h), border=0, align=al, fill=True)
                self.ln(6.5)
                self.set_font("Helvetica", "", font_size)

            bg = C_BG_ALT if r_idx % 2 == 1 else (255, 255, 255)
            self.set_fill_color(*bg)
            self.set_text_color(*C_INK)
            self.set_draw_color(*C_LINE)
            for c_idx, (val, w, al) in enumerate(zip(row, col_widths, aligns)):
                txt = _latin1(val)
                # Trim neatly so cells never overflow
                max_chars = max(8, int(w / 1.75))
                if len(txt) > max_chars:
                    txt = txt[: max_chars - 2] + ".."
                if c_idx == len(row) - 1 and txt in ("PASS", "PASSED", "APPROVED", "OK"):
                    self.set_text_color(*C_GREEN_FG)
                    self.set_font("Helvetica", "B", font_size)
                elif c_idx == len(row) - 1 and txt in ("WARN", "PARTIAL", "WARNINGS"):
                    self.set_text_color(*C_AMBER_FG)
                    self.set_font("Helvetica", "B", font_size)
                elif c_idx == len(row) - 1 and txt in ("FAIL", "FAILED", "VETO"):
                    self.set_text_color(*C_RED_FG)
                    self.set_font("Helvetica", "B", font_size)
                else:
                    self.set_text_color(*C_INK)
                    self.set_font("Helvetica", "", font_size)
                self.cell(w, row_h, txt, border="B", align=al, fill=True)
            self.ln(row_h)
        self.ln(2.8)

    def embed_png(self, png_bytes: bytes | None, caption: str, width_mm: float = 182.0, est_height_mm: float = 82.0) -> None:
        if not png_bytes:
            return
        if self.get_y() + est_height_mm + 10 > 278:
            self.add_page()
        y0 = self.get_y()
        self.set_draw_color(*C_LINE)
        self.set_line_width(0.25)
        img_stream = io.BytesIO(png_bytes)
        self.image(img_stream, x=14, y=y0, w=width_mm)
        # Advance cursor smoothly using image aspect ratio
        from PIL import Image

        img_stream.seek(0)
        with Image.open(img_stream) as im:
            iw, ih = im.size
        actual_h = width_mm * (ih / max(iw, 1))
        self.rect(14, y0, width_mm, actual_h, style="D")
        self.set_y(y0 + actual_h + 1.5)
        self.set_font("Helvetica", "I", 7.6)
        self.set_text_color(*C_MUTED)
        self.multi_cell(182, 3.8, _latin1(caption))
        self.ln(2.5)


def _status_colors(status: str) -> tuple[tuple[int, int, int], tuple[int, int, int]]:
    s = str(status).upper()
    if s in ("PASS", "PASSED", "COMPLETED", "APPROVED", "OPM FLOW VERIFIED"):
        return C_GREEN_BG, C_GREEN_FG
    if s in ("WARN", "PARTIAL", "WARNINGS", "COMPLETED_WITH_WARNINGS"):
        return C_AMBER_BG, C_AMBER_FG
    if s in ("FAIL", "FAILED", "VETO", "BLOCKED"):
        return C_RED_BG, C_RED_FG
    return C_BLUE_BG, C_BLUE_FG


def generate_pdf_brief(
    study: dict[str, Any],
    agent_messages: list[dict[str, Any]] | None = None,
) -> bytes:
    """Generate a publication-grade multi-page Corporate Reservoir Engineering & FDP PDF Report.

    Includes:
      1. Executive Cover, Governance Fidelity Banner & 6-KPI Scorecard
      2. Uploaded Data Audit & Autonomous Agent Decision Report (What Was Done / Skipped & Why)
      3. High-Resolution 3D Isometric Reservoir Models & 2D Saturation/Pressure Cross-Sections
      4. Production Forecast, Reservoir Pressure & Proxy-vs-OPM Flow Verification
      5. Multi-Stream ES-MDA History Matching, 5 Quality Gates & Sensitivity Screening
      6. Subsurface Physics Diagnostics (Buckley-Leverett, Nodal IPR/VLP, Black-Oil PVT, MBE)
      7. FDP Scenarios, Recommended Infill Wells, Economics & SPE-PRMS Tornado/Uncertainty
      8. Independent Verifier Checklist, Active Assumptions & Organizational Sign-Off
    """
    results = study.get("results") or {}
    opt = results.get("optimization") or {}
    econ = opt.get("economics") or {}
    base_econ = opt.get("base_economics") or {}
    unc = opt.get("uncertainty") or {}
    hm = results.get("history_match") or {}
    sens = results.get("sensitivity") or {}
    init_qc = results.get("init_qc") or {}
    audit = opt.get("benchmark_audit") or {}
    surr = opt.get("surrogate_audit") or {}
    sup = results.get("supervisor") or {}
    verifier = results.get("verification") or {}
    physics = results.get("physics") or {}
    base_sim = results.get("simulation") or {}
    opt_sim = opt.get("optimal_sim") or base_sim
    metrics = opt_sim.get("metrics") or base_sim.get("metrics") or {}
    base_metrics = base_sim.get("metrics") or {}
    opm_base = results.get("opm_base_run") or {}
    opm_rec = results.get("opm_recommended_run") or {}
    opm_job = results.get("opm_job") or {}
    opm_dec = results.get("opm_decision") or {}
    tier_base = results.get("tier_agreement_base")
    tier_rec = results.get("tier_agreement_recommended")
    rec_wells = opt.get("recommended_wells") or []
    unit_system = str(study.get("unit_system") or "FIELD").upper()

    hm_status = str(hm.get("status") or "NOT_RUN")
    opm_base_ok = bool(opm_base.get("converged"))
    opm_rec_ok = bool(opm_rec.get("converged"))
    solver_tier = str(results.get("solver_tier") or study.get("solver_tier") or "N/A")
    base_fidelity = "OPM Flow Verified" if opm_base_ok else "Screening Proxy (2-Phase IMPES)"
    rec_fidelity = "OPM Flow Verified" if opm_rec_ok else "Screening Proxy (not yet OPM verified)"
    mb_val = metrics.get("material_balance_error")
    wmb_val = metrics.get("water_balance_error")
    mb_str = f"{mb_val:.2e}" if isinstance(mb_val, (int, float)) else "N/A"
    wmb_str = f"{wmb_val:.2e}" if isinstance(wmb_val, (int, float)) else "N/A"
    generated_utc = time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())

    pdf = _CorporateReportPDF(
        study_name=str(study.get("name") or study.get("id") or "Reservoir Study"),
        study_id=str(study.get("id") or ""),
        generated_utc=generated_utc,
    )

    # =========================================================================
    # PAGE 1: EXECUTIVE COVER, GOVERNANCE BANNER & KPI SCORECARD
    # =========================================================================
    pdf.add_page()
    # Full-bleed Navy Cover Header Band
    pdf.set_fill_color(*C_NAVY)
    pdf.rect(0, 0, 210, 52, style="F")
    pdf.set_fill_color(*C_GOLD)
    pdf.rect(0, 52, 210, 2.2, style="F")

    pdf.set_xy(14, 10)
    pdf.set_font("Helvetica", "B", 8.5)
    pdf.set_text_color(*C_GOLD)
    pdf.cell(0, 5, _latin1(f"PETROFLOW AI v{__version__}  |  AUTONOMOUS SUBSURFACE & FDP REPORT"), new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    pdf.set_xy(14, 17)
    pdf.set_font("Helvetica", "B", 18.5)
    pdf.set_text_color(255, 255, 255)
    pdf.multi_cell(182, 8.2, _latin1(str(study.get("name") or "Field Development Decision Brief")))

    pdf.set_xy(14, 37)
    pdf.set_font("Helvetica", "", 9.2)
    pdf.set_text_color(203, 213, 225)
    pdf.cell(
        0,
        5.5,
        _latin1(
            f"Field/Asset: {study.get('field_name') or study.get('name')}   |   Study ID: {study.get('id')}   |   "
            f"Units: {unit_system}   |   Generated: {generated_utc}"
        ),
    )
    pdf.set_xy(14, 43)
    pdf.set_font("Helvetica", "B", 8.4)
    pdf.set_text_color(248, 250, 252)
    # Mandatory Phase 9 + Phase 2.5 Page-1 Headline Banner (separate Base vs Recommended tiers)
    pdf.cell(0, 5, _latin1(f"Status: HM {hm_status} | Base: {base_fidelity} | Rec: {rec_fidelity}"))

    # Governance Status Pills Row
    y_pills = 59.0
    px = 14.0
    pill_specs = [
        (f"Run: {study.get('status', 'N/A')}", *_status_colors(str(study.get("status", "")))),
        (f"HM: {hm_status}", *_status_colors(hm_status)),
        (f"Base: {'OPM Verified' if opm_base_ok else 'Screening Proxy'}", *((C_GREEN_BG, C_GREEN_FG) if opm_base_ok else (C_BLUE_BG, C_BLUE_FG))),
        (f"Init QC: {'PASS' if init_qc.get('passed') else 'WARN'}", *((C_GREEN_BG, C_GREEN_FG) if init_qc.get("passed") else (C_AMBER_BG, C_AMBER_FG))),
        (
            f"Verifier: {verifier.get('passed_count', 0)}/{verifier.get('total_checks', 0)}",
            *((C_GREEN_BG, C_GREEN_FG) if verifier.get("all_passed") else (C_AMBER_BG, C_AMBER_FG)),
        ),
    ]
    for lbl, bg, fg in pill_specs:
        w_used = pdf.pill(px, y_pills, lbl, bg, fg)
        px += w_used + 2.5

    # Executive 6-Tile KPI Scorecard (3x2)
    pdf.set_y(70)
    pdf.section_heading("01", "Executive Summary & Key Performance Scorecard", "Deterministic reservoir simulation, uncertainty quantification & generic after-tax economics")

    ooip_sm3 = float(metrics.get("ooip_sm3") or 0.0)
    ooip_disp = f"{ooip_sm3 * 6.28981 / 1e6:,.1f} MMstb" if unit_system == "FIELD" else f"{ooip_sm3 / 1e6:,.2f} MMsm3"
    rf_pct = float(metrics.get("recovery_factor") or 0.0) * 100.0
    base_rf_pct = float(base_metrics.get("recovery_factor") or 0.0) * 100.0
    npv_val = econ.get("npv_mmusd")
    uplift_val = float(audit.get("uplift_vs_base_mmusd") or 0.0)
    irr_val = econ.get("irr_pct")
    be_val = econ.get("breakeven_usd_bbl")
    fwc_pct = float(metrics.get("final_water_cut") or 0.0) * 100.0

    y_k = pdf.get_y()
    cw, ch, gap = 58.6, 20.5, 3.1
    cards = [
        ("Oil Originally In Place", ooip_disp, f"{ooip_sm3:,.0f} sm3 | RelPerm: {results.get('relperm_source', 'N/A')}", C_NAVY),
        ("Recovery Factor (RF)", f"{rf_pct:.2f}%", f"Base NFA: {base_rf_pct:.2f}% | Horizon: {results.get('horizon_years', 8.0)} yr", C_GOLD),
        ("After-Tax NPV (Optimal)", f"${npv_val:,.1f}M" if isinstance(npv_val, (int, float)) else "N/A", f"Delta vs Base: {uplift_val:+.1f}M | +{len(rec_wells)} infill", C_GREEN_FG),
        ("IRR & Oil Break-Even", f"{irr_val if irr_val is not None else 'N/A'}%  |  ${be_val if be_val is not None else 'N/A'}/b", f"PI: {econ.get('profitability_index', 'N/A')}x | UTC: ${econ.get('utc_usd_boe', 'N/A')}/boe", C_BLUE_FG),
        ("SPE-PRMS Risk (P90/P50/P10)", f"${unc.get('npv_p50_mmusd', 'N/A')}M P50", f"P90: ${unc.get('npv_p90_mmusd', 'N/A')}M | P10: ${unc.get('npv_p10_mmusd', 'N/A')}M ({unc.get('n_reservoir_members', 1)} ens)", C_NAVY_MID),
        ("Water Cut & Mass Balance", f"{fwc_pct:.1f}% WCT", f"Oil MB: {mb_str} | Water MB: {wmb_str}", C_AMBER_FG),
    ]
    for idx, (t, v, s, acc) in enumerate(cards):
        row_i, col_i = divmod(idx, 3)
        pdf.kpi_card(14 + col_i * (cw + gap), y_k + row_i * (ch + gap), cw, ch, t, v, s, accent=acc)
    pdf.set_y(y_k + 2 * (ch + gap) + 3.0)

    # Executive Boardroom Recommendation Box
    fid_note = (
        "Full-physics OPM Flow verification is complete for the Base case. "
        if opm_base_ok
        else "Current forecasts rely on the analytically validated 2-phase screening proxy and should be confirmed in full-physics OPM Flow prior to FID. "
    )
    hm_caveat = (
        "History match passed all quality gates."
        if hm_status == "PASSED"
        else f"History Match status is {hm_status}; forecasts must be treated as screening estimates and not booked as proved reserves."
    )
    rec_summary = (
        f"PetroFlow AI evaluated the uploaded asset ({study.get('data_kind')}) over a {results.get('horizon_years', 8.0)}-year horizon. "
        f"The optimal development plan delivers an after-tax NPV of ${npv_val}M (Delta vs Base NFA: {uplift_val:+.1f}M) with "
        f"+{len(rec_wells)} recommended infill well(s), Risk-Adjusted Objective J = ${audit.get('risk_adjusted_objective_mmusd', 'N/A')}M "
        f"(lambda={audit.get('risk_aversion_lambda', 0.5)}), and Recovery Factor {rf_pct:.2f}%. {fid_note}{hm_caveat}"
    )
    pdf.callout_box("Executive Decision Recommendation & Governance Summary", rec_summary, accent=C_GOLD)

    # Quick Technical Metadata Table on Page 1
    gm = opt_sim.get("grid_meta") or base_sim.get("grid_meta") or {}
    meta_rows = [
        ["Solver Engine", f"{solver_tier} ({results.get('solver_name', 'N/A')})", "Grid Dimensions", f"{gm.get('nx', '?')} x {gm.get('ny', '?')} x {gm.get('nz', '?')} ({gm.get('active_cells', 0):,} active)"],
        ["Init QC (t=0)", f"{'PASS' if init_qc.get('passed') else 'WARN'} (FOIP diff {init_qc.get('foip_diff_pct', 'N/A')}%)", "Shut-In Drift", f"{init_qc.get('shutin_drift_pct', 'N/A')}% dP | Max dSw {init_qc.get('shutin_dsw_max', 'N/A')}"],
        ["Autonomy / Budget", f"Level {sup.get('autonomy_level', 'L2')} ({(sup.get('budget') or {}).get('used_sim_runs', 0)}/{(sup.get('budget') or {}).get('max_sim_runs', 140)} sims)", "Recoveries / Plans", f"{len(sup.get('recovery_actions') or [])} recovery | {len(results.get('plan_history') or [])} plan version(s)"],
        ["GP Surrogate", f"{surr.get('status', 'N/A')} (R2={surr.get('cv_r2', 'N/A')}, {surr.get('surrogate_trials', 0)} trials)", "OPM Flow Status", f"{opm_job.get('status') or ('DISPATCHED' if opm_dec.get('dispatched') else 'NOT RUN')} ({opm_job.get('opm_version') or opm_dec.get('runner_mode') or 'none'})"],
    ]
    pdf.styled_table(
        ["Attribute", "Value", "Attribute", "Value"],
        meta_rows,
        [34, 57, 34, 57],
        font_size=7.6,
    )

    # =========================================================================
    # PAGE 2: AUTONOMOUS AGENT DECISION AUDIT & UPLOADED DATA INVENTORY
    # =========================================================================
    pdf.add_page()
    pdf.section_heading("02", "Autonomous Agent Decisions, Reasoning & Data Audit", "Full transparency into what the Agent executed, what it intentionally skipped, and why")

    # Build fresh grounded decision memo (or pull latest persisted autonomous memo)
    memo_md, _ = build_post_run_decision_memo(study, {}, results)
    did_lines: list[str] = []
    skip_lines: list[str] = []
    bucket = None
    for raw_line in memo_md.splitlines():
        s_line = raw_line.strip()
        if "What I Did" in s_line:
            bucket = "did"
            continue
        if "Did NOT Do" in s_line:
            bucket = "skip"
            continue
        if s_line.startswith("- "):
            clean = _latin1(s_line[2:])
            if bucket == "did":
                did_lines.append(f"* {clean}")
            elif bucket == "skip":
                skip_lines.append(f"* {clean}")

    if did_lines:
        pdf.callout_box("What the Autonomous Agent Executed & Why", "\n".join(did_lines), accent=C_GREEN_FG, bg=C_BG_SOFT)
    if skip_lines:
        pdf.callout_box("What the Autonomous Agent Intentionally Did NOT Do & Why", "\n".join(skip_lines), accent=C_AMBER_FG, bg=(255, 251, 235))

    # Include any persisted OPM verification memo or latest Engineer Q&A insight from Agent chat
    if agent_messages:
        opm_memos = [m for m in agent_messages if m.get("source") == "autonomous_opm_memo"]
        if opm_memos:
            pdf.callout_box(
                "OPM Flow Full-Physics Verification Memo (Auto-Posted to Agent Chat)",
                str(opm_memos[-1].get("content") or ""),
                accent=C_BLUE_FG,
                bg=(239, 246, 255),
            )

    # Uploaded Files & Provenance Inventory
    files = study.get("files") or []
    if files:
        file_rows = [
            [
                str(f.get("rel_path", ""))[:46],
                str(f.get("kind", "")),
                f"{float(f.get('size_bytes', 0)) / 1024.0:,.1f} KB",
                str(f.get("sha256", ""))[:14],
            ]
            for f in files[:16]
        ]
        pdf.styled_table(
            ["Uploaded File Path", "Detected Type", "Size", "SHA-256 Prefix"],
            file_rows,
            [92, 34, 24, 32],
            ["L", "L", "R", "L"],
            font_size=7.4,
        )

    # Supervisor Gate Decisions & Recovery Playbook Table
    gates_log = sup.get("gate_decisions") or []
    if gates_log:
        g_rows = [
            [str(g.get("gate", "")), str(g.get("detail", ""))[:72], str(g.get("status", ""))]
            for g in gates_log
        ]
        pdf.styled_table(
            ["Autonomous Gate", "Diagnostic Detail", "Decision"],
            g_rows,
            [38, 118, 26],
            ["L", "L", "C"],
            font_size=7.5,
        )

    # =========================================================================
    # PAGE 3: 3D STATIC & DYNAMIC RESERVOIR MODELS + 2D SWEEP & CROSS-SECTIONS
    # =========================================================================
    img_3d = render_3d_reservoir_models(opt_sim, rec_wells)
    img_2d = render_2d_reservoir_maps(opt_sim, rec_wells)
    if img_3d or img_2d:
        pdf.add_page()
        pdf.section_heading("03", "3D Reservoir Models, Sweep Maps & Cross-Sections", "Isometric 3D permeability & oil saturation renders with active and recommended infill wellbores")
        if img_3d:
            pdf.embed_png(
                img_3d,
                f"Figure 1: 3D Isometric Static Permeability (left) and End-of-Run Dynamic Oil Saturation Sweep (right) for {study.get('name')} ({gm.get('nx', '?')}x{gm.get('ny', '?')}x{gm.get('nz', '?')}).",
                est_height_mm=78.0,
            )
        if img_2d:
            pdf.embed_png(
                img_2d,
                "Figure 2: Mid-layer Initial Oil Saturation (left), Final Swept Oil Saturation with well locations (center), and Vertical Pressure Cross-Section across layers K (right).",
                est_height_mm=58.0,
            )

        # Static/Heterogeneity Summary Table
        het = physics.get("heterogeneity") or {}
        geo = physics.get("geostats") or {}
        p_stats = geo.get("porosity_stats") or {}
        k_stats = geo.get("permeability_stats") or {}
        stat_rows = [
            [
                f"{gm.get('nx', '?')} x {gm.get('ny', '?')} x {gm.get('nz', '?')}",
                f"{gm.get('active_cells', 0):,}",
                f"{float(p_stats.get('mean', 0.2))*100:.1f}% (P50 {float(p_stats.get('p50', 0.2))*100:.1f}%)" if p_stats else "From Deck",
                f"{float(k_stats.get('mean', 0.0)):,.1f} mD" if k_stats else "From Deck",
                f"{het.get('vdp', metrics.get('vdp', 'N/A'))}",
                f"{het.get('lorenz', metrics.get('lorenz', 'N/A'))}",
            ]
        ]
        pdf.styled_table(
            ["Grid Dims", "Active Cells", "Porosity", "Mean Perm", "Dykstra-Parsons Vdp", "Lorenz Coeff"],
            stat_rows,
            [28, 24, 42, 30, 32, 26],
            ["C", "R", "C", "R", "R", "R"],
            font_size=7.4,
        )

    # =========================================================================
    # PAGE 4: PRODUCTION FORECAST, PRESSURE & OPM FLOW TIER VERIFICATION
    # =========================================================================
    img_prod = render_production_and_opm_chart(base_sim, opt_sim, opm_base, opm_rec, unit_system=unit_system)
    if img_prod or opm_base_ok or opm_rec_ok:
        pdf.add_page()
        pdf.section_heading("04", "Production Forecast, Pressure Support & OPM Flow Verification", "Comparison of No-Further-Action Base, Recommended Optimal FDP, and verified C++ OPM Flow")
        if img_prod:
            pdf.embed_png(
                img_prod,
                f"Figure 3: Field Oil Production Rate & Water Cut (top) and Cumulative Oil Recovery & Average Reservoir Pressure (bottom) in {unit_system} units.",
                est_height_mm=98.0,
            )

        # Proxy vs OPM Flow Verification Table
        opm_rows: list[list[str]] = []
        if opm_base_ok:
            bm = opm_base.get("metrics") or {}
            proxy_rf_base = float((tier_base or {}).get("proxy_rf") or base_metrics.get("recovery_factor") or 0.0) * 100.0
            opm_rows.append([
                "Base NFA Case",
                f"{proxy_rf_base:.2f}%",
                f"{float(bm.get('recovery_factor', 0))*100:.2f}%",
                f"{tier_base['delta_rf_pct']:+.2f}%" if tier_base else "N/A",
                f"{float(bm.get('ooip_sm3', 0)):,.0f} sm3",
                "PASSED",
            ])
        if opm_rec_ok:
            rm = opm_rec.get("metrics") or {}
            proxy_rf_rec = float((tier_rec or {}).get("proxy_rf") or metrics.get("recovery_factor") or 0.0) * 100.0
            opm_rows.append([
                "Recommended FDP",
                f"{proxy_rf_rec:.2f}%",
                f"{float(rm.get('recovery_factor', 0))*100:.2f}%",
                f"{tier_rec['delta_rf_pct']:+.2f}%" if tier_rec else "N/A",
                f"{float(rm.get('ooip_sm3', 0)):,.0f} sm3",
                "PASSED",
            ])
        if opm_rows:
            pdf.styled_table(
                ["Case Variant", "Proxy RF", "OPM Flow RF", "Tier Delta", "OPM OOIP", "OPM Status"],
                opm_rows,
                [36, 26, 28, 24, 42, 26],
                ["L", "R", "R", "R", "R", "C"],
                font_size=7.6,
            )
            prt = opm_job.get("prt_diagnostics") or {}
            if prt:
                pdf.callout_box(
                    f"OPM Flow Solver Diagnostics ({opm_job.get('opm_version') or 'flow'})",
                    f"Run ID: {opm_job.get('run_id', 'N/A')} | Exit Code: {prt.get('exit_code', 0)} | "
                    f"Timesteps: {prt.get('n_timesteps', 'N/A')} | Timestep Cuts: {prt.get('n_timestep_cuts', 0)} | "
                    f"Newton Failures: {prt.get('newton_failures', 0)} | Warnings: {prt.get('warnings_count', 0)} | "
                    f"Actions Log: {opm_job.get('actions_url') or 'Local'}",
                    accent=C_GREEN_FG,
                )
        else:
            pdf.callout_box(
                "OPM Flow Full-Physics Verification Status",
                opm_dec.get("reason")
                or "OPM Flow full-physics run has not completed yet for this study. Run on an ECLIPSE .DATA deck via the live OPM Flow runner to record Proxy-vs-OPM tier agreement.",
                accent=C_AMBER_FG,
            )

    # =========================================================================
    # PAGE 5: HISTORY MATCHING (ES-MDA) & SENSITIVITY SCREENING
    # =========================================================================
    img_hm = render_history_match_and_sensitivity(hm, sens, unit_system=unit_system)
    if img_hm or hm:
        pdf.add_page()
        pdf.section_heading("05", "History Matching (ES-MDA), Quality Gates & Sensitivity Screening", "Multi-stream TSVD ES-MDA calibration, blind hold-out validation & pre-HM Latin Hypercube screening")
        if img_hm:
            pdf.embed_png(
                img_hm,
                "Figure 4: ES-MDA Posterior Ensemble P90-P50-P10 vs Observed Production History with Blind Hold-Out split, Misfit Convergence, and Pre-HM Parameter Sensitivity Drivers.",
                est_height_mm=78.0,
            )

        hm_gates = hm.get("gates") or {}
        if hm.get("has_observed_history"):
            gate_rows = [
                ["Normalized Field Misfit (NRMS)", f"{hm_gates.get('nrms_misfit', 'N/A')} sigma", "<= 1.50 sigma", "PASS" if float(hm_gates.get("nrms_misfit", 99)) <= 1.5 else "FAIL"],
                ["Residual Bias Check", f"{hm_gates.get('mean_bias_sigma', 'N/A')} sigma", "|bias| < 0.50 sigma", "PASS" if abs(float(hm_gates.get("mean_bias_sigma", 99))) < 0.5 else "FAIL"],
                ["Prior Bound Pinning", f"{hm_gates.get('max_pinned_pct', 'N/A')}%", "<= 30% members", "PASS" if float(hm_gates.get("max_pinned_pct", 100)) <= 30.0 else "FAIL"],
                ["Ensemble Spread Retention", f"{hm_gates.get('spread_ratio', 'N/A')}", ">= 0.15 of prior", "PASS" if float(hm_gates.get("spread_ratio", 0)) >= 0.15 else "FAIL"],
                ["Blind Hold-Out Forecast Error", f"NRMSE {hm_gates.get('holdout_nrmse', 'N/A')}", "<= 0.35 NRMSE", "PASS" if float(hm_gates.get("holdout_nrmse", 99)) <= 0.35 else "FAIL"],
            ]
            pdf.styled_table(
                ["History Match Quality Gate", "Measured Value", "Engineering Threshold", "Status"],
                gate_rows,
                [64, 42, 48, 28],
                ["L", "R", "C", "C"],
                font_size=7.6,
            )
            if hm.get("equifinality_note"):
                pdf.callout_box("Equifinality & Ensemble Propagation Note", str(hm["equifinality_note"]), accent=C_BLUE_FG)
        else:
            pdf.callout_box(
                "History Matching Status: NO_HISTORY_DATA",
                "No observed field production time-series was present in the uploaded files. PetroFlow AI preserved scientific honesty by skipping ES-MDA calibration and propagating the prior Latin Hypercube geological ensemble into P90/P50/P10 uncertainty.",
                accent=C_SLATE,
            )

        # Sensitivity Ranking Table
        if sens.get("ranking"):
            s_rows = [
                [
                    str(i + 1),
                    str(r.get("label", r.get("key", ""))),
                    f"{float(r.get('importance_pct', r.get('variance_pct', 0.0))):.1f}%",
                    f"{float(r.get('src', r.get('std_beta', 0.0))):+.3f}",
                ]
                for i, r in enumerate(sens["ranking"][:6])
            ]
            pdf.styled_table(
                ["Rank", "Reservoir Parameter", "Relative Importance", "Std. Reg. Coeff (SRC)"],
                s_rows,
                [18, 92, 36, 36],
                ["C", "L", "R", "R"],
                font_size=7.5,
            )

    # =========================================================================
    # PAGE 6: SUBSURFACE PHYSICS DIAGNOSTICS
    # =========================================================================
    img_phys = render_subsurface_physics_panel(physics, unit_system=unit_system)
    if img_phys:
        pdf.add_page()
        pdf.section_heading("06", "Subsurface Physics & Wellbore Diagnostics", "Buckley-Leverett displacement, Vogel IPR / Beggs-Brill VLP Nodal analysis, Standing PVT & Havlena-Odeh MBE")
        pdf.embed_png(
            img_phys,
            "Figure 5: Analytical Subsurface Verification Panel — Buckley-Leverett Welge Shock Front, Nodal IPR/VLP Operating Point, Black-Oil PVT (Bo/Rs), and Havlena-Odeh Material Balance.",
            est_height_mm=94.0,
        )

        bl = physics.get("buckley_leverett") or {}
        nod = physics.get("nodal") or {}
        pvt = physics.get("pvt") or {}
        dca = physics.get("dca") or {}
        mbe = physics.get("mbe") or {}
        phys_rows = [
            ["Buckley-Leverett Shock", f"Swf = {bl.get('sw_front', 'N/A')} | BT PV = {bl.get('pv_breakthrough', 'N/A')} | Mobility M = {bl.get('mobility_ratio', 'N/A')}"],
            ["Nodal Operating Point", f"Natural Flow = {nod.get('natural_flow', 'N/A')} | Q_op = {nod.get('operating_rate_sm3d', 'N/A')} sm3/d @ Pwf = {nod.get('operating_pwf_bar', 'N/A')} bar"],
            ["Black-Oil PVT", f"Pb = {pvt.get('pb_psia', 'N/A')} psia ({pvt.get('pb_bar', 'N/A')} bar) | Bo@Pb = {pvt.get('bo_at_pb', 'N/A')} | Rs@Pb = {pvt.get('rs_at_pb_scf_stb', 'N/A')} scf/stb"],
            ["Arps Decline Fit", f"Fitted = {dca.get('fitted', False)} | qi = {(dca.get('params') or {}).get('qi_sm3d', 'N/A')} sm3/d | Di = {(dca.get('params') or {}).get('di_per_yr', 'N/A')}/yr | b = {(dca.get('params') or {}).get('b_factor', 'N/A')}"],
            ["Havlena-Odeh MBE", f"Waterflood Drive = {float((mbe.get('drive_indices') or {}).get('waterflood_support', 0))*100:.0f}% | Depletion = {float((mbe.get('drive_indices') or {}).get('depletion_expansion', 0))*100:.0f}%"],
        ]
        pdf.styled_table(["Physics Module", "Key Analytical Outcomes"], phys_rows, [52, 130], ["L", "L"], font_size=7.6)

    # =========================================================================
    # PAGE 7: FDP SCENARIOS, INFILL WELLS, ECONOMICS & SPE-PRMS RISK
    # =========================================================================
    pdf.add_page()
    pdf.section_heading("07", "Field Development Scenarios, Infill Plan & Economics", "Equal-budget optimization benchmark, recommended well coordinates & re-simulated SPE-PRMS uncertainty")

    img_econ = render_economics_and_risk_panel(opt)
    if img_econ:
        pdf.embed_png(
            img_econ,
            "Figure 6: Field Development Plan Scenario Comparison (left) and Value Driver Sensitivity Tornado / SPE-PRMS Uncertainty Range (right).",
            est_height_mm=65.0,
        )

    # Scenario Comparison Table
    comp = opt.get("comparison") or []
    if comp:
        c_rows = [
            [
                str(c.get("scenario", "")),
                f"{c.get('total_wells', 0)} (+{c.get('new_wells', 0)})",
                f"${float(c.get('capex_mmusd', 0)):,.1f}M",
                f"{float(c.get('recovery_factor', 0))*100:.1f}%",
                f"${float(c.get('npv_mmusd', 0)):,.1f}M",
                f"{float(c.get('delta_npv_vs_base_mmusd', 0)):+.1f}M",
            ]
            for c in comp
        ]
        pdf.styled_table(
            ["Development Scenario", "Wells (+New)", "CAPEX", "Rec. Factor", "After-Tax NPV", "Delta vs Base"],
            c_rows,
            [56, 24, 24, 24, 28, 26],
            ["L", "C", "R", "R", "R", "R"],
            font_size=7.6,
        )

    # Recommended Infill Wells Table
    if rec_wells:
        w_rows = [
            [
                str(w.get("name", "")),
                str(w.get("type", "PRODUCER")),
                f"({int(w.get('i', 0))+1}, {int(w.get('j', 0))+1})",
                f"K={int(w.get('k1', 0))+1}-{int(w.get('k2', 2))+1}",
                f"{float(w.get('bhp_bar', 100.0)):.0f} bar",
                str(w.get("rationale", "High-So unswept compartment"))[:56],
            ]
            for w in rec_wells
        ]
        pdf.styled_table(
            ["Infill Well", "Type", "Grid (I, J)", "Perf Layers", "Target BHP", "Placement Rationale"],
            w_rows,
            [24, 24, 22, 22, 24, 66],
            ["L", "C", "C", "C", "R", "L"],
            font_size=7.5,
        )

    if audit:
        ci = audit.get("uplift_ci95_mmusd") or [0, 0]
        pdf.callout_box(
            "Equal-Budget Optimization Benchmark & Economic Audit (Generic Fiscal Model)",
            f"Guided Evals = {audit.get('guided_evals')} vs Random Baseline Evals = {audit.get('random_evals')} | "
            f"Random Mean NPV = ${audit.get('random_mean_npv_mmusd')}M +/- ${audit.get('random_std_npv_mmusd')}M | "
            f"95% CI Uplift vs Random = [{ci[0]:+.1f}, {ci[1]:+.1f}]M | "
            f"Base NFA NPV = ${base_econ.get('npv_mmusd', 'N/A')}M -> Optimal NPV = ${econ.get('npv_mmusd', 'N/A')}M | "
            f"P90 / P50 / P10 = ${unc.get('npv_p90_mmusd', 'N/A')}M / ${unc.get('npv_p50_mmusd', 'N/A')}M / ${unc.get('npv_p10_mmusd', 'N/A')}M "
            f"(N={unc.get('n_realizations', 500)} MC draws across {unc.get('n_reservoir_members', 1)} re-simulated reservoir members).",
            accent=C_NAVY,
        )

    # =========================================================================
    # PAGE 8: INDEPENDENT VERIFIER, ACTIVE ASSUMPTIONS & GOVERNANCE SIGN-OFF
    # =========================================================================
    pdf.add_page()
    pdf.section_heading("08", "Independent Verification, Active Assumptions & Governance Sign-Off", "Automated veto guardrails, input provenance & organizational decision sign-off")

    v_checks = verifier.get("checks") or []
    if v_checks:
        v_rows = [
            [
                str(c.get("name", "")),
                str(c.get("detail", ""))[:88],
                "PASS" if c.get("passed") else ("VETO" if c.get("veto") else "WARN"),
            ]
            for c in v_checks
        ]
        pdf.styled_table(
            ["Independent Verification Check", "Measured Diagnostic", "Verdict"],
            v_rows,
            [56, 102, 24],
            ["L", "L", "C"],
            font_size=7.5,
        )

    # Compact 2-Column Assumptions Table
    assumps = study.get("assumptions") or []
    if assumps:
        half = (len(assumps) + 1) // 2
        a_rows: list[list[str]] = []
        for idx in range(half):
            left = assumps[idx]
            right = assumps[idx + half] if (idx + half) < len(assumps) else None
            a_rows.append([
                str(left.get("label", left.get("key", ""))),
                f"{left.get('value')} {left.get('unit', '')}".strip(),
                str(right.get("label", right.get("key", ""))) if right else "",
                f"{right.get('value')} {right.get('unit', '')}".strip() if right else "",
            ])
        pdf.styled_table(
            ["Model Assumption", "Value", "Model Assumption", "Value"],
            a_rows,
            [56, 35, 56, 35],
            ["L", "R", "L", "R"],
            font_size=7.3,
        )

    # Engineering Caveat & Provenance Statement
    pdf.callout_box(
        "Engineering Caveat, Provenance & Reserve Booking Disclaimer",
        "All figures, 3D renders, history-match metrics, and economic cashflows in this report are computed directly by "
        "PetroFlow AI's deterministic physics, ES-MDA, surrogate optimization, and generic after-tax DCF engines from the "
        "uploaded dataset and listed assumptions above. Screening proxy recommendations should be confirmed in full-physics "
        "OPM Flow prior to Final Investment Decision (FID), and any FAILED or NO_HISTORY_DATA match status disqualifies "
        "forecasts from SPE-PRMS proved reserve booking.",
        accent=C_RED_FG if not verifier.get("all_passed", True) else C_GOLD,
    )

    # Organizational Sign-Off Table
    sign_rows = [
        ["Prepared By (Autonomous Engine)", f"PetroFlow AI v{__version__} (Seed=42, Reproducible Manifest v2.1)", generated_utc],
        ["Subsurface / Reservoir Review", "____________________________________________", "____ / ____ / 202_"],
        ["Drilling & Facilities Review", "____________________________________________", "____ / ____ / 202_"],
        ["Asset Manager / FID Approval", "____________________________________________", "____ / ____ / 202_"],
    ]
    pdf.styled_table(
        ["Organizational Role", "Name / Signature", "Date"],
        sign_rows,
        [56, 92, 34],
        ["L", "L", "C"],
        font_size=7.6,
    )

    return bytes(pdf.output())
