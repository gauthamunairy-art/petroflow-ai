"""OPM Flow .PRT / Output Summarizer & Run Status Classifier (Phase 1.5–1.6 & §16.5).

Extracts deterministic engineering diagnostics from OPM Flow .PRT output without
fabricating zeros:
- run_status: succeeded | failed_input | failed_convergence | timeout | cancelled
- end_day_reached, n_timesteps, n_timestep_cuts, newton_failures, linear_failures
- min_dt_days, mass_balance_max_error (parsed or None), first_error_line, problem_wells
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any


def parse_opm_prt(
    prt_path: Path,
    *,
    exit_code: int | None = None,
    timed_out: bool = False,
    cancelled: bool = False,
    requested_end_day: float | None = None,
) -> dict[str, Any]:
    """Parse an OPM Flow .PRT output file into structured engineering & Run Doctor diagnostics."""
    if not prt_path.exists():
        status = "cancelled" if cancelled else ("timeout" if timed_out else "failed_input")
        return {
            "exists": False,
            "run_status": status,
            "converged": False,
            "exit_code": exit_code,
            "warnings_count": 0,
            "errors_count": 1,
            "warnings": [],
            "errors": [f"PRT file not found: {prt_path.name}"],
            "first_error_line": f"PRT file not found: {prt_path.name}",
            "report_steps": 0,
            "n_timesteps": 0,
            "n_timestep_cuts": 0,
            "newton_failures": 0,
            "linear_failures": 0,
            "min_dt_days": None,
            "end_day_reached": None,
            "end_day_requested": requested_end_day,
            "mass_balance_max_error": None,
            "problem_wells": [],
            "last_event": None,
            "total_time_s": None,
        }

    text = prt_path.read_text(encoding="utf-8", errors="ignore")
    warnings = re.findall(r"Warning:\s*(.+)", text)
    errors = re.findall(r"(?:Error|Problem):\s*(.+)", text)
    first_error = errors[0].strip()[:260] if errors else None

    time_match = re.search(r"Total\s+time\s*\(seconds\)\s*[:=]\s*([0-9.]+)", text, re.I)
    total_time_s = float(time_match.group(1)) if time_match else None

    report_steps = len(re.findall(r"Report\s+step\s+\d+", text, re.I))
    newton_match = re.search(r"Number\s+of\s+nonlinear\s+iterations\s*[:=]\s*(\d+)", text, re.I)
    linear_match = re.search(r"Number\s+of\s+linear\s+iterations\s*[:=]\s*(\d+)", text, re.I)
    ts_match = re.search(r"Number\s+of\s+timesteps\s*[:=]\s*(\d+)", text, re.I)
    n_timesteps = int(ts_match.group(1)) if ts_match else report_steps

    # Count timestep cuts, Newton failures, and linear solver failures
    n_cuts = len(re.findall(r"(?:chopping\s+time\s*step|timestep\s+cut|reducing\s+time\s*step|Substep\s+failed)", text, re.I))
    newton_fails = len(re.findall(r"(?:Newton\s+(?:iteration|solver)\s+failed|failed\s+to\s+converge)", text, re.I))
    linear_fails = len(re.findall(r"(?:linear\s+solver\s+failed|BiCGStab\s+failed|preconditioner\s+failed)", text, re.I))

    # Extract step sizes (days) & simulated end day
    dt_vals = [float(x) for x in re.findall(r"stepsize\s*=\s*([0-9.eE+-]+)\s*days", text, re.I)]
    min_dt = round(min(dt_vals), 6) if dt_vals else None
    day_vals = [float(x) for x in re.findall(r"(?:Time|Report\s+step\s+\d+\s+at\s+day)\s*[=:]?\s*([0-9.]+)\s*days?", text, re.I)]
    end_day_reached = round(max(day_vals), 2) if day_vals else None

    # Parse real mass-balance error if printed in PRT; NEVER fabricate 0.0
    mb_matches = re.findall(r"mass\s+balance\s+error\s*[:=]?\s*([0-9.eE+-]+)", text, re.I)
    mb_max = max((abs(float(x)) for x in mb_matches), default=None)

    # Identify problem wells mentioned near convergence/control errors
    problem_wells = sorted({
        m.group(1)
        for m in re.finditer(r"Well\s+['\"]?([A-Za-z0-9_/-]+)['\"]?\s+(?:failed|shut|violated|oscillat|cannot\s+meet)", text, re.I)
    })[:12]

    # Identify last schedule event if present
    events = re.findall(r"\b(WCONPROD|WCONINJE|WELSPECS|COMPDAT|TUNING|GCONPROD)\b", text)
    last_event = events[-1] if events else None

    # Strict Phase 1.5 Run Status Classification
    has_missing_or_parse = bool(
        re.search(r"(?:No\s+such\s+file|Could\s+not\s+open|Include\s+file.*not\s+found|Keyword\s+.*error|Parse\s+error)", text, re.I)
    )
    has_nan_or_neg_pv = bool(re.search(r"(?:Negative\s+pore\s+volume|\bNaN\b|not\s+finite)", text, re.I))
    footer_ok = bool(re.search(r"Simulation\s+complete|Errors\s+0\b|Total\s+time\s+\(seconds\)", text, re.I))

    if cancelled:
        run_status = "cancelled"
    elif timed_out:
        run_status = "timeout"
    elif has_missing_or_parse or has_nan_or_neg_pv:
        run_status = "failed_input"
    elif (exit_code is not None and exit_code != 0) or (errors and not footer_ok):
        run_status = "failed_convergence" if (n_cuts > 0 or newton_fails > 0 or linear_fails > 0) else "failed_input"
    elif requested_end_day is not None and end_day_reached is not None and end_day_reached < 0.95 * requested_end_day:
        run_status = "failed_convergence"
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
        "n_timesteps": n_timesteps,
        "n_timestep_cuts": n_cuts,
        "newton_failures": newton_fails,
        "linear_failures": linear_fails,
        "min_dt_days": min_dt,
        "end_day_reached": end_day_reached,
        "end_day_requested": requested_end_day,
        "mass_balance_max_error": mb_max,
        "problem_wells": problem_wells,
        "last_event": last_event,
        "nonlinear_iterations": int(newton_match.group(1)) if newton_match else None,
        "linear_iterations": int(linear_match.group(1)) if linear_match else None,
        "total_time_s": total_time_s,
    }
