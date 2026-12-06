"""Phase 3.1: Pre-History-Match Sensitivity Screening Stage (LHS + Standardized Regression).

Screens 6 subsurface parameters (log10 PERM, PORO, Swi, Sor, Kv/Kh ratio, Producer BHP/Skin)
BEFORE spending ES-MDA ensemble runs, ranking each parameter's standardized impact on
cumulative oil, water cut, and (when history exists) field misfit.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from scipy.stats import qmc

from petroflow.sim.fv_simulator import run_3d_simulation


CANDIDATE_PARAMS = [
    {"key": "log10_perm_mult", "label": "Permeability (log10 K)", "bounds": (-0.45, 0.45), "unit": "log10x"},
    {"key": "poro_mult", "label": "Porosity Multiplier", "bounds": (0.82, 1.18), "unit": "x"},
    {"key": "swi_shift", "label": "Connate Water Shift (dSwi)", "bounds": (-0.05, 0.05), "unit": "frac"},
    {"key": "sor_shift", "label": "Residual Oil Shift (dSor)", "bounds": (-0.05, 0.05), "unit": "frac"},
    {"key": "kv_kh_mult", "label": "Vertical Anisotropy (Kv/Kh)", "bounds": (0.4, 2.0), "unit": "x"},
    {"key": "bhp_scale_prod", "label": "Well Productivity / BHP Scale", "bounds": (0.85, 1.15), "unit": "x"},
]


def run_sensitivity_screening(
    grid: dict[str, Any],
    assumptions: dict[str, float],
    production_history: dict[str, Any] | None = None,
    *,
    n_samples: int = 10,
    horizon_years: float = 5.0,
    seed: int = 42,
) -> dict[str, Any]:
    """Run Latin Hypercube sensitivity screening and rank parameter influence via Standardized Regression."""
    d = len(CANDIDATE_PARAMS)
    n = max(d + 2, int(n_samples))
    lhs = qmc.LatinHypercube(d=d, seed=seed)
    u = lhs.random(n)
    lo = [p["bounds"][0] for p in CANDIDATE_PARAMS]
    hi = [p["bounds"][1] for p in CANDIDATE_PARAMS]
    X = qmc.scale(u, lo, hi)  # (n, d)

    has_obs = bool(
        production_history
        and production_history.get("days")
        and production_history.get("oil_rate")
        and len(production_history["days"]) >= 4
        and max(production_history["oil_rate"]) > 0
    )
    if has_obs:
        obs_days = np.asarray(production_history["days"], dtype=float)
        obs_days = obs_days - obs_days[0]
        obs_oil = np.asarray(production_history["oil_rate"], dtype=float)
        sim_years = max(1.0, min(12.0, float(obs_days[-1] / 365.25)))
        peak_obs = max(float(np.max(obs_oil)), 1.0)
        sigma = np.maximum(0.08 * obs_oil, 0.05 * peak_obs)
    else:
        obs_days = np.array([])
        obs_oil = np.array([])
        sigma = np.array([])
        sim_years = max(1.5, min(8.0, float(horizon_years)))

    y_primary = np.zeros(n, dtype=float)  # misfit if obs else cum_oil_sm3
    y_wct = np.zeros(n, dtype=float)

    for i in range(n):
        perm_m = float(10.0 ** X[i, 0])
        poro_m = float(X[i, 1])
        swi_s = float(X[i, 2])
        sor_s = float(X[i, 3])
        kv_m = float(X[i, 4])
        bhp_s = float(X[i, 5])

        g = dict(grid)
        g["permx"] = np.clip(np.asarray(grid["permx"], dtype=float) * perm_m, 0.05, 15000.0)
        g["permz"] = np.clip(np.asarray(grid["permz"], dtype=float) * perm_m * kv_m, 0.01, 7500.0)
        g["poro"] = np.clip(np.asarray(grid["poro"], dtype=float) * poro_m, 1e-4, 0.45)
        a = dict(assumptions)
        a["swi"] = float(np.clip(assumptions.get("swi", 0.22) + swi_s, 0.08, 0.45))
        a["sor"] = float(np.clip(assumptions.get("sor", 0.22) + sor_s, 0.08, 0.45))

        sim = run_3d_simulation(g, a, years=sim_years, n_steps=12, n_snapshots=2, bhp_scale_prod=bhp_s)
        ts = sim["timeseries"]
        y_wct[i] = float(sim["metrics"]["final_water_cut"])
        if has_obs:
            pred = np.interp(obs_days, ts["days"], ts["oil_rate_sm3d"])
            y_primary[i] = float(np.sqrt(np.mean(((pred - obs_oil) / sigma) ** 2)))
        else:
            y_primary[i] = float(sim["metrics"].get("cum_oil_sm3", ts["cum_oil_sm3"][-1] if ts["cum_oil_sm3"] else 0.0))

    # Standardized Regression Coefficients (SRC) with small Ridge stabilization
    Xz = (X - np.mean(X, axis=0)) / np.maximum(np.std(X, axis=0), 1e-9)
    y_std = float(np.std(y_primary))
    yz = (y_primary - np.mean(y_primary)) / max(y_std, 1e-9)
    beta = np.linalg.solve(Xz.T @ Xz + 0.15 * np.eye(d), Xz.T @ yz)
    abs_beta = np.abs(beta)
    total_abs = float(np.sum(abs_beta)) or 1.0

    ranking: list[dict[str, Any]] = []
    for idx, p in enumerate(CANDIDATE_PARAMS):
        share = float(abs_beta[idx] / total_abs)
        ranking.append({
            "key": p["key"],
            "label": p["label"],
            "unit": p["unit"],
            "src": round(float(beta[idx]), 3),
            "importance_pct": round(share * 100.0, 1),
            "influential": share >= 0.10,
        })
    ranking.sort(key=lambda r: abs(r["src"]), reverse=True)
    influential = [r["key"] for r in ranking if r["influential"]] or [ranking[0]["key"], ranking[1]["key"]]

    return {
        "method": "Latin Hypercube + Standardized Regression (SRC)",
        "target": "field_misfit_sigma" if has_obs else "cumulative_oil_sm3",
        "n_samples": n,
        "ranking": ranking,
        "influential_params": influential,
        "summary": f"Top drivers: {', '.join(r['label'] + ' (' + str(r['importance_pct']) + '%)' for r in ranking[:3])}",
    }
