"""The Run Doctor Agent (§16.5 & Phase 6.3): Rules-First Simulator Failure Diagnosis.

Reads structured `.PRT` facts from `parse_opm_prt`, classifies failures using deterministic
rules (never prompts), proposes non-destructive `.INC` fixes (`TUNING`, gentle well limits),
and enforces strict retry caps. Never edits user decks directly.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from petroflow.agents.contracts import DoctorReport
from petroflow.sim.engines.overrides import write_tuning_override


DOCTOR_RULES: list[dict[str, Any]] = [
    {
        "class": "input_missing_file",
        "action": "Block study and ask engineer to upload the exact missing INCLUDE file.",
        "max_retries": 0,
    },
    {
        "class": "bad_numbers",
        "action": "Reject deck and list cells with negative pore volume or NaN values.",
        "max_retries": 0,
    },
    {
        "class": "input_keyword",
        "action": "Report invalid keyword/syntax line; require verified schema fix before retry.",
        "max_retries": 0,
    },
    {
        "class": "diverged_near_well",
        "action": "Generate non-destructive TUNING & gentler well BHP/WTEST include and retry.",
        "max_retries": 2,
    },
    {
        "class": "dt_collapse_after_event",
        "action": "Generate non-destructive TUNING include (smaller TSINIT=0.1d, NEWTMX=24) and retry.",
        "max_retries": 2,
    },
    {
        "class": "mass_balance",
        "action": "Run t=0 no-flow initialisation check and inspect EQUIL contacts / region pressures.",
        "max_retries": 1,
    },
    {
        "class": "timeout",
        "action": "Escalate to coarsened Tier-2 deck (`coarse_opm`) or reduce horizon.",
        "max_retries": 1,
    },
    {
        "class": "unknown",
        "action": "Escalate to engineer review with extracted PRT facts.",
        "max_retries": 0,
    },
]


def diagnose_opm_run(
    study_id: str,
    run_id: str,
    prt_diag: dict[str, Any],
    *,
    attempt: int = 0,
    output_dir: Path | None = None,
) -> DoctorReport:
    """Classify a simulation run from extracted `.PRT` facts and generate non-destructive fixes."""
    run_status = str(prt_diag.get("run_status") or ("succeeded" if prt_diag.get("converged") else "failed_convergence"))
    first_err = str(prt_diag.get("first_error_line") or "")
    all_err = " ".join([first_err] + [str(e) for e in (prt_diag.get("errors") or [])])
    n_cuts = int(prt_diag.get("n_timestep_cuts") or 0)
    newton_fails = int(prt_diag.get("newton_failures") or 0)
    min_dt = prt_diag.get("min_dt_days")
    mb_err = prt_diag.get("mass_balance_max_error")
    problem_wells = list(prt_diag.get("problem_wells") or [])
    last_event = prt_diag.get("last_event")

    failure_class: str = "none"
    action = "Run succeeded cleanly; no intervention required."
    max_retries = 0
    proposed_inc: str | None = None

    if run_status != "succeeded":
        if run_status == "timeout":
            failure_class = "timeout"
            action = "Wall-clock timeout reached. Switch to coarse OPM tier (`coarse_opm`) or reduce horizon."
            max_retries = 1
        elif re.search(r"(?:No\s+such\s+file|Could\s+not\s+open|Include\s+file.*not\s+found|PRT\s+file\s+not\s+found)", all_err, re.I):
            failure_class = "input_missing_file"
            action = f"Missing required file referenced by deck ({first_err or 'see errors'}). Block study until uploaded."
            max_retries = 0
        elif re.search(r"(?:Negative\s+pore\s+volume|\bNaN\b|not\s+finite)", all_err, re.I):
            failure_class = "bad_numbers"
            action = f"Deck produced non-finite or negative pore-volume cells ({first_err}). Reject deck and inspect grid/PVT."
            max_retries = 0
        elif re.search(r"(?:Keyword\s+.*error|Parse\s+error|Invalid\s+keyword|Unrecognized)", all_err, re.I):
            failure_class = "input_keyword"
            action = f"ECLIPSE keyword syntax error ({first_err}). Fix keyword formatting before rerunning."
            max_retries = 0
        elif mb_err is not None and float(mb_err) > 0.02:
            failure_class = "mass_balance"
            action = f"Mass balance error ({mb_err:.4g} > 0.02). Re-run t=0 no-flow initialisation check and inspect EQUIL/contacts."
            max_retries = 1
        elif problem_wells and (n_cuts >= 3 or newton_fails >= 2):
            failure_class = "diverged_near_well"
            action = f"Convergence failures near well(s) {', '.join(problem_wells[:4])}. Generated gentle TUNING include."
            max_retries = 2
            proposed_inc = (
                "-- PetroFlow Run Doctor: Gentle TUNING for Well Convergence\n"
                "TUNING\n  0.1 15.0 1e-5 /\n  /\n  24 1 60 /\n"
            )
        elif (min_dt is not None and float(min_dt) < 0.01) or n_cuts >= 5 or newton_fails >= 3:
            failure_class = "dt_collapse_after_event"
            action = f"Timestep collapse detected (cuts={n_cuts}, min_dt={min_dt}, event={last_event}). Generated stabilized TUNING include."
            max_retries = 2
            proposed_inc = (
                "-- PetroFlow Run Doctor: Stabilized TUNING after Timestep Collapse\n"
                "TUNING\n  0.05 20.0 1e-5 /\n  /\n  24 1 60 /\n"
            )
        else:
            failure_class = "unknown"
            action = f"Unclassified solver failure ({first_err or 'exit code non-zero'}). Escalate to engineer review."
            max_retries = 0

    retry_allowed = bool(failure_class != "none" and attempt < max_retries)
    report = DoctorReport(
        study_id=study_id,
        run_id=run_id,
        failure_class=failure_class,  # type: ignore[arg-type]
        action=action,
        proposed_include_inc=proposed_inc,
        max_retries=max_retries,
        retry_allowed=retry_allowed,
        evidence={
            "run_status": run_status,
            "exit_code": prt_diag.get("exit_code"),
            "n_timestep_cuts": n_cuts,
            "newton_failures": newton_fails,
            "linear_failures": prt_diag.get("linear_failures", 0),
            "min_dt_days": min_dt,
            "mass_balance_max_error": mb_err,
            "problem_wells": problem_wells,
            "last_event": last_event,
            "first_error_line": first_err,
            "attempt": attempt,
        },
    )

    if output_dir is not None:
        output_dir.mkdir(parents=True, exist_ok=True)
        (output_dir / "doctor_report.json").write_text(
            json.dumps(report.model_dump(), indent=2), encoding="utf-8"
        )
        if proposed_inc:
            write_tuning_override(output_dir / "doctor_tuning.inc", tsinit_days=0.1, tsmaxz_days=20.0, newtmx=24)

    return report
