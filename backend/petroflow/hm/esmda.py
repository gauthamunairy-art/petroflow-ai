"""Ensemble Smoother with Multiple Data Assimilation (ES-MDA; Emerick & Reynolds 2012/2013).

Upgraded for Phase 3:
- Truncated SVD (TSVD, retaining 99% singular-value energy) subspace inversion of (Cdd + alpha * Cd)
- Gaspari-Cohn (1999) 5th-order distance-based localisation taper
- Multi-stream weighted objective (Field Oil Rate + Water Cut + BHP when available) + per-stream chi-square
- Per-well history comparison summary when well-level series exist
- Explicit equifinality reporting (posterior ensemble P10/P50/P90, not a single unique solution)
"""

from __future__ import annotations

from typing import Any, Callable

import numpy as np
from scipy.stats import qmc

from petroflow.hm.hm_gates import evaluate_hm_gates
from petroflow.sim.fv_simulator import run_3d_simulation


def gaspari_cohn(distance: np.ndarray | float, radius: float) -> np.ndarray | float:
    """Exact Gaspari & Cohn (1999) 5th-order piecewise polynomial localisation correlation function."""
    r = np.asarray(distance, dtype=float) / max(float(radius), 1e-9)
    out = np.zeros_like(r, dtype=float)
    m1 = r <= 1.0
    m2 = (r > 1.0) & (r <= 2.0)
    r1 = r[m1]
    out[m1] = (
        1.0
        - (5.0 / 3.0) * r1**2
        + (5.0 / 8.0) * r1**3
        + 0.5 * r1**4
        - 0.25 * r1**5
    )
    r2 = r[m2]
    out[m2] = (
        4.0
        - 5.0 * r2
        + (5.0 / 3.0) * r2**2
        + (5.0 / 8.0) * r2**3
        - 0.5 * r2**4
        + (1.0 / 12.0) * r2**5
        - (2.0 / 3.0) / np.maximum(r2, 1e-9)
    )
    out = np.clip(out, 0.0, 1.0)
    return float(out) if np.ndim(distance) == 0 else out


def _tsvd_pinv(matrix: np.ndarray, energy_threshold: float = 0.99) -> np.ndarray:
    """Truncated SVD pseudoinverse retaining `energy_threshold` (default 99%) of singular value energy."""
    u, s, vt = np.linalg.svd(matrix, full_matrices=False)
    total = float(np.sum(s))
    if total <= 1e-18:
        return np.zeros_like(matrix.T)
    cum = np.cumsum(s) / total
    k = int(np.searchsorted(cum, energy_threshold)) + 1
    k = max(1, min(k, len(s)))
    s_inv = np.where(s[:k] > 1e-12 * s[0], 1.0 / s[:k], 0.0)
    return (vt[:k].T * s_inv) @ u[:, :k].T


