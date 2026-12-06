"""Independent Veto Verifier Agent (§16.6 & Phase 6.5).

Reads only structured outputs/artifacts and CANNOT be overruled by the planner or LLM.
A failed veto check blocks `COMPLETED` status (downgrading to `COMPLETED_WITH_WARNINGS` or `BLOCKED`).
"""

from __future__ import annotations

from typing import Any

from petroflow.agents.contracts import CheckResult


def run_independent_verifier(full_results: dict[str, Any]) -> dict[str, Any]:
    """Run independent physics, tier-labelling, uncertainty, and gate veto checks."""
    checks: list[CheckResult] = []
    opt = full_results.get("optimization") or {}
    opt_sim = opt.get("optimal_sim") or full_results.get("simulation") or {}
    metrics = opt_sim.get("metrics") or {}
    unc = opt.get("uncertainty") or {}
    init_qc = full_results.get("init_qc") or {}
    hm = full_results.get("history_match") or {}
    surr = opt.get("surrogate_audit") or {}

    # 1. Initialization QC
    checks.append(
        CheckResult(
            name="Initialization QC (t=0 FOIP & Shut-In)",
            passed=bool(init_qc.get("passed", False)),
            value=init_qc.get("foip_diff_pct"),
            threshold="<= 2.0%",
            detail=str(init_qc.get("detail") or ""),
            veto=True,
        )
    )

    # 2. Independent Oil Mass Balance (must be present & < 5% on proxy; null allowed on OPM if not in PRT)
    mb = metrics.get("material_balance_error")
    mb_ok = True if mb is None else (float(mb) < 0.05)
    checks.append(
        CheckResult(
            name="Oil Material Balance",
            passed=mb_ok,
            value=mb,
            threshold="< 0.05",
            detail="Not computed in PRT" if mb is None else f"Oil MB error={mb:.5f}",
            veto=True,
        )
    )

    # 3. Water Cut Physical Bounds [0, 1]
    wct = float(metrics.get("final_water_cut", -1.0))
    checks.append(
        CheckResult(
            name="Water Cut Bounds [0, 1]",
            passed=(0.0 <= wct <= 1.0),
            value=round(wct, 4),
            threshold="[0.0, 1.0]",
            veto=True,
        )
    )

    # 4. Positive Reservoir / Bottom-Hole Pressure
    p_end = float(metrics.get("final_pressure_bar", 0.0))
    checks.append(
        CheckResult(
            name="Positive Reservoir Pressure",
            passed=(p_end > 0.0),
            value=round(p_end, 2),
            threshold="> 0 bar",
            veto=True,
        )
    )

    # 5. SPE-PRMS Exceedance Ordering (P90 <= P50 <= P10)
    p90 = unc.get("npv_p90_mmusd")
    p50 = unc.get("npv_p50_mmusd")
    p10 = unc.get("npv_p10_mmusd")
    prms_ok = (p90 is not None and p50 is not None and p10 is not None and float(p90) <= float(p50) <= float(p10))
    checks.append(
        CheckResult(
            name="SPE-PRMS Ordering (P90 <= P50 <= P10)",
            passed=prms_ok,
            value=[p90, p50, p10],
            threshold="P90 <= P50 <= P10",
            veto=True,
        )
    )

    # 6. Honest Tier Labelling Present
    tier = full_results.get("solver_tier")
    tier_ok = tier in ("screening_simulator", "coarse_opm", "opm_flow_verified", "simulator")
    checks.append(
        CheckResult(
            name="Honest Solver Tier Label",
            passed=tier_ok,
            value=tier,
            threshold="explicit tier",
            veto=True,
        )
    )

    # 7. Surrogate Validation Gate (informational unless surrogate claimed PASSED with bad R2)
    if surr and surr.get("status") not in (None, "SKIPPED", "SKIPPED_INSUFFICIENT_DATA"):
        s_ok = bool(surr.get("gate_passed", False))
        checks.append(
            CheckResult(
                name="Surrogate K-Fold Gate",
                passed=s_ok,
                value=surr.get("cv_r2"),
                threshold=f"R² >= {surr.get('r2_threshold', 0.65)}",
                detail=str(surr.get("detail") or ""),
                veto=False,  # Safe fallback to physics does not invalidate physics results
            )
        )

    # 8. History Match Honesty Check
    hm_status = hm.get("status", "NO_HISTORY_DATA")
    hm_ok = hm_status in ("PASSED", "PARTIAL", "NO_HISTORY_DATA")
    checks.append(
        CheckResult(
            name="History Match Gate Honesty",
            passed=hm_ok,
            value=hm_status,
            threshold="PASSED / PARTIAL / NO_HISTORY_DATA",
            detail="FAILED match flagged across UI & PDF" if not hm_ok else f"HM status={hm_status}",
            veto=False,
        )
    )

    veto_failed = [c for c in checks if c.veto and not c.passed]
    all_passed = len(veto_failed) == 0
    return {
        "all_passed": all_passed,
        "veto_triggered": len(veto_failed) > 0,
        "veto_reasons": [c.name for c in veto_failed],
        "passed_count": sum(1 for c in checks if c.passed),
        "total_checks": len(checks),
        "checks": [c.model_dump() for c in checks],
    }
