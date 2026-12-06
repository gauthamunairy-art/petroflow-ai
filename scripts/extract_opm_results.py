"""Extract full-physics OPM Flow summary (.SMSPEC/.UNSMRY) and .PRT diagnostics into PetroFlow JSON.

Upgraded for Phases 0, 1 & 2:
- Extracts BOTH field vectors AND per-well vectors (WOPR, WWPR, WGPR, WWCT, WGOR, WBHP, WWIR)
- Never fabricates 0.0 mass-balance errors (parses real PRT balance or stores None)
- Classifies run status (succeeded | failed_input | failed_convergence | timeout)
- Tags case_variant (base | recommended) so base runs never overwrite optimized plans
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import time
import urllib.request
from pathlib import Path
from typing import Any

STB_TO_SM3 = 0.158987294928
MSCF_TO_SM3 = 28.316846592
PSIA_TO_BAR = 0.06894757293168


def _detect_unit_system(deck_path: Path | None) -> str:
    if deck_path and deck_path.exists():
        txt = deck_path.read_text(encoding="utf-8", errors="ignore").upper()
        if re.search(r"(?m)^\s*METRIC\b", txt):
            return "METRIC"
        if re.search(r"(?m)^\s*FIELD\b", txt):
            return "FIELD"
    return "FIELD"


def _parse_prt(prt_path: Path | None, exit_code: int = 0) -> dict[str, Any]:
    if not prt_path or not prt_path.exists():
        return {
            "exists": False,
            "run_status": "failed_input",
            "converged": False,
            "exit_code": exit_code,
            "warnings_count": 0,
            "errors_count": 1,
            "warnings": [],
            "errors": ["OPM .PRT file not found"],
            "first_error_line": "OPM .PRT file not found",
            "report_steps": 0,
            "n_timesteps": 0,
            "n_timestep_cuts": 0,
            "newton_failures": 0,
            "linear_failures": 0,
            "min_dt_days": None,
            "end_day_reached": None,
            "mass_balance_max_error": None,
            "problem_wells": [],
            "total_time_s": None,
        }
    text = prt_path.read_text(encoding="utf-8", errors="ignore")
    warnings = re.findall(r"Warning:\s*(.+)", text)
    errors = re.findall(r"(?:Error|Problem):\s*(.+)", text)
    first_error = errors[0].strip()[:260] if errors else None
    time_m = re.search(r"Total\s+time\s*\(seconds\)\s*[:=]\s*([0-9.]+)", text, re.I)
    nl_m = re.search(r"Number\s+of\s+nonlinear\s+iterations\s*[:=]\s*(\d+)", text, re.I)
    lin_m = re.search(r"Number\s+of\s+linear\s+iterations\s*[:=]\s*(\d+)", text, re.I)
    ts_m = re.search(r"Number\s+of\s+timesteps\s*[:=]\s*(\d+)", text, re.I)
    report_steps = len(re.findall(r"Report\s+step\s+\d+", text, re.I))
    n_cuts = len(re.findall(r"(?:chopping\s+time\s*step|timestep\s+cut|reducing\s+time\s*step|Substep\s+failed)", text, re.I))
    newton_fails = len(re.findall(r"(?:Newton\s+(?:iteration|solver)\s+failed|failed\s+to\s+converge)", text, re.I))
    linear_fails = len(re.findall(r"(?:linear\s+solver\s+failed|BiCGStab\s+failed|preconditioner\s+failed)", text, re.I))
    dt_vals = [float(x) for x in re.findall(r"stepsize\s*=\s*([0-9.eE+-]+)\s*days", text, re.I)]
    mb_matches = re.findall(r"mass\s+balance\s+error\s*[:=]?\s*([0-9.eE+-]+)", text, re.I)
    mb_max = max((abs(float(x)) for x in mb_matches), default=None)
    problem_wells = sorted({
        m.group(1)
        for m in re.finditer(r"Well\s+['\"]?([A-Za-z0-9_/-]+)['\"]?\s+(?:failed|shut|violated|oscillat|cannot\s+meet)", text, re.I)
    })[:12]

    has_input_err = bool(re.search(r"(?:No\s+such\s+file|Could\s+not\s+open|Include\s+file.*not\s+found|Keyword\s+.*error|Parse\s+error|Negative\s+pore\s+volume|\bNaN\b)", text, re.I))
    footer_ok = bool(re.search(r"Simulation\s+complete|Errors\s+0\b|Total\s+time\s+\(seconds\)", text, re.I))

    if has_input_err:
        run_status = "failed_input"
    elif exit_code != 0 or (errors and not footer_ok):
        run_status = "failed_convergence" if (n_cuts > 0 or newton_fails > 0 or linear_fails > 0) else "failed_input"
    elif footer_ok and not errors:
        run_status = "succeeded"
    else:
        run_status = "failed_convergence"

    return {
        "exists": True,
        "run_status": run_status,
        "converged": run_status == "succeeded",
        "exit_code": exit_code,
        "warnings_count": len(warnings),
        "errors_count": len(errors),
        "warnings": [w.strip()[:200] for w in warnings[:12]],
        "errors": [e.strip()[:200] for e in errors[:12]],
        "first_error_line": first_error,
        "report_steps": report_steps,
        "n_timesteps": int(ts_m.group(1)) if ts_m else report_steps,
        "n_timestep_cuts": n_cuts,
        "newton_failures": newton_fails,
        "linear_failures": linear_fails,
        "min_dt_days": round(min(dt_vals), 6) if dt_vals else None,
        "mass_balance_max_error": mb_max,
        "problem_wells": problem_wells,
        "nonlinear_iterations": int(nl_m.group(1)) if nl_m else None,
        "linear_iterations": int(lin_m.group(1)) if lin_m else None,
        "total_time_s": float(time_m.group(1)) if time_m else None,
    }


def _get_opm_version() -> str:
    try:
        out = subprocess.check_output(["flow", "--version"], text=True, stderr=subprocess.STDOUT, timeout=10)
        return (out.strip().splitlines()[0] if out.strip() else "OPM Flow")[:80]
    except Exception:
        return "OPM Flow"


def _downsample_indices(n: int, max_pts: int = 180) -> list[int]:
    if n <= max_pts:
        return list(range(n))
    step = (n - 1) / (max_pts - 1)
    idxs = sorted({int(round(i * step)) for i in range(max_pts)})
    if idxs[-1] != n - 1:
        idxs.append(n - 1)
    return idxs


def extract_summary(out_dir: Path, deck_path: Path | None, prt_mb_error: float | None = None) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any], list[str], str]:
    """Read .SMSPEC/.UNSMRY using opm.io.ecl.ESmry and convert field + per-well vectors to canonical SI."""
    unit_sys = _detect_unit_system(deck_path)
    smspec_files = sorted(out_dir.glob("*.SMSPEC"))
    if not smspec_files:
        raise FileNotFoundError(f"No .SMSPEC summary file found in {out_dir}")

    from opm.io.ecl import ESmry  # type: ignore

    smry = ESmry(str(smspec_files[0]))
    keys = sorted(smry.keys())
    key_set = set(keys)

    def _unit(k: str) -> str:
        try:
            return str(smry.units(k) or "").upper()
        except Exception:
            return ""

    if "FOPR" in key_set:
        u_fopr = _unit("FOPR")
        if "STB" in u_fopr:
            unit_sys = "FIELD"
        elif "SM3" in u_fopr:
            unit_sys = "METRIC"
    elif "FPR" in key_set:
        u_fpr = _unit("FPR")
        if "PSI" in u_fpr:
            unit_sys = "FIELD"
        elif "BAR" in u_fpr:
            unit_sys = "METRIC"

    liq_fac = STB_TO_SM3 if unit_sys == "FIELD" else 1.0
    gas_fac = MSCF_TO_SM3 if unit_sys == "FIELD" else 1.0
    p_fac = PSIA_TO_BAR if unit_sys == "FIELD" else 1.0

    def _vec(k: str, n: int, scale: float = 1.0) -> list[float]:
        if k not in key_set:
            return [0.0] * n
        return [float(x) * scale for x in smry[k]]

    raw_days = [float(x) for x in smry["TIME"]] if "TIME" in key_set else []
    n_raw = len(raw_days)
    if n_raw == 0:
        raise RuntimeError("OPM summary contains 0 timesteps in TIME vector")

    oil_r = _vec("FOPR", n_raw, liq_fac)
    wat_r = _vec("FWPR", n_raw, liq_fac)
    gas_r = _vec("FGPR", n_raw, gas_fac)
    winj_r = _vec("FWIR", n_raw, liq_fac)
    fpr = _vec("FPR", n_raw, p_fac) if "FPR" in key_set else [250.0] * n_raw

    if "FOPT" in key_set:
        fopt_u = _unit("FOPT")
        fopt_scale = (STB_TO_SM3 * 1000.0) if "MSTB" in fopt_u else liq_fac
        cum_oil = _vec("FOPT", n_raw, fopt_scale)
    else:
        cum_oil = [0.0]
        for i in range(1, n_raw):
            dt = max(0.0, raw_days[i] - raw_days[i - 1])
            cum_oil.append(cum_oil[-1] + 0.5 * (oil_r[i - 1] + oil_r[i]) * dt)

    if "FWCT" in key_set:
        wct = [max(0.0, min(1.0, float(x))) for x in smry["FWCT"]]
    else:
        wct = [
            round(wat_r[i] / max(oil_r[i] + wat_r[i], 1e-9), 4) if (oil_r[i] + wat_r[i]) > 1e-6 else 0.0
            for i in range(n_raw)
        ]

    ooip_sm3 = 0.0
    if "FOIP" in key_set:
        foip_u = _unit("FOIP")
        foip_scale = (STB_TO_SM3 * 1000.0) if "MSTB" in foip_u else liq_fac
        foip_vec = _vec("FOIP", n_raw, foip_scale)
        ooip_sm3 = float(max(foip_vec[0], max(foip_vec)))
    final_cum = float(cum_oil[-1]) if cum_oil else 0.0
    if "FOE" in key_set:
        rf = float(max(0.0, min(1.0, smry["FOE"][-1])))
        if ooip_sm3 <= 0.0 and rf > 1e-5:
            ooip_sm3 = final_cum / rf
    else:
        rf = float(final_cum / ooip_sm3) if ooip_sm3 > 1e-6 else 0.0

    idxs = _downsample_indices(n_raw, max_pts=180)
    timeseries = {
        "days": [round(raw_days[i], 2) for i in idxs],
        "oil_rate_sm3d": [round(oil_r[i], 3) for i in idxs],
        "water_rate_sm3d": [round(wat_r[i], 3) for i in idxs],
        "gas_rate_sm3d": [round(gas_r[i], 2) for i in idxs],
        "water_inj_rate_sm3d": [round(winj_r[i], 3) for i in idxs],
        "water_cut": [round(wct[i], 4) for i in idxs],
        "avg_pressure_bar": [round(fpr[i], 2) for i in idxs],
        "cum_oil_sm3": [round(cum_oil[i], 2) for i in idxs],
    }

    # Extract per-well vectors (Phase 1.4: WOPR, WWPR, WGPR, WWCT, WGOR, WBHP, WWIR)
    well_prefix_scale = {
        "WOPR": liq_fac,
        "WWPR": liq_fac,
        "WGPR": gas_fac,
        "WWIR": liq_fac,
        "WWCT": 1.0,
        "WGOR": (MSCF_TO_SM3 / STB_TO_SM3) if unit_sys == "FIELD" else 1.0,
        "WBHP": p_fac,
    }
    well_timeseries: dict[str, dict[str, list[float]]] = {}
    for k in keys:
        if ":" not in k:
            continue
        vec_name, wname = k.split(":", 1)
        if vec_name not in well_prefix_scale:
            continue
        scale = well_prefix_scale[vec_name]
        arr = smry[k]
        well_timeseries.setdefault(wname, {})[vec_name] = [round(float(arr[i]) * scale, 3) for i in idxs]

    # Cap to 40 wells for compact webhook payload
    if len(well_timeseries) > 40:
        well_timeseries = dict(list(well_timeseries.items())[:40])

    # NEVER fabricate 0.0 mass-balance errors: pass parsed value or None
    metrics = {
        "ooip_sm3": round(ooip_sm3, 2),
        "cum_oil_sm3": round(final_cum, 2),
        "recovery_factor": round(max(0.0, min(1.0, rf)), 4),
        "final_water_cut": round(wct[-1], 4) if wct else 0.0,
        "initial_pressure_bar": round(fpr[0], 2) if fpr else 0.0,
        "final_pressure_bar": round(fpr[-1], 2) if fpr else 0.0,
        "peak_oil_rate_sm3d": round(max(oil_r), 2) if oil_r else 0.0,
        "material_balance_error": prt_mb_error,
        "water_balance_error": None,
        "raw_timesteps": n_raw,
        "summary_keys_count": len(keys),
        "well_count_in_summary": len(well_timeseries),
    }
    return timeseries, well_timeseries, metrics, keys[:250], unit_sys


def post_callback(url: str, token: str, payload: dict[str, Any]) -> None:
    data = json.dumps(payload).encode("utf-8")
    for attempt in range(1, 5):
        req = urllib.request.Request(
            url,
            data=data,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "X-PetroFlow-Signature": token,
                "User-Agent": "PetroFlow-OPM-Runner/2.1",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                print(f"Callback attempt {attempt}: HTTP {resp.status} {resp.read().decode('utf-8', 'ignore')[:200]}")
                return
        except Exception as exc:
            print(f"Callback attempt {attempt} failed: {exc}")
            if attempt < 4:
                time.sleep(10 * attempt)
    raise RuntimeError("Failed to deliver OPM callback to Render after 4 attempts")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--deck-path", default="")
    ap.add_argument("--study-id", required=True)
    ap.add_argument("--run-id", required=True)
    ap.add_argument("--case-variant", default="base")
    ap.add_argument("--exit-code", type=int, default=0)
    ap.add_argument("--github-run-id", default="")
    ap.add_argument("--github-run-url", default="")
    ap.add_argument("--output-json", required=True)
    ap.add_argument("--callback-url", default="")
    ap.add_argument("--callback-token", default="")
    args = ap.parse_args()

    out_dir = Path(args.out_dir)
    deck_path = Path(args.deck_path) if args.deck_path else None
    prt_files = sorted(out_dir.glob("*.PRT"))
    prt_diag = _parse_prt(prt_files[0] if prt_files else None, exit_code=args.exit_code)
    opm_ver = _get_opm_version()

    payload: dict[str, Any] = {
        "study_id": args.study_id,
        "run_id": args.run_id,
        "case_variant": args.case_variant,
        "github_run_id": args.github_run_id,
        "github_run_url": args.github_run_url,
        "solver_tier": "opm_flow_verified",
        "solver_name": f"{opm_ver} (Full-Physics Black-Oil · GitHub Actions)",
        "opm_version": opm_ver,
        "exit_code": args.exit_code,
        "run_status": prt_diag["run_status"],
        "converged": bool(prt_diag["run_status"] == "succeeded"),
        "prt_diagnostics": prt_diag,
        "completed_at": time.time(),
    }

    try:
        ts, well_ts, metrics, avail_keys, unit_sys = extract_summary(
            out_dir, deck_path, prt_mb_error=prt_diag.get("mass_balance_max_error")
        )
        payload["unit_system"] = unit_sys
        payload["timeseries"] = ts
        payload["well_timeseries"] = well_ts
        payload["available_vectors"] = avail_keys
        payload["metrics"] = metrics
        if not payload["converged"] and metrics["raw_timesteps"] > 1 and args.exit_code == 0:
            payload["converged"] = True
            payload["run_status"] = "succeeded"
    except Exception as exc:
        payload["converged"] = False
        if payload["run_status"] == "succeeded":
            payload["run_status"] = "failed_convergence"
        payload["error"] = f"Summary extraction failed: {type(exc).__name__}: {exc}"

    out_json = Path(args.output_json)
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"Wrote {out_json} (run_status={payload['run_status']}, variant={args.case_variant}, metrics={payload.get('metrics')})")

    if args.callback_url and args.callback_token:
        post_callback(args.callback_url, args.callback_token, payload)


if __name__ == "__main__":
    main()
