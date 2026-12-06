"""OPM Flow .PRT / Output Summarizer (§13.4 & §19.1).

Parses OPM Flow run diagnostics (.PRT file) to extract convergence status,
timestep counts, Newton iterations, linear solver failures, warnings, and errors
without requiring heavy external binary dependencies.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any


def parse_opm_prt(prt_path: Path) -> dict[str, Any]:
    """Parse an OPM Flow .PRT output file into structured engineering diagnostics."""
    if not prt_path.exists():
        return {
            "exists": False,
            "converged": False,
            "warnings_count": 0,
            "errors_count": 1,
            "warnings": [],
            "errors": [f"PRT file not found: {prt_path.name}"],
            "report_steps": 0,
            "total_time_s": None,
        }

    text = prt_path.read_text(encoding="utf-8", errors="ignore")
    warnings = re.findall(r"Warning:\s*(.+)", text)
    errors = re.findall(r"Error:\s*(.+)", text)

    # Check standard OPM completion footer
    converged = bool(
        re.search(r"Simulation\s+complete|Errors\s+0\b|Total\s+time\s+\(seconds\)", text, re.I)
        and not errors
    )
    time_match = re.search(r"Total\s+time\s*\(seconds\)\s*[:=]\s*([0-9.]+)", text, re.I)
    total_time_s = float(time_match.group(1)) if time_match else None

    report_steps = len(re.findall(r"Report\s+step\s+\d+", text, re.I))
    newton_match = re.search(r"Number\s+of\s+nonlinear\s+iterations\s*[:=]\s*(\d+)", text, re.I)
    linear_match = re.search(r"Number\s+of\s+linear\s+iterations\s*[:=]\s*(\d+)", text, re.I)

    return {
        "exists": True,
        "converged": converged,
        "warnings_count": len(warnings),
        "errors_count": len(errors),
        "warnings": [w.strip()[:200] for w in warnings[:12]],
        "errors": [e.strip()[:200] for e in errors[:12]],
        "report_steps": report_steps,
        "nonlinear_iterations": int(newton_match.group(1)) if newton_match else None,
        "linear_iterations": int(linear_match.group(1)) if linear_match else None,
        "total_time_s": total_time_s,
    }
