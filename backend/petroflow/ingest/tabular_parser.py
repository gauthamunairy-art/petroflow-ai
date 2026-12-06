"""Universal Excel (.xlsx/.xls), CSV/TSV, JSON, LAS well-log, and PDF ingestion.

Safely parses arbitrary oil & gas spreadsheets (e.g. Equinor Volve production data,
custom operator Excel workbooks, well coordinate tables, reservoir property sheets)
into normalized canonical structures with explicit units and provenance.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import defusedxml
import numpy as np
import pandas as pd

# Harden stdlib xml parsers against XXE / billion-laughs before openpyxl uses them
defusedxml.defuse_stdlib()

from petroflow.core.units import BBL_M3, MSCF_M3, PRESSURE_TO_BAR, VOLUME_TO_SM3

# Column-name fuzzy matching rules for production / injection spreadsheets
COL_PATTERNS: dict[str, list[str]] = {
    "date": [r"^dateprd$", r"^date$", r"prod.*date", r"month", r"period", r"timestamp", r"^time$", r"^day"],
    "well": [r"npd_well_bore_name", r"well_?bore", r"^well(_name|_id)?$", r"uwi", r"api_?no", r"wellname"],
    "oil": [r"bore_oil_vol", r"^oil(_vol|_rate|_prod)?(_sm3|_bbl|_stb|_bopd|bopd|sm3)?$", r"fopr", r"wopr", r"oil_bbl", r"oil_stb", r"qo"],
    "water": [r"bore_wat_vol", r"^wat(er)?(_vol|_rate|_prod)?(_sm3|_bbl|_stb|_bwpd|bwpd|sm3)?$", r"fwpr", r"wwpr", r"qw"],
    "gas": [r"bore_gas_vol", r"^gas(_vol|_rate|_prod)?(_sm3|_mscf|_mcf|mscf|sm3)?$", r"fgpr", r"wgpr", r"qg"],
    "water_inj": [r"bore_wi_vol", r"wat.*inj", r"winj", r"fwir", r"wwir", r"inj_wat"],
    "gas_inj": [r"bore_gi_vol", r"gas.*inj", r"ginj", r"fgir", r"wgir"],
    "bhp": [r"avg_downhole_pressure", r"^bhp$", r"bottom.*hole.*press", r"pwf", r"wbhp", r"res.*press"],
    "whp": [r"avg_whp_p", r"^whp$", r"wellhead.*press", r"thp"],
    "hours": [r"on_stream_hrs", r"hours", r"uptime", r"days_on"],
    "well_type": [r"well_type", r"flow_kind", r"^type$"],
    "x": [r"^x$", r"easting", r"coord_x", r"utm_x", r"surface_x", r"^i$"],
    "y": [r"^y$", r"northing", r"coord_y", r"utm_y", r"surface_y", r"^j$"],
    "z": [r"^z$", r"tvd", r"depth", r"top_depth", r"^k$"],
}


def _match_column(columns: list[str], role: str) -> str | None:
    patterns = COL_PATTERNS[role]
    lower_map = {c: re.sub(r"\s+", "_", str(c).strip().lower()) for c in columns}
    for pat in patterns:
        rx = re.compile(pat, re.IGNORECASE)
        for orig, norm in lower_map.items():
            if rx.search(norm):
                return orig
    return None


def _infer_volume_factor(col_name: str, is_gas: bool = False) -> tuple[float, str]:
    low = col_name.lower()
    for unit_key, factor in VOLUME_TO_SM3.items():
        if re.search(rf"(\b|_|\(){unit_key}(\b|_|\)|/)", low):
            return factor, unit_key
    if "bopd" in low or "bwpd" in low or "stb" in low or "bbl" in low:
        return BBL_M3, "bbl"
    if is_gas and ("mscf" in low or "mcf" in low):
        return MSCF_M3, "mscf"
    # Equinor Volve columns (BORE_OIL_VOL etc.) are in Sm3
    return 1.0, "sm3"


def _infer_pressure_factor(col_name: str) -> tuple[float, str]:
    low = col_name.lower()
    for unit_key, factor in PRESSURE_TO_BAR.items():
        if re.search(rf"(\b|_|\(){unit_key}(\b|_|\))", low):
            return factor, unit_key
    return 1.0, "bar"


def _read_dataframe(path: Path) -> tuple[pd.DataFrame, list[str]]:
    ext = path.suffix.lower()
    sheet_names: list[str] = []
    if ext in (".xlsx", ".xls"):
        engine = "openpyxl" if ext == ".xlsx" else "xlrd"
        with pd.ExcelFile(path, engine=engine) as xl:
            sheet_names = list(xl.sheet_names)
            # Prefer sheet with "daily", "monthly", "prod" or the largest sheet
            best_sheet = sheet_names[0]
            for s in sheet_names:
                if any(k in s.lower() for k in ("daily", "monthly", "prod", "history", "well")):
                    best_sheet = s
                    break
            df = xl.parse(best_sheet)
        return df, sheet_names
    if ext == ".tsv":
        return pd.read_csv(path, sep="\t", low_memory=False), []
    if ext == ".csv":
        return pd.read_csv(path, low_memory=False), []
    if ext == ".json":
        data = json.loads(path.read_text(encoding="utf-8", errors="replace"))
        if isinstance(data, list):
            return pd.DataFrame(data), []
        if isinstance(data, dict):
            for k in ("records", "data", "production", "wells", "rows"):
                if isinstance(data.get(k), list):
                    return pd.DataFrame(data[k]), []
            return pd.DataFrame([data]), []
    return pd.DataFrame(), []


def parse_tabular_file(path: Path) -> dict[str, Any]:
    """Parse an Excel, CSV, TSV, or JSON file and extract production history, wells, or reservoir props."""
    df, sheets = _read_dataframe(path)
    if df.empty:
        return {"file": path.name, "kind": "empty", "rows": 0, "columns": [], "issues": [{
            "severity": "WARN",
            "location": path.name,
            "issue": "Uploaded table has 0 rows",
            "fix": "Ensure the spreadsheet contains a header row and data rows",
        }]}

    cols = [str(c) for c in df.columns]
    mapping = {role: _match_column(cols, role) for role in COL_PATTERNS}

    # Case 1: Production / Injection time-series table
    if mapping["date"] and (mapping["oil"] or mapping["gas"] or mapping["water"] or mapping["water_inj"]):
        date_col = mapping["date"]
        well_col = mapping["well"]
        oil_col = mapping["oil"]
        wat_col = mapping["water"]
        gas_col = mapping["gas"]
        winj_col = mapping["water_inj"]
        bhp_col = mapping["bhp"]
        hrs_col = mapping["hours"]

        oil_fac, oil_u = _infer_volume_factor(oil_col, False) if oil_col else (1.0, "sm3")
        wat_fac, wat_u = _infer_volume_factor(wat_col, False) if wat_col else (1.0, "sm3")
        gas_fac, gas_u = _infer_volume_factor(gas_col, True) if gas_col else (1.0, "sm3")
        winj_fac, _ = _infer_volume_factor(winj_col, False) if winj_col else (1.0, "sm3")
        bhp_fac, bhp_u = _infer_pressure_factor(bhp_col) if bhp_col else (1.0, "bar")

        work = pd.DataFrame()
        work["date"] = pd.to_datetime(df[date_col], errors="coerce")
        work = work.dropna(subset=["date"]).copy()
        idx = work.index
        work["well"] = df.loc[idx, well_col].astype(str).str.strip() if well_col else "FIELD"
        work["oil"] = pd.to_numeric(df.loc[idx, oil_col], errors="coerce").fillna(0.0).clip(lower=0.0) * oil_fac if oil_col else 0.0
        work["water"] = pd.to_numeric(df.loc[idx, wat_col], errors="coerce").fillna(0.0).clip(lower=0.0) * wat_fac if wat_col else 0.0
        work["gas"] = pd.to_numeric(df.loc[idx, gas_col], errors="coerce").fillna(0.0).clip(lower=0.0) * gas_fac if gas_col else 0.0
        work["water_inj"] = pd.to_numeric(df.loc[idx, winj_col], errors="coerce").fillna(0.0).clip(lower=0.0) * winj_fac if winj_col else 0.0
        work["bhp"] = pd.to_numeric(df.loc[idx, bhp_col], errors="coerce") * bhp_fac if bhp_col else np.nan
        work.loc[work["bhp"] <= 0, "bhp"] = np.nan
        work["hours"] = pd.to_numeric(df.loc[idx, hrs_col], errors="coerce").fillna(24.0) if hrs_col else 24.0

        # Detect whether rows are daily or monthly by median date delta per well
        sample_dates = work.groupby("well")["date"].apply(lambda s: s.sort_values().diff().dt.days.median())
        median_step_days = float(sample_dates.dropna().median()) if not sample_dates.dropna().empty else 30.0
        cadence = "daily" if median_step_days <= 5.0 else "monthly"

        # Aggregate monthly per well AND field-wide for fast, clean analytics & charting
        work["month"] = work["date"].dt.to_period("M").dt.to_timestamp()
        monthly_well = (
            work.groupby(["well", "month"], as_index=False)
            .agg(
                oil=("oil", "sum"),
                water=("water", "sum"),
                gas=("gas", "sum"),
                water_inj=("water_inj", "sum"),
                bhp=("bhp", "mean"),
                days=("date", "nunique"),
            )
            .sort_values(["well", "month"])
        )
        # Convert monthly volumes to average calendar-day rates (sm3/d)
        days_in_m = monthly_well["month"].dt.days_in_month.astype(float)
        monthly_well["oil_rate"] = monthly_well["oil"] / days_in_m
        monthly_well["water_rate"] = monthly_well["water"] / days_in_m
        monthly_well["gas_rate"] = monthly_well["gas"] / days_in_m
        monthly_well["water_inj_rate"] = monthly_well["water_inj"] / days_in_m

        field_m = (
            monthly_well.groupby("month", as_index=False)
            .agg(
                oil_vol=("oil", "sum"),
                water_vol=("water", "sum"),
                gas_vol=("gas", "sum"),
                water_inj_vol=("water_inj", "sum"),
                oil_rate=("oil_rate", "sum"),
                water_rate=("water_rate", "sum"),
                gas_rate=("gas_rate", "sum"),
                water_inj_rate=("water_inj_rate", "sum"),
                bhp=("bhp", "mean"),
            )
            .sort_values("month")
        )
        t0 = field_m["month"].iloc[0]
        field_m["days"] = (field_m["month"] - t0).dt.days.astype(float)
        field_m["cum_oil"] = field_m["oil_vol"].cumsum()
        field_m["cum_water"] = field_m["water_vol"].cumsum()
        field_m["cum_gas"] = field_m["gas_vol"].cumsum()
        field_m["cum_water_inj"] = field_m["water_inj_vol"].cumsum()
        liq = field_m["oil_rate"] + field_m["water_rate"]
        field_m["water_cut"] = np.where(liq > 1e-6, field_m["water_rate"] / liq, 0.0)
        field_m["gor"] = np.where(field_m["oil_rate"] > 1e-6, field_m["gas_rate"] / field_m["oil_rate"], 0.0)

        wells_summary: list[dict[str, Any]] = []
        well_series: dict[str, dict[str, list[Any]]] = {}
        for wname, grp in monthly_well.groupby("well"):
            tot_oil = float(grp["oil"].sum())
            tot_wat = float(grp["water"].sum())
            tot_winj = float(grp["water_inj"].sum())
            wtype = "INJECTOR" if (tot_winj > tot_oil and tot_winj > 0) else "PRODUCER"
            peak_oil = float(grp["oil_rate"].max()) if not grp.empty else 0.0
            last_oil = float(grp["oil_rate"].iloc[-1]) if not grp.empty else 0.0
            avg_bhp = float(grp["bhp"].dropna().mean()) if grp["bhp"].notna().any() else None
            wells_summary.append({
                "name": str(wname),
                "type": wtype,
                "cum_oil_sm3": round(tot_oil, 2),
                "cum_water_sm3": round(tot_wat, 2),
                "cum_water_inj_sm3": round(tot_winj, 2),
                "peak_oil_rate_sm3d": round(peak_oil, 2),
                "last_oil_rate_sm3d": round(last_oil, 2),
                "avg_bhp_bar": round(avg_bhp, 2) if avg_bhp is not None else None,
                "months_active": int(len(grp)),
            })
            well_series[str(wname)] = {
                "dates": [d.strftime("%Y-%m-%d") for d in grp["month"]],
                "days": [float((d - t0).days) for d in grp["month"]],
                "oil_rate": [round(float(x), 3) for x in grp["oil_rate"]],
                "water_rate": [round(float(x), 3) for x in grp["water_rate"]],
                "gas_rate": [round(float(x), 3) for x in grp["gas_rate"]],
                "water_inj_rate": [round(float(x), 3) for x in grp["water_inj_rate"]],
                "bhp": [round(float(x), 2) if pd.notna(x) else None for x in grp["bhp"]],
            }

        return {
            "file": path.name,
            "kind": "production_history",
            "sheets": sheets,
            "rows": int(len(work)),
            "cadence": cadence,
            "columns": cols,
            "mapped_columns": {k: v for k, v in mapping.items() if v},
            "inferred_units": {"oil": oil_u, "water": wat_u, "gas": gas_u, "bhp": bhp_u, "canonical": "sm3 / sm3/d / bar"},
            "date_range": [
                field_m["month"].iloc[0].strftime("%Y-%m-%d"),
                field_m["month"].iloc[-1].strftime("%Y-%m-%d"),
            ],
            "wells": wells_summary,
            "well_series": well_series,
            "field_monthly": {
                "dates": [d.strftime("%Y-%m-%d") for d in field_m["month"]],
                "days": [float(x) for x in field_m["days"]],
                "oil_rate": [round(float(x), 3) for x in field_m["oil_rate"]],
                "water_rate": [round(float(x), 3) for x in field_m["water_rate"]],
                "gas_rate": [round(float(x), 3) for x in field_m["gas_rate"]],
                "water_inj_rate": [round(float(x), 3) for x in field_m["water_inj_rate"]],
                "water_cut": [round(float(x), 4) for x in field_m["water_cut"]],
                "gor": [round(float(x), 2) for x in field_m["gor"]],
                "bhp": [round(float(x), 2) if pd.notna(x) else None for x in field_m["bhp"]],
                "cum_oil": [round(float(x), 2) for x in field_m["cum_oil"]],
                "cum_water": [round(float(x), 2) for x in field_m["cum_water"]],
                "cum_water_inj": [round(float(x), 2) for x in field_m["cum_water_inj"]],
            },
            "issues": [],
        }

    # Case 2: Well coordinates / reservoir parameters table
    return {
        "file": path.name,
        "kind": "property_table",
        "sheets": sheets,
        "rows": int(len(df)),
        "columns": cols,
        "preview": df.head(20).replace({np.nan: None}).to_dict(orient="records"),
        "issues": [],
    }


def parse_las_file(path: Path) -> dict[str, Any]:
    """Parse a LAS well-log file using lasio and extract petrophysical summary."""
    import lasio

    las = lasio.read(str(path))
    curves = [c.mnemonic for c in las.curves]
    df = las.df().replace(-999.25, np.nan)

    def _first_curve(names: tuple[str, ...]) -> str | None:
        for n in names:
            for c in curves:
                if c.upper() == n or c.upper().startswith(n):
                    return c
        return None

    gr_c = _first_curve(("GR", "GAMMA", "SGR"))
    nphi_c = _first_curve(("NPHI", "PHIT", "PHIE", "POR", "TNPH"))
    rhob_c = _first_curve(("RHOB", "RHOZ", "DEN"))

    poro_mean: float | None = None
    if nphi_c and df[nphi_c].notna().any():
        vals = df[nphi_c].dropna()
        if vals.median() > 1.0:
            vals = vals / 100.0
        vals = vals[(vals > 0.01) & (vals < 0.45)]
        if len(vals):
            poro_mean = float(vals.mean())
    elif rhob_c and df[rhob_c].notna().any():
        rho = df[rhob_c].dropna()
        phi = (2.65 - rho) / (2.65 - 1.0)
        phi = phi[(phi > 0.01) & (phi < 0.45)]
        if len(phi):
            poro_mean = float(phi.mean())

    ntg: float | None = None
    if gr_c and df[gr_c].notna().any():
        gr = df[gr_c].dropna()
        ntg = float((gr < 75.0).mean())

    well_name = str(las.well.WELL.value).strip() if "WELL" in las.well else path.stem
    depth_min = float(df.index.min()) if len(df) else 0.0
    depth_max = float(df.index.max()) if len(df) else 0.0

    return {
        "file": path.name,
        "kind": "well_log_las",
        "well_name": well_name,
        "curves": curves,
        "samples": int(len(df)),
        "depth_range": [round(depth_min, 2), round(depth_max, 2)],
        "porosity_mean": round(poro_mean, 4) if poro_mean is not None else None,
        "net_to_gross": round(ntg, 4) if ntg is not None else None,
        "issues": [],
    }


def parse_pdf_file(path: Path) -> dict[str, Any]:
    """Extract text safely from an uploaded PDF report (untrusted data only)."""
    from pypdf import PdfReader

    reader = PdfReader(str(path))
    pages = []
    for idx, page in enumerate(reader.pages[:30]):
        txt = (page.extract_text() or "").strip()
        if txt:
            pages.append({"page": idx + 1, "text": txt[:4000]})
    return {
        "file": path.name,
        "kind": "pdf_report",
        "page_count": len(reader.pages),
        "extracted_pages": len(pages),
        "pages": pages,
        "issues": [],
    }