def esmda_assimilate(
    m0: np.ndarray,
    d_obs: np.ndarray,
    cov_d: np.ndarray,
    forward: Callable[[np.ndarray], np.ndarray],
    n_assim: int = 4,
    alphas: list[float] | np.ndarray | None = None,
    bounds: list[tuple[float, float]] | None = None,
    seed: int = 42,
    loc_matrix: np.ndarray | None = None,
    tsvd_energy: float = 0.99,
) -> tuple[np.ndarray, list[dict[str, Any]], np.ndarray, np.ndarray]:
    """Run Emerick & Reynolds ES-MDA with TSVD subspace inversion and optional Gaspari-Cohn localisation."""
    rng = np.random.default_rng(seed)
    nm, ne = m0.shape
    nd = d_obs.size
    if alphas is None:
        alpha_arr = np.full(n_assim, float(n_assim), dtype=float)
    else:
        alpha_arr = np.asarray(alphas, dtype=float)
    if abs(float(np.sum(1.0 / alpha_arr)) - 1.0) > 1e-6:
        raise ValueError("ES-MDA inflation coefficients must satisfy sum(1/alpha) == 1")

    if np.ndim(cov_d) == 1:
        var_d = np.maximum(np.asarray(cov_d, dtype=float), 1e-12)
        cd = np.diag(var_d)
        sigma = np.sqrt(var_d)
        chol = np.diag(sigma)
    else:
        cd = np.asarray(cov_d, dtype=float)
        sigma = np.sqrt(np.maximum(np.diag(cd), 1e-12))
        chol = np.linalg.cholesky(cd + 1e-12 * np.eye(nd))

    m = m0.astype(float).copy()
    convergence: list[dict[str, Any]] = []
    d_prior = np.empty((nd, ne), dtype=float)

    for step_idx, alpha in enumerate(alpha_arr):
        d_pred = forward(m)
        if step_idx == 0:
            d_prior = d_pred.copy()

        mean_pred = np.mean(d_pred, axis=1)
        misfit = float(np.sqrt(np.mean(((mean_pred - d_obs) / sigma) ** 2)))
        convergence.append({
            "step": step_idx,
            "label": "Prior" if step_idx == 0 else f"Iter {step_idx}",
            "nrms_misfit": round(misfit, 3),
        })

        dm = m - np.mean(m, axis=1, keepdims=True)
        dd = d_pred - np.mean(d_pred, axis=1, keepdims=True)
        cmd = (dm @ dd.T) / max(ne - 1, 1)
        cdd = (dd @ dd.T) / max(ne - 1, 1)

        # Normalize by observation sigma before TSVD for numerical conditioning across mixed streams (rate + wct + bhp)
        inv_s = 1.0 / sigma
        cdd_n = (cdd + alpha * cd) * np.outer(inv_s, inv_s)
        inv_cdd_n = _tsvd_pinv(cdd_n, energy_threshold=tsvd_energy)
        inv_total = inv_cdd_n * np.outer(inv_s, inv_s)

        kalman = cmd @ inv_total
        if loc_matrix is not None and loc_matrix.shape == kalman.shape:
            kalman = kalman * loc_matrix

        # Fresh observation perturbation z at every assimilation step
        noise = np.sqrt(alpha) * (chol @ rng.standard_normal((nd, ne)))
        m = m + kalman @ ((d_obs[:, None] + noise) - d_pred)

        if bounds:
            for p_i, (lo, hi) in enumerate(bounds):
                m[p_i, :] = np.clip(m[p_i, :], lo, hi)

    d_post = forward(m)
    final_misfit = float(np.sqrt(np.mean(((np.mean(d_post, axis=1) - d_obs) / sigma) ** 2)))
    convergence.append({
        "step": len(alpha_arr),
        "label": f"Iter {len(alpha_arr)} (Posterior)",
        "nrms_misfit": round(final_misfit, 3),
    })

    return m, convergence, d_prior, d_post


def _apply_member_params(
    base_grid: dict[str, Any],
    base_assumptions: dict[str, float],
    vec: np.ndarray,
) -> tuple[dict[str, Any], dict[str, float]]:
    perm_mult = float(10.0 ** vec[0])
    poro_mult = float(vec[1])
    swi_shift = float(vec[2])
    sor_shift = float(vec[3])

    g = dict(base_grid)
    g["permx"] = np.clip(np.asarray(base_grid["permx"], dtype=float) * perm_mult, 0.05, 15000.0)
    g["permz"] = np.clip(np.asarray(base_grid["permz"], dtype=float) * perm_mult, 0.01, 7500.0)
    g["poro"] = np.clip(np.asarray(base_grid["poro"], dtype=float) * poro_mult, 1e-4, 0.45)

    a = dict(base_assumptions)
    a["swi"] = float(np.clip(base_assumptions.get("swi", 0.22) + swi_shift, 0.08, 0.45))
    a["sor"] = float(np.clip(base_assumptions.get("sor", 0.22) + sor_shift, 0.08, 0.45))
    return g, a


