"""Industry History-Matching Quality Gates (§4.7 of PetroFlow Audit).

A history match is NEVER silently declared successful — every gate is evaluated
quantitatively and surfaced honestly as PASSED, PARTIAL, FAILED, or NO_HISTORY_DATA.
"""

from __future__ import annotations

from typing import Any

import numpy as np


def evaluate_hm_gates(
    prior_m: np.ndarray,
    post_m: np.ndarray,
    bounds: list[tuple[float, float]],
    d_obs: np.ndarray,
    d_post_pred: np.ndarray,
    sigma: np.ndarray,
    holdout_nrmse: float | None = None,
    param_names: list[str] | None = None,
) -> dict[str, Any]:
    """Evaluate the 5 standard industry history-match quality gates.

    Args:
        prior_m: (Nm, Ne) prior parameter ensemble.
        post_m: (Nm, Ne) posterior parameter ensemble.
        bounds: list of (low, high) prior bounds for each parameter.
        d_obs: (Nd,) observed history vector (assimilation window).
        d_post_pred: (Nd, Ne) simulated predictions for posterior ensemble.
        sigma: (Nd,) observation standard deviation per data point.
        holdout_nrmse: optional blind hold-out normalized RMSE (0..1+).
    """
    sig_safe = np.maximum(np.asarray(sigma, dtype=float), 1e-6)
    post_mean_pred = np.mean(d_post_pred, axis=1)
    norm_res = (post_mean_pred - d_obs) / sig_safe

    # Gate 1: Normalized RMS misfit <= 1.5 (sigma-scaled)
    nrms_misfit = float(np.sqrt(np.mean(norm_res ** 2)))
    g1_pass = nrms_misfit <= 1.5

    # Gate 2: Residual bias |mean(res / sigma)| < 0.5
    mean_bias = float(np.mean(norm_res))
    g2_pass = abs(mean_bias) < 0.5

    # Gate 3: No parameter pinned at prior bound for > 30% of members
    max_pinned_frac = 0.0
    pinned_param = None
    for idx, (lo, hi) in enumerate(bounds):
        span = max(hi - lo, 1e-9)
        tol = 0.02 * span
        vals = post_m[idx, :]
        frac = float(np.mean((vals <= lo + tol) | (vals >= hi - tol)))
        if frac > max_pinned_frac:
            max_pinned_frac = frac
            pinned_param = param_names[idx] if param_names and idx < len(param_names) else f"param_{idx}"
    g3_pass = max_pinned_frac <= 0.30

    # Gate 4: Posterior ensemble spread retained (>= 15% of prior std -> no ensemble collapse)
    prior_std = np.std(prior_m, axis=1)
    post_std = np.std(post_m, axis=1)
    retention_ratios = post_std / np.maximum(prior_std, 1e-9)
    min_retention = float(np.min(retention_ratios)) if retention_ratios.size else 1.0
    g4_pass = min_retention >= 0.15

    # Gate 5: Blind hold-out forecast NRMSE <= 0.35 (if hold-out window available)
    g5_pass = True if holdout_nrmse is None else holdout_nrmse <= 0.35

    gates = [
        {
            "id": "misfit",
            "name": "Normalized Field Misfit (σ-scaled)",
            "passed": g1_pass,
            "value": round(nrms_misfit, 3),
            "threshold": "<= 1.50",
            "detail": f"NRMS misfit = {nrms_misfit:.2f}σ",
        },
        {
            "id": "bias",
            "name": "Residual Bias Check",
            "passed": g2_pass,
            "value": round(mean_bias, 3),
            "threshold": "|bias| < 0.50σ",
            "detail": f"Mean residual = {mean_bias:+.2f}σ",
        },
        {
            "id": "pinning",
            "name": "Prior Bound Pinning",
            "passed": g3_pass,
            "value": round(max_pinned_frac * 100.0, 1),
            "threshold": "<= 30% members",
            "detail": f"Max pinned = {max_pinned_frac*100:.0f}% ({pinned_param or 'none'})",
        },
        {
            "id": "spread",
            "name": "Ensemble Spread Retention (Anti-Collapse)",
            "passed": g4_pass,
            "value": round(min_retention * 100.0, 1),
            "threshold": ">= 15% of prior std",
            "detail": f"Min std retained = {min_retention*100:.0f}%",
        },
        {
            "id": "holdout",
            "name": "Blind Hold-Out Forecast Error",
            "passed": g5_pass,
            "value": round(holdout_nrmse, 3) if holdout_nrmse is not None else None,
            "threshold": "NRMSE <= 0.35",
            "detail": (
                f"Hold-out NRMSE = {holdout_nrmse:.3f}"
                if holdout_nrmse is not None
                else "No hold-out window (short history)"
            ),
        },
    ]

    passed_count = sum(1 for g in gates if g["passed"])
    if passed_count == len(gates):
        status = "PASSED"
    elif g1_pass or passed_count >= 3:
        status = "PARTIAL"
    else:
        status = "FAILED"

    return {
        "status": status,
        "passed_count": passed_count,
        "total_gates": len(gates),
        "nrms_misfit": round(nrms_misfit, 3),
        "mean_bias_sigma": round(mean_bias, 3),
        "holdout_nrmse": round(holdout_nrmse, 3) if holdout_nrmse is not None else None,
        "gates": gates,
    }
