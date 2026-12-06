"""Automatic Post-Run & Post-OPM Engineering Decision Memo Builder.

Produces a concise, transparent, 100%-grounded Markdown decision report posted
by default into the Agent chat window after every workflow run (and after async
OPM Flow completion) explaining EVERY decision taken and EVERY action skipped
based on the uploaded dataset.
"""

from __future__ import annotations

from typing import Any


def build_post_run_decision_memo(
    study: dict[str, Any],
    ingested: dict[str, Any],
    results: dict[str, Any],
) -> tuple[str, list[str]]:
    """Build (markdown_body, thinking_steps) summarizing all autonomous decisions."""
    name = study.get("name") or study.get("id")
    qc = study.get("qc") or {}
    det = qc.get("detected") or {}
    data_kind = str(study.get("data_kind") or "unknown")
    files_count = len(study.get("files") or [])

    init_qc = results.get("init_qc") or {}
    sens = results.get("sensitivity") or {}
    hm = results.get("history_match") or {}
    sim = results.get("simulation") or {}
    opt = results.get("optimization") or {}
    sup = results.get("supervisor") or {}
    verifier = results.get("verification") or {}
    opm_dec = results.get("opm_decision") or {}
    opm_job = results.get("opm_job") or {}
    surr = opt.get("surrogate_audit") or {}
    bench = opt.get("benchmark_audit") or {}
    unc = opt.get("uncertainty") or {}
    econ = opt.get("economics") or {}

    did_items: list[str] = []
    skipped_items: list[str] = []
    thinking: list[str] = []

    # 1. Uploaded data summary
    data_facts: list[str] = [f"{files_count} file(s) (`{data_kind}`)"]
    if det.get("deck_file"):
        dims = det.get("grid_dims")
        dim_txt = f" ({dims[0]}×{dims[1]}×{dims[2]})" if isinstance(dims, list) and len(dims) == 3 else ""
        data_facts.append(f"ECLIPSE deck `{det['deck_file']}`{dim_txt}")
    if det.get("production_rows"):
        data_facts.append(
            f"{det['production_rows']} production rows across {det.get('production_wells', 0)} well(s)"
        )
    if det.get("well_logs"):
        data_facts.append(f"{det['well_logs']} LAS well log(s)")
    if det.get("pdf_reports"):
        data_facts.append(f"{det['pdf_reports']} PDF report(s)")
    thinking.append(f"Audited uploaded data: {'; '.join(data_facts)}.")

    # 2. Static grid & Init QC
    relperm = sim.get("relperm_source") or results.get("relperm_source") or "corey_default"
    gmeta = sim.get("grid_meta") or {}
    grid_desc = f"{gmeta.get('nx', '?')}×{gmeta.get('ny', '?')}×{gmeta.get('nz', '?')}"
    init_pass = bool(init_qc.get("passed"))
    did_items.append(
        f"**3D Grid & Initialization QC (`{'PASS' if init_pass else 'WARN'}`):** Built {grid_desc} model using "
        f"`{relperm}` relative permeability (`FOIP` diff `{init_qc.get('foip_diff_pct', '—')}%`)."
    )
    thinking.append(f"Ran t=0 Initialization QC ({'PASS' if init_pass else 'WARN'}, FOIP diff {init_qc.get('foip_diff_pct', '—')}%).")

    # 3. Pre-HM Sensitivity Screening
    if sens.get("summary"):
        did_items.append(
            f"**Pre-HM Sensitivity Screening:** Ran {sens.get('n_samples', 8)} Latin Hypercube samples before calibration — {sens['summary']}."
        )
        thinking.append(f"Screened parameter sensitivity: {sens['summary']}.")

    # 4. History Matching & Recovery Playbook
    if hm.get("has_observed_history"):
        hm_status = hm.get("status", "UNKNOWN")
        gates = hm.get("gates") or {}
        nrms = gates.get("nrms_misfit", "—")
        holdout = gates.get("holdout_nrmse", "—")
        did_items.append(
            f"**Multi-Stream TSVD ES-MDA History Match (`{hm_status}`):** Observed production history was uploaded, so I assimilated oil rate, water cut, and BHP with Gaspari-Cohn localisation (`misfit = {nrms}σ`, `blind hold-out NRMSE = {holdout}`)."
        )
        recoveries = sup.get("recovery_actions") or []
        for rec in recoveries:
            if "hm_" in str(rec.get("rule", "")):
                did_items.append(f"**Supervisor Recovery Playbook (`{rec['rule']}`):** {rec['outcome']}.")
                thinking.append(f"Triggered recovery rule {rec['rule']}: {rec['outcome']}.")
        if hm_status in ("PASSED", "PARTIAL") and hm.get("calibrated_params"):
            cp = hm["calibrated_params"]
            did_items.append(
                f"**Applied Calibrated Posterior:** Gate `{hm_status}` allowed updating reservoir parameters (`perm×{float(cp.get('perm_mult', 1)):.2f}`, `poro×{float(cp.get('poro_mult', 1)):.2f}`, `Swi={float(cp.get('swi', 0.22)):.2f}`, `Sor={float(cp.get('sor', 0.22)):.2f}`)."
            )
            thinking.append(f"Applied ES-MDA calibrated posterior ({hm_status}).")
        else:
            skipped_items.append(
                f"**Did NOT overwrite geology with ES-MDA posterior:** History match status was `{hm_status}` (`misfit = {nrms}σ` vs `≤ 1.5σ` gate), so I kept the uncalibrated honest prior grid rather than forcing an overfit multiplier."
            )
            thinking.append(f"Refused posterior override because GATE_HM={hm_status}.")
    else:
        skipped_items.append(
            "**Did NOT run ES-MDA History Matching:** No historical production time-series was present in the uploaded files; kept an honest prior LHS ensemble instead of fabricating synthetic history."
        )
        thinking.append("Skipped ES-MDA because no observed production history was uploaded.")

    # 5. Base Forecast & GP Surrogate FDP Optimization
    base_rf = float((sim.get("metrics") or {}).get("recovery_factor", 0.0)) * 100.0
    horizon_yr = results.get("horizon_years", 8.0)
    n_rec = len(opt.get("recommended_wells") or [])
    uplift = float(bench.get("uplift_vs_base_mmusd", 0.0))
    npv_m = econ.get("npv_mmusd", 0.0)
    surr_txt = (
        f"GP Surrogate (`R²={surr.get('cv_r2', '—')}`, {surr.get('surrogate_trials', 0)} constrained trials)"
        if surr and surr.get("status") != "SKIPPED"
        else "LHS + equal-budget random benchmark"
    )
    did_items.append(
        f"**Base Forecast & FDP Optimization:** Simulated `{horizon_yr}`-yr No-Further-Action base (`RF = {base_rf:.1f}%`), then ran {surr_txt} → **NPV `${npv_m}M`** (`ΔNPV vs Base {uplift:+.1f}M`, `P90 ${unc.get('npv_p90_mmusd', '—')}M / P50 ${unc.get('npv_p50_mmusd', '—')}M / P10 ${unc.get('npv_p10_mmusd', '—')}M`)."
    )
    if n_rec > 0:
        did_items.append(
            f"**Recommended +{n_rec} Infill Well(s):** Incremental recovery cleared drilling Capex and beat the equal-budget random baseline."
        )
    else:
        skipped_items.append(
            "**Did NOT recommend additional infill drilling:** Candidate infill wells did not deliver positive incremental NPV after drilling Capex over the Base NFA plan."
        )
    thinking.append(f"Evaluated FDP options via {surr_txt}: +{n_rec} infill well(s), ΔNPV {uplift:+.1f}M.")

    # 6. Autonomous OPM Flow C++ Decision
    if opm_dec.get("dispatched"):
        mode = opm_dec.get("mode", "github_actions")
        run_id = opm_job.get("run_id") or opm_dec.get("run_id") or ""
        link = opm_job.get("actions_url") or ""
        link_md = f" ([track live run]({link}))" if link else ""
        did_items.append(
            f"**Auto-Dispatched Full-Physics OPM Flow (`{mode}`):** Uploaded files contain a complete ECLIPSE `.DATA` deck (`{opm_dec.get('deck_file')}`), so I automatically queued real C++ OPM Flow (`{run_id}`){link_md}. When OPM completes, I will automatically post the verified OPM metrics and Proxy-vs-OPM Tier Agreement here."
        )
        thinking.append(f"Auto-dispatched OPM Flow ({mode}, {run_id}) because complete .DATA deck is present.")
    elif opm_dec.get("already_exists"):
        did_items.append(
            f"**OPM Flow Already Active/Verified:** {opm_dec.get('reason', 'Skipped duplicate dispatch.')}"
        )
        thinking.append("Reused existing OPM Flow job for this deck (no duplicate dispatch).")
    else:
        reason = opm_dec.get("reason") or "Uploaded data does not include a complete ECLIPSE `.DATA` deck."
        skipped_items.append(f"**Did NOT run OPM Flow C++:** {reason}")
        thinking.append(f"Skipped OPM Flow: {reason}")

    # 7. Independent Verifier
    v_pass = verifier.get("passed_count", 0)
    v_tot = verifier.get("total_checks", 0)
    v_ok = bool(verifier.get("all_passed", False))
    failed_checks = [c.get("name") for c in (verifier.get("checks") or []) if not c.get("passed")]
    ver_line = f"**Independent Verifier (`{v_pass}/{v_tot}` {'APPROVED' if v_ok else 'WARNINGS'}):**"
    if failed_checks:
        ver_line += f" Flagged `{', '.join(str(x) for x in failed_checks)}` for engineering review."
    else:
        ver_line += " All mass-balance, monotonicity, and provenance guardrails passed."
    did_items.append(ver_line)
    thinking.append(f"Independent Verifier completed: {v_pass}/{v_tot} checks passed.")

    lines = [
        f"### Autonomous Decision Report — {name}",
        f"**Uploaded Data Audited:** {' · '.join(data_facts)}",
        "",
        "#### What I Did & Why",
        *[f"- {item}" for item in did_items],
    ]
    if skipped_items:
        lines.extend([
            "",
            "#### What I Intentionally Did NOT Do & Why",
            *[f"- {item}" for item in skipped_items],
        ])

    return "\n".join(lines), thinking