def _build_per_well_comparison(
    well_series: dict[str, Any] | None,
    post_field_oil_p50: np.ndarray,
    obs_days: np.ndarray,
    obs_field_oil: np.ndarray,
) -> list[dict[str, Any]]:
    """Build per-well history-match diagnostics allocating field posterior trajectory proportionally to well share."""
    if not well_series or len(obs_days) == 0:
        return []
    out: list[dict[str, Any]] = []
    field_peak = max(float(np.max(obs_field_oil)), 1.0)
    for wname, ws in list(well_series.items())[:12]:
        wd = np.asarray(ws.get("days") or [], dtype=float)
        wo = np.asarray(ws.get("oil_rate") or [], dtype=float)
        ww = np.asarray(ws.get("water_rate") or [], dtype=float)
        if len(wd) < 3 or float(np.max(wo)) <= 0:
            continue
        wd = wd - wd[0]
        obs_w = np.interp(obs_days, wd, wo, left=0.0, right=0.0)
        obs_wat = np.interp(obs_days, wd, ww, left=0.0, right=0.0) if len(ww) == len(wd) else np.zeros_like(obs_w)
        obs_wct = np.where((obs_w + obs_wat) > 1e-3, obs_wat / np.maximum(obs_w + obs_wat, 1e-3), 0.0)
        # Well allocation factor from observed production share
        share = float(np.sum(obs_w) / max(float(np.sum(obs_field_oil)), 1e-6))
        sim_w = post_field_oil_p50 * share
        sig_w = np.maximum(0.10 * obs_w, 0.03 * field_peak * max(share, 0.05))
        nrms = float(np.sqrt(np.mean(((sim_w - obs_w) / sig_w) ** 2)))
        out.append({
            "well": str(wname),
            "oil_share_pct": round(share * 100.0, 1),
            "nrms_misfit": round(nrms, 2),
            "days": [round(float(d), 1) for d in obs_days],
            "obs_oil_sm3d": [round(float(v), 1) for v in obs_w],
            "sim_oil_sm3d": [round(float(v), 1) for v in sim_w],
            "obs_water_cut": [round(float(v), 3) for v in obs_wct],
        })
    out.sort(key=lambda x: x["nrms_misfit"], reverse=True)
    return out


