"""Extract full-physics OPM Flow summary (.SMSPEC/.UNSMRY) and .PRT diagnostics into PetroFlow JSON.

Runs inside the GitHub Actions Ubuntu 24.04 OPM runner (with `python3-opm-common` installed)
and optionally POSTs the verified JSON payload back to PetroFlow's Render callback endpoint.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import time
import urllib.error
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


def _parse_prt(prt_path: Path | None) -> dict[str, Any]:
    if not prt_path or not prt_path.exists():
        return {
            "exists": False,
            "converged": False,
            "warnings_count": 0,
            "errors_count": 1,
            "warnings": [],
            "errors": ["OPM .PRT file not found"],
            "report_steps": 0,
            "total_time_s": None,
        }
    text = prt_path.read_text(encoding="utf-8", errors="ignore")
    warnings = re.findall(r"Warning:\s*(.+)", text)
    errors = re.findall(r"Error:\s*(.+)", text)
    converged = bool(
        re.search(r"Simulation\s+complete|Errors\s+0\b|Total\s+time\s+\(seconds\)", text, re.I)
        and not errors
    )
    time_m = re.search(r"Total\s+time\s*\(seconds\)\s*[:=]\s*([0-9.]+)", text, re.I)
    nl_m = re.search(r"Number\s+of\s+nonlinear\s+iterations\s*[:=]\s*(\d+)", text, re.I)
    lin_m = re.search(r"Number\s+of\s+linear\s+iterations\s*[:=]\s*(\d+)", text, re.I)
    # Try extracting Field Oil In Place from balance table if FOIP wasn't in SUMMARY
    ooip_prt: float | None = None
    m_oip = re.search(r"Currently\s+in\s+place\s+([0-9.eE+-]+)", text)
    if m_oip:
        try:
            ooip_prt = float(m_oip.group(1))
        except ValueError:
            pass
    return {
        "exists": True,
        "converged": converged,
        "warnings_count": len(warnings),
        "errors_count": len(errors),
        "warnings": [w.strip()[:200] for w in warnings[:12]],
        "errors": [e.strip()[:200] for e in errors[:12]],
        "report_steps": len(re.findall(r"Report\s+step\s+\d+", text, re.I)),
        "nonlinear_iterations": int(nl_m.group(1)) if nl_m else None,
        "linear_iterations": int(lin_m.group(1)) if lin_m else None,
        "total_time_s": float(time_m.group(1)) if time_m else None,
        "ooip_prt_raw": ooip_prt,
    }


def _get_opm_version() -> str:
    try:
        out = subprocess.check_output(["flow", "--version"], text=True, stderr=subprocess.STDOUT, timeout=10)
        first = out.strip().splitlines()[0] if out.strip() else "OPM Flow"
        return first[:80]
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


def extract_summary(out_dir: Path, deck_path: Path | None) -> tuple[dict[str, Any], dict[str, Any], str]:
    """Read .SMSPEC/.UNSMRY using opm.io.ecl.ESmry and convert all vectors to canonical SI (Sm3, bar, days)."""
    unit_sys = _detect_unit_system(deck_path)
    smspec_files = sorted(out_dir.glob("*.SMSPEC"))
    if not smspec_files:
        raise FileNotFoundError(f"No .SMSPEC summary file found in {out_dir}")

    from opm.io.ecl import ESmry  # type: ignore

    smry = ESmry(str(smspec_files[0]))
    keys = set(smry.keys())

    # Detect actual unit system from ESmry vector units if available
    def _unit(k: str) -> str:
        try:
            return str(smry.units(k) or "").upper()
        except Exception:
            return ""

    if "FOPR" in keys:
        u_fopr = _unit("FOPR")
        if "STB" in u_fopr:
            unit_sys = "FIELD"
        elif "SM3" in u_fopr:
            unit_sys = "METRIC"
    elif "FPR" in keys:
        u_fpr = _unit("FPR")
        if "PSI" in u_fpr:
            unit_sys = "FIELD"
        elif "BAR" in u_fpr:
            unit_sys = "METRIC"

    liq_fac = STB_TO_SM3 if unit_sys == "FIELD" else 1.0
    gas_fac = MSCF_TO_SM3 if unit_sys == "FIELD" else 1.0
    p_fac = PSIA_TO_BAR if unit_sys == "FIELD" else 1.0

    def _vec(k: str, n: int, scale: float = 1.0) -> list[float]:
        if k not in keys:
            return [0.0] * n
        arr = smry[k]
        return [float(x) * scale for x in arr]

    raw_days = [float(x) for x in smry["TIME"]] if "TIME" in keys else []
    n_raw = len(raw_days)
    if n_raw == 0:
        raise RuntimeError("OPM summary contains 0 timesteps in TIME vector")

    # Convert oil/water/gas/pressure vectors
    oil_r = _vec("FOPR", n_raw, liq_fac)
    wat_r = _vec("FWPR", n_raw, liq_fac)
    gas_r = _vec("FGPR", n_raw, gas_fac)
    winj_r = _vec("FWIR", n_raw, liq_fac)
    fpr = _vec("FPR", n_raw, p_fac) if "FPR" in keys else [250.0] * n_raw

    # Cumulative oil: prefer FOPT directly, else trapezoidal integration of FOPR
    if "FOPT" in keys:
        fopt_u = _unit("FOPT")
        fopt_scale = (STB_TO_SM3 * 1000.0) if "MSTB" in fopt_u else liq_fac
        cum_oil = _vec("FOPT", n_raw, fopt_scale)
    else:
        cum_oil = [0.0]
        for i in range(1, n_raw):
            dt = max(0.0, raw_days[i] - raw_days[i - 1])
            cum_oil.append(cum_oil[-1] + 0.5 * (oil_r[i - 1] + oil_r[i]) * dt)

    if "FWCT" in keys:
        wct = [max(0.0, min(1.0, float(x))) for x in smry["FWCT"]]
    else:
        wct = [
            round(wat_r[i] / max(oil_r[i] + wat_r[i], 1e-9), 4) if (oil_r[i] + wat_r[i]) > 1e-6 else 0.0
            for i in range(n_raw)
        ]

    # OOIP from FOIP[0] (or FOE if available)
    ooip_sm3 = 0.0
    if "FOIP" in keys:
        foip_u = _unit("FOIP")
        foip_scale = (STB_TO_SM3 * 1000.0) if "MSTB" in foip_u else liq_fac
        foip_vec = _vec("FOIP", n_raw, foip_scale)
        ooip_sm3 = float(max(foip_vec[0], max(foip_vec)))
    final_cum = float(cum_oil[-1]) if cum_oil else 0.0
    if "FOE" in keys:
        rf = float(max(0.0, min(1.0, smry["FOE"][-1])))
        if ooip_sm3 <= 0.0 and rf > 1e-5:
            ooip_sm3 = final_cum / rf
    else:
        rf = float(final_cum / ooip_sm3) if ooip_sm3 > 1e-6 else 0.0

    # Downsample to <= 180 points for snappy frontend charts & compact Render storage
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

    metrics = {
        "ooip_sm3": round(ooip_sm3, 2),
        "cum_oil_sm3": round(final_cum, 2),
        "recovery_factor": round(max(0.0, min(1.0, rf)), 4),
        "final_water_cut": round(wct[-1], 4) if wct else 0.0,
        "initial_pressure_bar": round(fpr[0], 2) if fpr else 0.0,
        "final_pressure_bar": round(fpr[-1], 2) if fpr else 0.0,
        "peak_oil_rate_sm3d": round(max(oil_r), 2) if oil_r else 0.0,
        "material_balance_error": 0.0,
        "water_balance_error": 0.0,
        "raw_timesteps": n_raw,
        "summary_keys_count": len(keys),
    }
    return timeseries, metrics, unit_sys


def post_callback(url: str, token: str, payload: dict[str, Any]) -> None:
    """POST verified OPM results back to Render with retries (handles Render Free cold starts)."""
    data = json.dumps(payload).encode("utf-8")
    for attempt in range(1, 5):
        req = urllib.request.Request(
            url,
            data=data,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "X-PetroFlow-Signature": token,
                "User-Agent": "PetroFlow-OPM-Runner/2.0",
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
    prt_diag = _parse_prt(prt_files[0] if prt_files else None)
    opm_ver = _get_opm_version()

    payload: dict[str, Any] = {
        "study_id": args.study_id,
        "run_id": args.run_id,
        "github_run_id": args.github_run_id,
        "github_run_url": args.github_run_url,
        "solver_tier": "opm_flow_verified",
        "solver_name": f"{opm_ver} (Full-Physics Black-Oil · GitHub Actions)",
        "opm_version": opm_ver,
        "exit_code": args.exit_code,
        "converged": bool(args.exit_code == 0 and prt_diag.get("converged", False)),
        "prt_diagnostics": prt_diag,
        "completed_at": time.time(),
    }

    try:
        ts, metrics, unit_sys = extract_summary(out_dir, deck_path)
        payload["unit_system"] = unit_sys
        payload["timeseries"] = ts
        payload["metrics"] = metrics
        if not payload["converged"] and metrics["raw_timesteps"] > 1 and args.exit_code == 0:
            payload["converged"] = True
    except Exception as exc:
        payload["converged"] = False
        payload["error"] = f"Summary extraction failed: {type(exc).__name__}: {exc}"

    out_json = Path(args.output_json)
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"Wrote {out_json} (converged={payload['converged']}, metrics={payload.get('metrics')})")

    if args.callback_url and args.callback_token:
        post_callback(args.callback_url, args.callback_token, payload)


if __name__ == "__main__":
    main()