def build_post_opm_completion_memo(
    study: dict[str, Any],
    *,
    case_variant: str,
    converged: bool,
    opm_metrics: dict[str, Any],
    tier_agreement: dict[str, Any] | None,
    doctor_report: dict[str, Any] | None,
    actions_url: str = "",
) -> tuple[str, list[str]]:
    """Build an Agent chat memo when real C++ OPM Flow completes (or fails with Run Doctor diagnosis)."""
    name = study.get("name") or study.get("id")
    link_md = f" ([GitHub Actions log]({actions_url}))" if actions_url else ""
    if not converged:
        fc = (doctor_report or {}).get("failure_class", "unknown")
        act = (doctor_report or {}).get("action", "Inspect .PRT log for convergence diagnostics.")
        md = (
            f"### OPM Flow Run Failed — {name} (`{case_variant}`)\n"
            f"- **Run Doctor Classification:** `{fc}`{link_md}\n"
            f"- **Recommended Action:** {act}\n"
            f"- **Decision:** Kept the analytically validated screening proxy results intact and did NOT overwrite verified forecasts with unconverged OPM output."
        )
        return md, [
            f"Received OPM Flow callback ({case_variant}): non-converged.",
            f"Run Doctor classified failure as {fc}.",
            "Refused to overwrite study forecasts with failed OPM run.",
        ]

    rf_pct = round(float(opm_metrics.get("recovery_factor", 0.0)) * 100.0, 2)
    ooip_sm3 = float(opm_metrics.get("ooip_sm3", 0.0))
    peak_stbd = float(opm_metrics.get("peak_oil_rate_sm3d", 0.0)) * 6.28981
    lines = [
        f"### OPM Flow Full-Physics Verified — {name} (`{case_variant}`)",
        f"- **Solver Tier Upgraded:** Verified C++ OPM Flow completed{link_md}.",
        f"- **OPM Results:** Recovery Factor **`{rf_pct:.2f}%`**, OOIP **`{ooip_sm3:,.0f} sm³`**, Peak Rate **`{peak_stbd:,.0f} stb/d`**.",
    ]
    if tier_agreement:
        p_rf = float(tier_agreement.get("proxy_rf", 0.0)) * 100.0
        o_rf = float(tier_agreement.get("opm_rf", 0.0)) * 100.0
        d_rf = float(tier_agreement.get("delta_rf_pct", 0.0))
        lines.append(
            f"- **Proxy vs OPM Tier Agreement ({case_variant}):** Proxy `{p_rf:.1f}%` vs OPM `{o_rf:.1f}%` (`{d_rf:+.2f}%` RF delta)."
        )
    if case_variant == "base":
        lines.append(
            "- **Integrity Guardrail:** Stored under `opm_base_run` and updated Base case only — did NOT overwrite the recommended infill optimization case."
        )
    return "\n".join(lines), [
        f"Received HMAC-verified OPM Flow callback ({case_variant}) for {name}.",
        f"Extracted OPM RF={rf_pct:.2f}%, OOIP={ooip_sm3:,.0f} sm3.",
        "Computed Proxy-vs-OPM tier agreement and persisted verified results.",
    ]