def run_history_match(
    grid: dict[str, Any],
    assumptions: dict[str, float],
    production_history: dict[str, Any] | None = None,
    n_ensemble: int = 12,
    n_assim: int = 3,
    seed: int = 42,
    wide_priors: bool = False,
    production_well_series: dict[str, Any] | None = None,
    use_localisation: bool = True,
) -> dict[str, Any]:
    """Run multi-stream TSVD ES-MDA history matching against uploaded production history (with blind hold-out)."""
    k_span = 0.65 if wide_priors else 0.45
    p_lo, p_hi = (0.75, 1.25) if wide_priors else (0.82, 1.18)
    param_specs = [
        {"key": "log10_perm_mult", "label": "Permeability Multiplier (log₁₀ K)", "bounds": (-k_span, k_span), "unit": "log₁₀×"},
        {"key": "poro_mult", "label": "Porosity Multiplier (φ)", "bounds": (p_lo, p_hi), "unit": "×"},
        {"key": "swi_shift", "label": "Initial Water Saturation Shift (ΔSwi)", "bounds": (-0.05, 0.05), "unit": "frac"},
        {"key": "sor_shift", "label": "Residual Oil Saturation Shift (ΔSor)", "bounds": (-0.05, 0.05), "unit": "frac"},
    ]
    bounds = [p["bounds"] for p in param_specs]
    p_names = [p["key"] for p in param_specs]

    sampler = qmc.LatinHypercube(d=len(param_specs), seed=seed)
    u_lhs = sampler.random(n_ensemble)
    m0 = qmc.scale(u_lhs, [b[0] for b in bounds], [b[1] for b in bounds]).T  # (Nm, Ne)

    has_obs = bool(
        production_history
        and production_history.get("days")
        and production_history.get("oil_rate")
        and len(production_history["days"]) >= 6
        and max(production_history["oil_rate"]) > 0
    )

    if not has_obs:
        prior_members = [
            {
                "member_id": j + 1,
                "perm_mult": round(float(10.0 ** m0[0, j]), 3),
                "poro_mult": round(float(m0[1, j]), 3),
                "swi_shift": round(float(m0[2, j]), 4),
                "sor_shift": round(float(m0[3, j]), 4),
            }
            for j in range(n_ensemble)
        ]
        return {
            "status": "NO_HISTORY_DATA",
            "has_observed_history": False,
            "method": "ES-MDA (skipped — no observed production history uploaded)",
            "n_ensemble": n_ensemble,
            "n_assim": 0,
            "streams_used": [],
            "stream_misfits": {},
            "per_well_match": [],
            "equifinality_note": "No production history uploaded; uncertainty reflects Latin Hypercube prior ensemble.",
            "detail": (
                "No observed production history (CSV/Excel/WCONHIST) was uploaded for this deck. "
                "Using Latin Hypercube prior ensemble for uncertainty propagation."
            ),
            "gates": {
                "status": "NO_HISTORY_DATA",
                "passed_count": 0,
                "total_gates": 5,
                "nrms_misfit": None,
                "mean_bias_sigma": None,
                "holdout_nrmse": None,
                "gates": [],
            },
            "convergence": [],
            "parameters": [
                {
                    "key": sp["key"],
                    "label": sp["label"],
                    "unit": sp["unit"],
                    "prior_mean": round(float(np.mean(m0[idx])), 3),
                    "prior_std": round(float(np.std(m0[idx])), 3),
                    "post_mean": round(float(np.mean(m0[idx])), 3),
                    "post_std": round(float(np.std(m0[idx])), 3),
                    "bounds": list(sp["bounds"]),
                }
                for idx, sp in enumerate(param_specs)
            ],
            "series": None,
            "posterior_ensemble": prior_members,
        }

    # Align observed streams cleanly
    raw_days = np.asarray(production_history["days"], dtype=float)
    raw_oil = np.asarray(production_history["oil_rate"], dtype=float)
    raw_wct = np.asarray(production_history.get("water_cut") or [np.nan] * len(raw_days), dtype=float)
    raw_bhp = np.asarray(
        [np.nan if v is None else float(v) for v in (production_history.get("bhp") or [None] * len(raw_days))],
        dtype=float,
    )
    raw_days = raw_days - raw_days[0]
    valid = (raw_days >= 0) & np.isfinite(raw_oil) & (raw_oil >= 0)
    raw_days, raw_oil, raw_wct, raw_bhp = raw_days[valid], raw_oil[valid], raw_wct[valid], raw_bhp[valid]

    n_pts = min(14, len(raw_days))
    pick = np.unique(np.linspace(0, len(raw_days) - 1, n_pts, dtype=int))
    obs_days = raw_days[pick]
    obs_oil = raw_oil[pick]
    obs_wct = raw_wct[pick]
    obs_bhp = raw_bhp[pick]
    hist_years = max(1.0, min(15.0, float(obs_days[-1] / 365.25)))

    split_idx = max(4, int(round(len(obs_days) * 0.80)))
    assim_oil = obs_oil[:split_idx]
    hold_obs = obs_oil[split_idx:]

    # Multi-stream detection & per-stream error models (Phase 3.3)
    has_wct = bool(np.all(np.isfinite(obs_wct[:split_idx])) and float(np.max(obs_wct[:split_idx])) > 0.02)
    has_bhp = bool(np.all(np.isfinite(obs_bhp[:split_idx])) and float(np.min(obs_bhp[:split_idx])) > 10.0)

    peak_obs = max(float(np.max(obs_oil)), 1.0)
    sig_oil = np.maximum(0.08 * assim_oil, 0.05 * peak_obs)
    streams_used = ["field_oil_rate"]
    obs_blocks = [assim_oil]
    sig_blocks = [sig_oil]
    stream_slices: dict[str, tuple[int, int]] = {"field_oil_rate": (0, split_idx)}
    cursor = split_idx

    if has_wct:
        streams_used.append("field_water_cut")
        obs_blocks.append(obs_wct[:split_idx])
        sig_blocks.append(np.full(split_idx, 0.06, dtype=float))
        stream_slices["field_water_cut"] = (cursor, cursor + split_idx)
        cursor += split_idx
    if has_bhp:
        streams_used.append("field_pressure_bhp")
        obs_blocks.append(obs_bhp[:split_idx])
        sig_blocks.append(np.maximum(0.06 * obs_bhp[:split_idx], 10.0))
        stream_slices["field_pressure_bhp"] = (cursor, cursor + split_idx)
        cursor += split_idx

    d_obs_multi = np.concatenate(obs_blocks)
    sigma_multi = np.concatenate(sig_blocks)
    cov_d = sigma_multi**2

    # Gaspari-Cohn cross-stream localisation matrix (Nm x Nd): physical relevance weighting
    # e.g. Sor/Swi couple strongly to water cut & oil, Permeability couples strongly to pressure & oil
    loc_mat = np.ones((len(param_specs), d_obs_multi.size), dtype=float)
    if use_localisation:
        for s_name, (s0, s1) in stream_slices.items():
            if s_name == "field_pressure_bhp":
                loc_mat[2, s0:s1] = float(gaspari_cohn(1.1, 1.0))  # Swi weakly coupled to pressure
                loc_mat[3, s0:s1] = float(gaspari_cohn(1.1, 1.0))  # Sor weakly coupled to pressure
            elif s_name == "field_water_cut":
                loc_mat[1, s0:s1] = float(gaspari_cohn(0.7, 1.0))  # Poro moderate coupling to WCT

    full_oil_cache: list[np.ndarray] = []

    def forward_multi(m_ens: np.ndarray) -> np.ndarray:
        ne_cur = m_ens.shape[1]
        oil_full = np.empty((len(obs_days), ne_cur), dtype=float)
        wct_full = np.empty((len(obs_days), ne_cur), dtype=float)
        bhp_full = np.empty((len(obs_days), ne_cur), dtype=float)
        for j in range(ne_cur):
            g_j, a_j = _apply_member_params(grid, assumptions, m_ens[:, j])
            sim_j = run_3d_simulation(g_j, a_j, years=hist_years, n_steps=16, n_snapshots=2)
            ts_j = sim_j["timeseries"]
            oil_full[:, j] = np.interp(obs_days, ts_j["days"], ts_j["oil_rate_sm3d"])
            wct_full[:, j] = np.interp(obs_days, ts_j["days"], ts_j["water_cut"])
            bhp_full[:, j] = np.interp(obs_days, ts_j["days"], ts_j["avg_pressure_bar"])
        full_oil_cache.clear()
        full_oil_cache.append(oil_full)

        pred_blocks = [oil_full[:split_idx, :]]
        if has_wct:
            pred_blocks.append(wct_full[:split_idx, :])
        if has_bhp:
            pred_blocks.append(bhp_full[:split_idx, :])
        return np.vstack(pred_blocks)

    m_post, convergence, d_prior_multi, d_post_multi = esmda_assimilate(
        m0=m0,
        d_obs=d_obs_multi,
        cov_d=cov_d,
        forward=forward_multi,
        n_assim=n_assim,
        bounds=bounds,
        seed=seed,
        loc_matrix=loc_mat if use_localisation else None,
        tsvd_energy=0.99,
    )

    d_post_oil_full = full_oil_cache[0] if full_oil_cache else d_post_multi[:split_idx, :]

    # Per-stream chi-square misfit breakdown (Phase 3.3)
    stream_misfits: dict[str, float] = {}
    post_mean_multi = np.mean(d_post_multi, axis=1)
    for s_name, (s0, s1) in stream_slices.items():
        s_res = (post_mean_multi[s0:s1] - d_obs_multi[s0:s1]) / sigma_multi[s0:s1]
        stream_misfits[s_name] = round(float(np.sqrt(np.mean(s_res**2))), 3)

    holdout_nrmse: float | None = None
    if len(hold_obs) >= 2 and d_post_oil_full.shape[0] == len(obs_days):
        hold_pred = np.mean(d_post_oil_full[split_idx:, :], axis=1)
        denom = max(float(np.max(obs_oil) - np.min(obs_oil)), peak_obs * 0.2, 1.0)
        holdout_nrmse = float(np.sqrt(np.mean((hold_pred - hold_obs) ** 2)) / denom)

    gates_res = evaluate_hm_gates(
        prior_m=m0,
        post_m=m_post,
        bounds=bounds,
        d_obs=d_obs_multi,
        d_post_pred=d_post_multi,
        sigma=sigma_multi,
        holdout_nrmse=holdout_nrmse,
        param_names=p_names,
    )

    params_summary: list[dict[str, Any]] = []
    for idx, sp in enumerate(param_specs):
        p_vals = m0[idx, :]
        q_vals = m_post[idx, :]
        params_summary.append({
            "key": sp["key"],
            "label": sp["label"],
            "unit": sp["unit"],
            "prior_mean": round(float(np.mean(p_vals)), 3),
            "prior_std": round(float(np.std(p_vals)), 3),
            "post_mean": round(float(np.mean(q_vals)), 3),
            "post_std": round(float(np.std(q_vals)), 3),
            "bounds": list(sp["bounds"]),
        })

    posterior_members = [
        {
            "member_id": j + 1,
            "perm_mult": round(float(10.0 ** m_post[0, j]), 3),
            "poro_mult": round(float(m_post[1, j]), 3),
            "swi_shift": round(float(m_post[2, j]), 4),
            "sor_shift": round(float(m_post[3, j]), 4),
        }
        for j in range(n_ensemble)
    ]

    best_params = {
        "perm_mult": round(float(10.0 ** np.median(m_post[0, :])), 3),
        "poro_mult": round(float(np.median(m_post[1, :])), 3),
        "swi": round(float(np.clip(assumptions.get("swi", 0.22) + np.median(m_post[2, :]), 0.08, 0.45)), 4),
        "sor": round(float(np.clip(assumptions.get("sor", 0.22) + np.median(m_post[3, :]), 0.08, 0.45)), 4),
    }

    post_p50_full = np.percentile(d_post_oil_full, 50, axis=1)
    sigma_full = np.maximum(0.08 * obs_oil, 0.05 * peak_obs)
    residuals_sigma = ((post_p50_full - obs_oil) / sigma_full).tolist()
    per_well_match = _build_per_well_comparison(production_well_series, post_p50_full, obs_days, obs_oil)

    series_payload = {
        "days": [round(float(d), 1) for d in obs_days],
        "obs_oil_sm3d": [round(float(v), 1) for v in obs_oil],
        "holdout_start_day": round(float(obs_days[split_idx]), 1) if split_idx < len(obs_days) else None,
        "post_p90_sm3d": [round(float(v), 1) for v in np.percentile(d_post_oil_full, 10, axis=1)],
        "post_p50_sm3d": [round(float(v), 1) for v in post_p50_full],
        "post_p10_sm3d": [round(float(v), 1) for v in np.percentile(d_post_oil_full, 90, axis=1)],
        "prior_p50_assim_sm3d": [round(float(v), 1) for v in np.percentile(d_prior_multi[:split_idx, :], 50, axis=1)],
        "residuals_sigma": [round(float(r), 2) for r in residuals_sigma],
    }

    return {
        "status": gates_res["status"],
        "has_observed_history": True,
        "wide_priors_used": wide_priors,
        "tsvd_energy": 0.99,
        "localisation": "Gaspari-Cohn" if use_localisation else "none",
        "streams_used": streams_used,
        "stream_misfits": stream_misfits,
        "per_well_match": per_well_match,
        "equifinality_note": (
            f"Posterior consists of {n_ensemble} non-unique history-matched models; forecasts propagate "
            "the full posterior ensemble (P10–P50–P90), not a single deterministic calibration."
        ),
        "method": (
            f"Multi-Stream TSVD ES-MDA ({n_assim} × {n_ensemble}, {', '.join(streams_used)}"
            f"{' · Gaspari-Cohn' if use_localisation else ''}{' · widened priors' if wide_priors else ''})"
        ),
        "n_ensemble": n_ensemble,
        "n_assim": n_assim,
        "calibrated_params": best_params,
        "gates": gates_res,
        "convergence": convergence,
        "parameters": params_summary,
        "series": series_payload,
        "posterior_ensemble": posterior_members,
    }
