"""Deterministic ECLIPSE / OPM .DATA / .INC / .GRDECL parser, INCLUDE walker, and QC auditor.

Security:
- Rejects PYACTION / external command execution keywords.
- Confines every INCLUDE path strictly inside the study sandbox (no .., no absolute paths, no symlinks).
- Handles two-line INCLUDE records, comments (--), repeat syntax (N*val), and FIELD/METRIC/LAB units.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import numpy as np

from petroflow.core.provenance import PetroFlowError
from petroflow.core.security import confine_path

SECTIONS = ("RUNSPEC", "GRID", "EDIT", "PROPS", "REGIONS", "SOLUTION", "SUMMARY", "SCHEDULE")
FORBIDDEN_KEYWORDS = {"PYACTION", "EXTRAPMS"}
REQUIRED_SECTIONS = ("RUNSPEC", "GRID", "PROPS", "SOLUTION", "SCHEDULE")
REPEAT_RE = re.compile(r"^(\d+)\*(.+)$")


def strip_comment(line: str) -> str:
    idx = line.find("--")
    return line[:idx] if idx >= 0 else line


def expand_numeric_tokens(tokens: list[str], max_items: int = 500_000) -> list[float]:
    out: list[float] = []
    for tok in tokens:
        t = tok.strip().strip("'\"")
        if not t or t == "/":
            break
        m = REPEAT_RE.match(t)
        if m:
            cnt = min(int(m.group(1)), max_items - len(out))
            val = float(m.group(2).replace("D", "E").replace("d", "e"))
            out.extend([val] * max(0, cnt))
        else:
            try:
                out.append(float(t.replace("D", "E").replace("d", "e")))
            except ValueError:
                pass
        if len(out) >= max_items:
            break
    return out


def _read_records_after_keyword(lines: list[str], start_idx: int) -> tuple[list[list[str]], int]:
    """Read slash-terminated records until an empty slash record or next keyword."""
    records: list[list[str]] = []
    cur: list[str] = []
    i = start_idx
    while i < len(lines):
        raw = strip_comment(lines[i]).strip()
        i += 1
        if not raw:
            continue
        if raw == "/":
            if cur:
                records.append(cur)
                cur = []
            else:
                break
            continue
        # Stop if this looks like a new uppercase ECLIPSE keyword and we aren't mid-record
        if not cur and re.match(r"^[A-Z][A-Z0-9_]{1,15}$", raw) and raw not in ("YES", "NO", "OPEN", "SHUT", "STOP", "OIL", "GAS", "WATER", "RATE", "BHP", "ORAT", "WRAT", "GRAT", "LRAT", "RESV"):
            i -= 1
            break
        parts = re.findall(r"'[^']*'|\"[^\"]*\"|/|[^\s]+", raw)
        for p in parts:
            if p == "/":
                if cur:
                    records.append(cur)
                    cur = []
                else:
                    return records, i
            else:
                cur.append(p.strip("'\""))
    if cur:
        records.append(cur)
    return records, i


def _read_single_array(lines: list[str], start_idx: int, max_items: int = 500_000) -> tuple[list[float], int]:
    tokens: list[str] = []
    i = start_idx
    while i < len(lines):
        raw = strip_comment(lines[i]).strip()
        i += 1
        if not raw:
            continue
        parts = raw.split()
        done = False
        for p in parts:
            if p == "/" or p.endswith("/"):
                if p != "/":
                    tokens.append(p[:-1])
                done = True
                break
            tokens.append(p)
        if done:
            break
    return expand_numeric_tokens(tokens, max_items=max_items), i


def parse_deck(deck_path: Path, sandbox_root: Path) -> dict[str, Any]:
    """Parse a .DATA deck and recursively walk all INCLUDE files inside sandbox_root."""
    deck_path = deck_path.resolve()
    sandbox_root = sandbox_root.resolve()

    issues: list[dict[str, Any]] = []
    missing_files: list[dict[str, Any]] = []
    included_files: list[str] = []
    sections_found: set[str] = set()
    keywords_found: set[str] = set()
    unit_system = "FIELD"  # ECLIPSE default if unspecified
    explicit_unit = False

    dims: list[int] | None = None
    arrays: dict[str, list[float]] = {}
    wells: dict[str, dict[str, Any]] = {}
    compdat: list[dict[str, Any]] = []
    wconprod: list[dict[str, Any]] = []
    wconinje: list[dict[str, Any]] = []
    equil: list[float] | None = None
    density: list[float] | None = None
    coord_raw: list[float] | None = None
    zcorn_raw: list[float] | None = None
    swof_tables: list[list[list[float]]] = []
    swof_rows: list[list[float]] = []
    deck_faults: dict[str, dict[str, Any]] = {}
    tstep_days_total: float = 0.0

    visited: set[Path] = set()

    def walk_file(fpath: Path, depth: int = 0) -> None:
        nonlocal unit_system, explicit_unit, dims, equil, density, coord_raw, zcorn_raw, tstep_days_total
        if depth > 12:
            issues.append({
                "severity": "ERROR",
                "location": f"{fpath.name}:1",
                "issue": "Maximum INCLUDE nesting depth (12) exceeded",
                "fix": "Check for circular INCLUDE statements",
            })
            return
        if fpath in visited:
            return
        visited.add(fpath)

        rel_name = fpath.name
        try:
            rel_name = str(fpath.relative_to(sandbox_root)).replace("\\", "/")
        except ValueError:
            pass
        included_files.append(rel_name)

        text = fpath.read_text(encoding="utf-8", errors="replace")
        lines = text.splitlines()
        i = 0
        while i < len(lines):
            line_no = i + 1
            raw = strip_comment(lines[i]).strip()
            i += 1
            if not raw:
                continue

            kw = raw.split()[0].upper()
            if kw in FORBIDDEN_KEYWORDS:
                issues.append({
                    "severity": "ERROR",
                    "location": f"{rel_name}:{line_no}",
                    "issue": f"Forbidden executable keyword '{kw}' rejected for security",
                    "fix": f"Remove {kw} from the simulation deck",
                })
                continue

            if kw in SECTIONS:
                sections_found.add(kw)
                keywords_found.add(kw)
                continue

            if kw in ("METRIC", "FIELD", "LAB", "PVT-M"):
                unit_system = kw
                explicit_unit = True
                keywords_found.add(kw)
                continue

            if kw == "INCLUDE":
                # Could be same-line or next-line: INCLUDE \n 'path/to/file.inc' /
                target_str = ""
                rest = raw[len("INCLUDE"):].strip()
                if rest:
                    m = re.search(r"'([^']+)'|\"([^\"]+)\"|([^\s/]+)", rest)
                    if m:
                        target_str = m.group(1) or m.group(2) or m.group(3)
                else:
                    while i < len(lines):
                        nxt = strip_comment(lines[i]).strip()
                        i += 1
                        if not nxt:
                            continue
                        m = re.search(r"'([^']+)'|\"([^\"]+)\"|([^\s/]+)", nxt)
                        if m:
                            target_str = m.group(1) or m.group(2) or m.group(3)
                        break

                if target_str:
                    # Resolve relative to current file's directory, confined to sandbox_root
                    rel_dir = fpath.parent
                    try:
                        rel_prefix = rel_dir.relative_to(sandbox_root)
                    except ValueError:
                        rel_prefix = Path(".")
                    try:
                        inc_path = confine_path(sandbox_root, rel_prefix / target_str)
                    except PetroFlowError as exc:
                        issues.append({
                            "severity": "ERROR",
                            "location": f"{rel_name}:{line_no}",
                            "issue": f"Unsafe INCLUDE path '{target_str}': {exc}",
                            "fix": "Use a relative path inside the uploaded study archive",
                        })
                        continue

                    if not inc_path.exists():
                        # Fallback: search by filename anywhere inside sandbox_root (common when users flatten zip)
                        matches = list(sandbox_root.rglob(Path(target_str).name))
                        if matches:
                            inc_path = matches[0]
                        else:
                            missing_files.append({
                                "filename": target_str,
                                "referenced_at": f"{rel_name}:{line_no}",
                                "reason": f"Referenced via INCLUDE in {rel_name}:{line_no}",
                            })
                            issues.append({
                                "severity": "ERROR",
                                "location": f"{rel_name}:{line_no}",
                                "issue": f"Missing INCLUDE file: {target_str}",
                                "fix": f"Upload {Path(target_str).name} in the Missing-File Gap Checklist",
                            })
                            continue
                    walk_file(inc_path, depth + 1)
                continue

            if kw in ("DIMENS", "SPECGRID"):
                keywords_found.add(kw)
                vals, i = _read_single_array(lines, i, max_items=10)
                if len(vals) >= 3:
                    dims = [int(vals[0]), int(vals[1]), int(vals[2])]
                continue

            if kw in ("DX", "DY", "DZ", "DXV", "DYV", "DZV", "TOPS", "PORO", "PERMX", "PERMY", "PERMZ", "NTG", "ACTNUM"):
                keywords_found.add(kw)
                vals, i = _read_single_array(lines, i, max_items=300_000)
                if vals:
                    arrays[kw] = vals
                continue

            if kw == "COORD":
                keywords_found.add(kw)
                vals, i = _read_single_array(lines, i, max_items=250_000)
                if vals:
                    coord_raw = vals
                continue

            if kw == "ZCORN":
                keywords_found.add(kw)
                vals, i = _read_single_array(lines, i, max_items=1_500_000)
                if vals:
                    zcorn_raw = vals
                continue

            if kw == "EQUIL":
                keywords_found.add(kw)
                vals, i = _read_single_array(lines, i, max_items=20)
                if vals:
                    equil = vals
                continue

            if kw == "DENSITY":
                keywords_found.add(kw)
                vals, i = _read_single_array(lines, i, max_items=10)
                if vals:
                    density = vals
                continue

            if kw == "SWOF":
                keywords_found.add(kw)
                recs, i = _read_records_after_keyword(lines, i)
                for rec in recs:
                    nums = expand_numeric_tokens(rec, max_items=1000)
                    tbl = [nums[k : k + 4] for k in range(0, len(nums) - 3, 4)]
                    if tbl:
                        swof_tables.append(tbl)
                        if not swof_rows:
                            swof_rows.extend(tbl)
                continue

            if kw == "WELSPECS":
                keywords_found.add(kw)
                recs, i = _read_records_after_keyword(lines, i)
                for rec in recs:
                    if len(rec) >= 4:
                        wname = rec[0]
                        try:
                            wi = int(float(rec[2]))
                            wj = int(float(rec[3]))
                        except ValueError:
                            wi, wj = 1, 1
                        phase = rec[5] if len(rec) > 5 else "OIL"
                        wells[wname] = {
                            "name": wname,
                            "group": rec[1],
                            "i": wi,
                            "j": wj,
                            "phase": phase,
                            "type": "INJECTOR" if phase.upper() in ("WATER", "GAS") and "I" in wname.upper() else "PRODUCER",
                        }
                continue

            if kw == "COMPDAT":
                keywords_found.add(kw)
                recs, i = _read_records_after_keyword(lines, i)
                for rec in recs:
                    if len(rec) >= 5:
                        try:
                            rw_val = None
                            if len(rec) >= 9 and rec[8] not in ("1*", "*"):
                                try:
                                    diam = float(rec[8])
                                    if diam > 0:
                                        rw_val = diam * 0.5
                                except ValueError:
                                    pass
                            compdat.append({
                                "well": rec[0],
                                "i": int(float(rec[1])) if rec[1] != "1*" else wells.get(rec[0], {}).get("i", 1),
                                "j": int(float(rec[2])) if rec[2] != "1*" else wells.get(rec[0], {}).get("j", 1),
                                "k1": int(float(rec[3])),
                                "k2": int(float(rec[4])),
                                "status": rec[5] if len(rec) > 5 else "OPEN",
                                "rw_raw": rw_val,
                            })
                        except ValueError:
                            pass
                continue

            if kw == "FAULTS":
                keywords_found.add(kw)
                recs, i = _read_records_after_keyword(lines, i)
                for rec in recs:
                    if len(rec) >= 7:
                        fname = rec[0].strip("'\"")
                        try:
                            i1, i2 = int(float(rec[1])), int(float(rec[2]))
                            j1, j2 = int(float(rec[3])), int(float(rec[4]))
                            k1, k2 = int(float(rec[5])), int(float(rec[6]))
                            face = rec[7].strip("'\"") if len(rec) > 7 else "X"
                            if fname not in deck_faults:
                                deck_faults[fname] = {
                                    "name": fname,
                                    "i1": i1, "i2": i2, "j1": j1, "j2": j2, "k1": k1, "k2": k2,
                                    "face": face, "segment_count": 1, "source": "deck_FAULTS",
                                }
                            else:
                                df = deck_faults[fname]
                                df["i1"] = min(df["i1"], i1); df["i2"] = max(df["i2"], i2)
                                df["j1"] = min(df["j1"], j1); df["j2"] = max(df["j2"], j2)
                                df["k1"] = min(df["k1"], k1); df["k2"] = max(df["k2"], k2)
                                df["segment_count"] += 1
                        except ValueError:
                            pass
                continue

            if kw == "TSTEP":
                keywords_found.add(kw)
                vals, i = _read_single_array(lines, i, max_items=5000)
                if vals:
                    tstep_days_total += float(sum(v for v in vals if v > 0))
                continue

            if kw == "WCONPROD":
                keywords_found.add(kw)
                recs, i = _read_records_after_keyword(lines, i)
                for rec in recs:
                    if len(rec) >= 3:
                        wname = rec[0]
                        if wname in wells:
                            wells[wname]["type"] = "PRODUCER"
                        wconprod.append({"well": wname, "status": rec[1], "control": rec[2], "raw": rec})
                continue

            if kw == "WCONINJE":
                keywords_found.add(kw)
                recs, i = _read_records_after_keyword(lines, i)
                for rec in recs:
                    if len(rec) >= 4:
                        wname = rec[0]
                        if wname in wells:
                            wells[wname]["type"] = "INJECTOR"
                            wells[wname]["fluid"] = rec[1]
                        wconinje.append({"well": wname, "fluid": rec[1], "status": rec[2], "control": rec[3], "raw": rec})
                continue

            if re.match(r"^[A-Z][A-Z0-9_]{2,15}$", kw):
                keywords_found.add(kw)

    walk_file(deck_path)

    # Deterministic QC checks
    for sec in REQUIRED_SECTIONS:
        if sec not in sections_found:
            issues.append({
                "severity": "ERROR",
                "location": f"{deck_path.name}:1",
                "issue": f"Required ECLIPSE section '{sec}' not found",
                "fix": f"Add a valid {sec} section or upload the missing section file",
            })

    if not explicit_unit:
        issues.append({
            "severity": "WARN",
            "location": f"{deck_path.name}:1",
            "issue": "No explicit unit system keyword (METRIC/FIELD/LAB) found; defaulting to FIELD",
            "fix": "Specify METRIC or FIELD in RUNSPEC",
        })

    if not dims:
        issues.append({
            "severity": "ERROR",
            "location": f"{deck_path.name}:1",
            "issue": "Grid dimensions (DIMENS or SPECGRID) not found",
            "fix": "Define DIMENS NX NY NZ / in RUNSPEC",
        })

    poro = arrays.get("PORO")
    if poro:
        p_arr = np.asarray(poro, dtype=float)
        if np.any(p_arr < 0) or np.any(p_arr > 1.0):
            issues.append({
                "severity": "ERROR",
                "location": "PORO",
                "issue": f"Porosity values outside [0, 1] (min={p_arr.min():.3f}, max={p_arr.max():.3f})",
                "fix": "Verify porosity is fractional [0-1], not percentage",
            })

    permx = arrays.get("PERMX")
    if permx:
        k_arr = np.asarray(permx, dtype=float)
        if np.any(k_arr < 0):
            issues.append({
                "severity": "ERROR",
                "location": "PERMX",
                "issue": f"Negative permeability detected (min={k_arr.min():.3f})",
                "fix": "Ensure all PERMX entries are >= 0",
            })

    for tbl_idx, tbl in enumerate(swof_tables, start=1):
        sws = [r[0] for r in tbl]
        if any(sws[i] > sws[i + 1] for i in range(len(sws) - 1)):
            issues.append({
                "severity": "ERROR",
                "location": f"SWOF (region {tbl_idx})",
                "issue": "SWOF water saturation column is not monotonically increasing",
                "fix": "Sort SWOF table by strictly increasing Sw",
            })
            break

    has_errors = any(it["severity"] == "ERROR" for it in issues)
    nx, ny, nz = dims if dims else (0, 0, 0)
    total_cells = nx * ny * nz

    # Extract true corner-point geometry (dx, dy, dz, top depth, real 2D top surface, and EQUIL oil-zone mask)
    cp_dx: float | None = None
    cp_dy: float | None = None
    cp_dz: float | None = None
    cp_top_depth: float | None = None
    cp_top_surface_2d: list[list[float]] | None = None
    cp_oil_mask: list[float] | None = None
    if nx > 0 and ny > 0 and nz > 0:
        try:
            need_coord = (nx + 1) * (ny + 1) * 6
            if coord_raw and len(coord_raw) >= need_coord:
                p = np.asarray(coord_raw[:need_coord], dtype=float).reshape((ny + 1, nx + 1, 6))
                dx_p = np.hypot(np.diff(p[:, :, 0], axis=1), np.diff(p[:, :, 1], axis=1))
                dy_p = np.hypot(np.diff(p[:, :, 0], axis=0), np.diff(p[:, :, 1], axis=0))
                if dx_p.size and float(np.mean(dx_p)) > 0.1:
                    cp_dx = float(np.mean(dx_p))
                if dy_p.size and float(np.mean(dy_p)) > 0.1:
                    cp_dy = float(np.mean(dy_p))
                cp_top_depth = float(np.mean(p[:, :, 2]))

            need_zcorn = 8 * nx * ny * nz
            if zcorn_raw and len(zcorn_raw) >= need_zcorn:
                za = np.asarray(zcorn_raw[:need_zcorn], dtype=float).reshape((2 * nz, 2 * ny, 2 * nx))
                z_mid = 0.5 * (za[1::2, :, :] + za[0::2, :, :]).reshape((nz, ny, 2, nx, 2)).mean(axis=(2, 4))
                dz_cell = np.abs(za[1::2, :, :] - za[0::2, :, :]).reshape((nz, ny, 2, nx, 2)).mean(axis=(2, 4))
                # Real top horizon depth (layer 0 top face) from ZCORN
                z_top_l0 = za[0, :, :].reshape((ny, 2, nx, 2)).mean(axis=(1, 3))
                cp_top_surface_2d = np.round(z_top_l0, 2).tolist()
                act_raw = arrays.get("ACTNUM")
                act_mask = (
                    np.asarray(act_raw[:total_cells], dtype=float).reshape((nz, ny, nx)) > 0
                    if act_raw and len(act_raw) >= total_cells
                    else np.ones((nz, ny, nx), dtype=bool)
                )
                valid_dz = dz_cell[act_mask & (dz_cell > 1e-3)]
                if valid_dz.size:
                    cp_dz = float(np.mean(valid_dz))
                if act_mask.any():
                    cp_top_depth = float(np.min(z_mid[act_mask]))

                # Honor EQUIL contacts: OWC (idx 2) and GOC (idx 4) AND exact per-cell ZCORN thickness weight
                dz_weight = np.clip(dz_cell / max(cp_dz or 1.0, 1e-3), 0.0, 4.0)
                if equil and len(equil) >= 3 and float(equil[2]) > 0:
                    owc = float(equil[2])
                    goc = float(equil[4]) if len(equil) >= 5 and float(equil[4]) > 0 else -1e9
                    if goc >= owc:
                        goc = -1e9
                    oil_mask = (z_mid < owc) & (z_mid >= goc)
                    # Only apply contact mask if contacts actually intersect the reservoir interval
                    in_act = oil_mask & act_mask
                    if 0 < int(in_act.sum()) < int(act_mask.sum()):
                        cp_oil_mask = (oil_mask.astype(float) * dz_weight).ravel().tolist()
                    else:
                        cp_oil_mask = dz_weight.ravel().tolist()
                else:
                    cp_oil_mask = dz_weight.ravel().tolist()
            elif arrays.get("TOPS") and len(arrays["TOPS"]) >= nx * ny:
                tops_l0 = np.asarray(arrays["TOPS"][: nx * ny], dtype=float).reshape((ny, nx))
                cp_top_surface_2d = np.round(tops_l0, 2).tolist()
        except Exception:
            pass

    # Honest Proxy Applicability assessment (§14.4)
    unsupported_found = sorted(
        kw for kw in keywords_found
        if kw in {"PVTO", "PVTG", "PVDG", "SGOF", "SOF3", "AQUCT", "AQUFETP", "VFPPROD", "VFPINJ", "ACTIONX", "DUALPORO", "ROCKTAB", "GCONPROD", "GCONINJE", "MULTFLT", "WCONHIST"}
    )
    proxy_reasons: list[str] = []
    if "GAS" in keywords_found or any(w.get("fluid", "").upper() == "GAS" for w in wells.values()):
        proxy_reasons.append("3-phase free gas / gas injection present (screening proxy solves 2-phase oil-water + constant GOR; use OPM Flow for 3-phase accuracy)")
    if any(k in keywords_found for k in ("PVTO", "PVTG", "PVDG")):
        proxy_reasons.append("Pressure-dependent live PVT tables (PVTO/PVTG/PVDG) present (proxy uses constant Bo/viscosity; OPM Flow honors full PVT)")
    if total_cells > 4096:
        proxy_reasons.append(f"Fine grid has {total_cells:,} cells (upscaled to <=4,096 blocks in screening proxy; use OPM Flow for full corner-point grid)")
    if deck_faults:
        proxy_reasons.append(f"{len(deck_faults)} structural faults defined in deck (visualized from deck FAULTS; fault transmissibility multipliers require OPM Flow)")
    proxy_app = {
        "applicable": len([r for r in proxy_reasons if "3-phase" in r]) == 0,
        "tier": "screening_simulator",
        "recommended_engine": "opm_flow" if proxy_reasons else "screening_simulator",
        "reasons": proxy_reasons,
        "unsupported_keywords": unsupported_found,
    }

    return {
        "deck_file": str(deck_path.relative_to(sandbox_root)).replace("\\", "/"),
        "unit_system": unit_system,
        "sections_found": sorted(sections_found),
        "sections_missing": [s for s in REQUIRED_SECTIONS if s not in sections_found],
        "keywords_found": sorted(keywords_found),
        "included_files": included_files,
        "missing_files": missing_files,
        "issues": issues,
        "is_complete": not has_errors and len(missing_files) == 0,
        "schedule_days": round(tstep_days_total, 1) if tstep_days_total > 0 else None,
        "proxy_applicability": proxy_app,
        "faults": list(deck_faults.values()),
        "grid": {
            "nx": nx,
            "ny": ny,
            "nz": nz,
            "total_cells": total_cells,
            "poro_mean": float(np.mean(poro)) if poro else None,
            "permx_mean": float(np.mean(permx)) if permx else None,
            "cp_dx": cp_dx,
            "cp_dy": cp_dy,
            "cp_dz": cp_dz,
            "cp_top_depth": cp_top_depth,
            "cp_top_surface_2d": cp_top_surface_2d,
            "cp_oil_mask": cp_oil_mask,
            "arrays": arrays,
        },
        "wells": list(wells.values()),
        "compdat": compdat,
        "wconprod": wconprod,
        "wconinje": wconinje,
        "equil": equil,
        "density": density,
        "swof": swof_rows,
    }
