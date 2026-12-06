"""Unified Study Intake & QC Auditor.

Inspects every file uploaded to a study (ECLIPSE/OPM decks, Excel/CSV production data,
LAS well logs, PDF reports), classifies the study mode, checks completeness, emits
deterministic QC issues and missing-file gaps, and prepares explicit, reviewable
engineering assumptions.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from petroflow.core.provenance import Assumption
from petroflow.ingest.deck_parser import parse_deck
from petroflow.ingest.tabular_parser import parse_las_file, parse_pdf_file, parse_tabular_file


def default_assumptions(
    poro: float = 0.20,
    perm_md: float = 120.0,
    thickness_m: float = 25.0,
    init_press_bar: float = 280.0,
    swi: float = 0.22,
    oil_price_usd_bbl: float = 75.0,
) -> list[dict[str, Any]]:
    items = [
        Assumption(key="oil_price_usd_bbl", label="Brent / Crude Oil Price", value=oil_price_usd_bbl, unit="USD/bbl", group="economics", note="Base flat real price deck"),
        Assumption(key="gas_price_usd_mscf", label="Gas Realized Price", value=4.5, unit="USD/Mscf", group="economics"),
        Assumption(key="discount_rate", label="Discount Rate (WACC)", value=0.10, unit="fraction", group="economics", min=0.01, max=0.35),
        Assumption(key="royalty_rate", label="Royalty Rate", value=0.125, unit="fraction", group="economics", min=0.0, max=0.5),
        Assumption(key="tax_rate", label="Corporate / Petroleum Tax", value=0.30, unit="fraction", group="economics", min=0.0, max=0.85),
        Assumption(key="well_capex_mmusd", label="New Well Drilling & Completion CAPEX", value=12.0, unit="MMUSD/well", group="economics", min=0.5, max=200.0),
        Assumption(key="fixed_opex_mmusd_yr", label="Field Fixed OPEX", value=8.0, unit="MMUSD/yr", group="economics", min=0.0, max=500.0),
        Assumption(key="var_oil_opex_usd_bbl", label="Variable Oil OPEX", value=7.5, unit="USD/bbl", group="economics"),
        Assumption(key="var_water_opex_usd_bbl", label="Produced Water Handling OPEX", value=2.5, unit="USD/bbl", group="economics"),
        Assumption(key="water_inj_opex_usd_bbl", label="Water Injection OPEX", value=1.2, unit="USD/bbl", group="economics"),
        Assumption(key="porosity", label="Mean Reservoir Porosity", value=round(poro, 4), unit="fraction", group="rock", min=0.02, max=0.45),
        Assumption(key="permeability_md", label="Mean Horizontal Permeability", value=round(perm_md, 2), unit="mD", group="rock", min=0.01, max=10000.0),
        Assumption(key="thickness_m", label="Net Pay Thickness", value=round(thickness_m, 2), unit="m", group="reservoir", min=1.0, max=500.0),
        Assumption(key="init_pressure_bar", label="Initial Reservoir Pressure", value=round(init_press_bar, 1), unit="bar", group="reservoir", min=20.0, max=900.0),
        Assumption(key="swi", label="Connate Water Saturation (Swi)", value=round(swi, 3), unit="fraction", group="rock", min=0.05, max=0.6),
        Assumption(key="sor", label="Residual Oil Saturation (Sor)", value=0.22, unit="fraction", group="rock", min=0.05, max=0.5),
        Assumption(key="oil_visc_cp", label="Live Oil Viscosity", value=1.2, unit="cP", group="fluid", min=0.1, max=500.0),
        Assumption(key="water_visc_cp", label="Formation Water Viscosity", value=0.45, unit="cP", group="fluid", min=0.1, max=5.0),
        Assumption(key="bo_init", label="Oil Formation Volume Factor (Boi)", value=1.25, unit="rm3/sm3", group="fluid", min=1.0, max=2.5),
        Assumption(key="gor_sm3_sm3", label="Solution Gas-Oil Ratio (GOR)", value=120.0, unit="Sm3/Sm3", group="fluid", min=10.0, max=1500.0),
        Assumption(key="cgr_bbl_mmscf", label="Condensate Yield (CGR)", value=25.0, unit="bbl/MMscf", group="fluid", min=0.0, max=250.0),
        Assumption(key="min_bhp_bar", label="Minimum Producer BHP Limit", value=100.0, unit="bar", group="development", min=10.0, max=500.0),
        Assumption(key="max_inj_bhp_bar", label="Maximum Injector BHP Limit", value=380.0, unit="bar", group="development", min=50.0, max=900.0),
    ]
    return [a.model_dump() for a in items]


def audit_study_workspace(study_dir: Path, existing_assumptions: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """Scan ``study_dir/files`` and build the complete QC report + normalized ingested data."""
    files_root = study_dir / "files"
    files_root.mkdir(parents=True, exist_ok=True)

    all_files = [p for p in files_root.rglob("*") if p.is_file()]
    deck_files = [p for p in all_files if p.suffix.lower() == ".data"]
    tabular_files = [p for p in all_files if p.suffix.lower() in (".xlsx", ".xls", ".csv", ".tsv", ".json")]
    las_files = [p for p in all_files if p.suffix.lower() == ".las"]
    pdf_files = [p for p in all_files if p.suffix.lower() == ".pdf"]

    deck_info: dict[str, Any] | None = None
    production_info: dict[str, Any] | None = None
    las_infos: list[dict[str, Any]] = []
    pdf_infos: list[dict[str, Any]] = []
    issues: list[dict[str, Any]] = []
    missing_files: list[dict[str, Any]] = []

    if deck_files:
        # Pick the master .DATA deck containing RUNSPEC/SCHEDULE (not an include file like PERMVALUES.DATA)
        def _deck_score(p: Path) -> tuple[int, int]:
            head = p.read_text(encoding="utf-8", errors="replace")[:8000].upper()
            score = sum(1 for kw in ("RUNSPEC", "GRID", "PROPS", "SOLUTION", "SCHEDULE") if kw in head)
            return (score, p.stat().st_size)

        primary_deck = max(deck_files, key=_deck_score)
        deck_info = parse_deck(primary_deck, files_root)
        issues.extend(deck_info["issues"])
        missing_files.extend(deck_info["missing_files"])

    for tf in tabular_files:
        try:
            parsed = parse_tabular_file(tf)
            issues.extend(parsed.get("issues", []))
            if parsed["kind"] == "production_history" and (
                production_info is None or parsed["rows"] > production_info["rows"]
            ):
                production_info = parsed
        except Exception as exc:
            issues.append({
                "severity": "ERROR",
                "location": tf.name,
                "issue": f"Failed to parse tabular file: {exc}",
                "fix": "Ensure the file is a valid Excel/CSV/JSON workbook",
            })

    for lf in las_files:
        try:
            las_infos.append(parse_las_file(lf))
        except Exception as exc:
            issues.append({
                "severity": "WARN",
                "location": lf.name,
                "issue": f"Could not parse LAS well log: {exc}",
                "fix": "Check LAS 2.0 header formatting",
            })

    for pf in pdf_files:
        try:
            pdf_infos.append(parse_pdf_file(pf))
        except Exception as exc:
            issues.append({
                "severity": "WARN",
                "location": pf.name,
                "issue": f"Could not extract text from PDF: {exc}",
                "fix": "Upload a searchable PDF report",
            })

    # Determine data kind & completeness
    if deck_info and production_info:
        data_kind = "hybrid_deck_and_production"
    elif deck_info:
        data_kind = "eclipse_deck"
    elif production_info:
        data_kind = "production_spreadsheet"
    elif las_infos:
        data_kind = "well_logs_only"
    else:
        data_kind = "empty"
        issues.append({
            "severity": "ERROR",
            "location": "study",
            "issue": "No recognized reservoir deck (.DATA) or production dataset (.xlsx/.csv) found",
            "fix": "Upload an ECLIPSE/OPM .DATA/.zip archive or an Excel/CSV production workbook",
        })

    # Persist heavy normalized payloads inside study_dir/ingested.json
    ingested_payload = {
        "data_kind": data_kind,
        "deck": {k: v for k, v in deck_info.items() if k != "grid"} if deck_info else None,
        "deck_grid": deck_info["grid"] if deck_info else None,
        "production": production_info,
        "well_logs": las_infos,
        "pdf_reports": pdf_infos,
    }
    (study_dir / "ingested.json").write_text(json.dumps(ingested_payload, default=str), encoding="utf-8")

    # Derive informed assumptions from ingested data if none exist yet
    poro = 0.20
    perm = 120.0
    if deck_info and deck_info["grid"].get("poro_mean"):
        poro = float(deck_info["grid"]["poro_mean"])
    elif las_infos and any(x.get("porosity_mean") for x in las_infos):
        vals = [x["porosity_mean"] for x in las_infos if x.get("porosity_mean")]
        poro = float(sum(vals) / len(vals))
    if deck_info and deck_info["grid"].get("permx_mean"):
        perm = float(deck_info["grid"]["permx_mean"])
    init_p = 280.0
    if deck_info and deck_info.get("equil") and len(deck_info["equil"]) >= 2:
        p_fac = 0.06894757 if deck_info.get("unit_system") == "FIELD" else 1.0
        init_p = max(40.0, min(850.0, round(float(deck_info["equil"][1]) * p_fac, 1)))

    assumptions = existing_assumptions if existing_assumptions else default_assumptions(poro=poro, perm_md=perm, init_press_bar=init_p)

    has_blocking_errors = bool(missing_files) or any(i["severity"] == "ERROR" for i in issues)
    status = "AWAITING_DATA" if missing_files else ("BLOCKED" if has_blocking_errors else "READY")

    qc_summary = {
        "status": status,
        "data_kind": data_kind,
        "unit_system": deck_info["unit_system"] if deck_info else "METRIC",
        "is_complete": not has_blocking_errors,
        "error_count": sum(1 for i in issues if i["severity"] == "ERROR"),
        "warning_count": sum(1 for i in issues if i["severity"] == "WARN"),
        "missing_files": missing_files,
        "issues": issues,
        "sections": {
            s: (s in deck_info["sections_found"]) if deck_info else False
            for s in ("RUNSPEC", "GRID", "PROPS", "SOLUTION", "SCHEDULE")
        } if deck_info else None,
        "detected": {
            "deck_file": deck_info["deck_file"] if deck_info else None,
            "grid_dims": [deck_info["grid"]["nx"], deck_info["grid"]["ny"], deck_info["grid"]["nz"]] if deck_info else None,
            "deck_wells": len(deck_info["wells"]) if deck_info else 0,
            "production_rows": production_info["rows"] if production_info else 0,
            "production_wells": len(production_info["wells"]) if production_info else 0,
            "production_date_range": production_info["date_range"] if production_info else None,
            "well_logs": len(las_infos),
            "pdf_reports": len(pdf_infos),
        },
        "available_workflows": [
            w for w, ok in [
                ("reservoir_simulation", not has_blocking_errors and data_kind in ("eclipse_deck", "hybrid_deck_and_production", "production_spreadsheet")),
                ("production_forecast", production_info is not None or (deck_info is not None and not has_blocking_errors)),
                ("well_placement_fdp", not has_blocking_errors and data_kind != "empty"),
                ("history_match", production_info is not None),
            ] if ok
        ],
    }

    return {"qc": qc_summary, "assumptions": assumptions, "data_kind": data_kind, "status": status}
