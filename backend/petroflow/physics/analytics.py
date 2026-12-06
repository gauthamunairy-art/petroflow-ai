"""Deterministic petroleum engineering physics models (pure NumPy/SciPy, zero LLM/web imports).

All equations follow SPE standard references (Standing, Beggs-Robinson, Corey, Buckley-Leverett/Welge,
Vogel, Peaceman, Joshi, Arps, Havlena-Odeh, Dykstra-Parsons, Minimum Curvature, CRM).
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
from scipy.optimize import least_squares, minimize

from petroflow.core.units import BBL_M3, YEAR_DAYS


# ---------------------------------------------------------------------------
# 1. Volumetrics
# ---------------------------------------------------------------------------
def ooip_field_stb(area_acres: float, h_ft: float, phi: float, swi: float, boi: float) -> float:
    return 7758.0 * area_acres * h_ft * phi * (1.0 - swi) / boi


def ooip_metric_sm3(pore_vol_m3: float, swi: float, boi: float) -> float:
    return pore_vol_m3 * (1.0 - swi) / boi


# ---------------------------------------------------------------------------
# 2. Heterogeneity: Dykstra-Parsons Vdp & Lorenz Coefficient
# ---------------------------------------------------------------------------
def heterogeneity_metrics(permeability: np.ndarray) -> dict[str, float]:
    k = np.asarray(permeability, dtype=float).ravel()
    k = k[np.isfinite(k) & (k > 0)]
    if len(k) < 2:
        return {"vdp": 0.0, "lorenz": 0.0, "k_p50": float(k[0]) if len(k) else 0.0, "k_p84": float(k[0]) if len(k) else 0.0}
    k50 = float(np.percentile(k, 50))
    k84_low = float(np.percentile(k, 15.865))  # 84.1% of samples have k >= k84_low
    vdp = max(0.0, min(0.99, (k50 - k84_low) / max(k50, 1e-12)))

    k_desc = np.sort(k)[::-1]
    cum_flow = np.cumsum(k_desc) / np.sum(k_desc)
    cum_h = np.linspace(1.0 / len(k_desc), 1.0, len(k_desc))
    area = float(np.trapezoid(cum_flow, cum_h))
    lorenz = max(0.0, min(1.0, 2.0 * (area - 0.5)))
    return {
        "vdp": round(vdp, 4),
        "lorenz": round(lorenz, 4),
        "k_p50": round(k50, 3),
        "k_p84": round(k84_low, 3),
    }


# ---------------------------------------------------------------------------
# 3. Buckley-Leverett & Welge Tangent (Corey relative permeability)
# ---------------------------------------------------------------------------
def buckley_leverett_analysis(
    swc: float = 0.20,
    sor: float = 0.20,
    krw_max: float = 0.35,
    kro_max: float = 0.85,
    nw: float = 2.0,
    no: float = 2.0,
    mu_w: float = 0.45,
    mu_o: float = 1.5,
    n_pts: int = 81,
) -> dict[str, Any]:
    sw = np.linspace(swc, 1.0 - sor, n_pts)
    se = np.clip((sw - swc) / max(1.0 - swc - sor, 1e-6), 0.0, 1.0)
    krw = krw_max * np.power(se, nw)
    kro = kro_max * np.power(1.0 - se, no)

    mob_ratio = (kro * mu_w) / np.maximum(krw * mu_o, 1e-12)
    fw = np.where(krw <= 1e-12, 0.0, 1.0 / (1.0 + mob_ratio))
    fw[0] = 0.0
    fw[-1] = 1.0

    # Welge tangent: maximize slope (fw - 0) / (sw - swc)
    slopes = np.zeros_like(sw)
    slopes[1:] = fw[1:] / np.maximum(sw[1:] - swc, 1e-9)
    idx_f = int(np.argmax(slopes))
    swf = float(sw[idx_f])
    fwf = float(fw[idx_f])
    slope_f = float(slopes[idx_f])
    sw_avg_bt = min(1.0 - sor, swc + 1.0 / max(slope_f, 1e-6))
    pv_bt = 1.0 / max(slope_f, 1e-6)
    rec_bt = (sw_avg_bt - swc) / max(1.0 - swc, 1e-6)

    return {
        "sw": [round(float(x), 4) for x in sw],
        "fw": [round(float(x), 4) for x in fw],
        "krw": [round(float(x), 4) for x in krw],
        "kro": [round(float(x), 4) for x in kro],
        "tangent_line": {
            "x": [round(swc, 4), round(swf, 4), round(sw_avg_bt, 4)],
            "y": [0.0, round(fwf, 4), 1.0],
        },
        "sw_front": round(swf, 4),
        "fw_front": round(fwf, 4),
        "sw_avg_breakthrough": round(sw_avg_bt, 4),
        "pv_breakthrough": round(pv_bt, 4),
        "recovery_at_breakthrough": round(rec_bt, 4),
        "mobility_ratio": round((krw_max / mu_w) / max(kro_max / mu_o, 1e-9), 3),
    }


# ---------------------------------------------------------------------------
# 4. Vogel IPR & Peaceman Well Index
# ---------------------------------------------------------------------------
def vogel_ipr_curve(
    p_res_bar: float,
    q_test_sm3d: float,
    pwf_test_bar: float,
    n_pts: int = 31,
) -> dict[str, Any]:
    p_res = max(float(p_res_bar), 10.0)
    pwf_t = max(0.0, min(float(pwf_test_bar), p_res * 0.95))
    denom = 1.0 - 0.2 * (pwf_t / p_res) - 0.8 * ((pwf_t / p_res) ** 2)
    qmax = float(q_test_sm3d) / max(denom, 1e-6)
    pwf = np.linspace(0.0, p_res, n_pts)
    ratio = pwf / p_res
    q = qmax * (1.0 - 0.2 * ratio - 0.8 * (ratio ** 2))
    j_linear = qmax * 1.8 / p_res
    return {
        "p_res_bar": round(p_res, 2),
        "qmax_sm3d": round(qmax, 2),
        "productivity_index_sm3d_bar": round(j_linear, 4),
        "pwf_bar": [round(float(x), 2) for x in pwf],
        "oil_rate_sm3d": [round(float(x), 2) for x in q],
        "operating_point": {
            "pwf_bar": round(pwf_t, 2),
            "oil_rate_sm3d": round(float(q_test_sm3d), 2),
        },
    }


def peaceman_ro_m(dx: float, dy: float, kx: float, ky: float) -> float:
    r = max(ky / max(kx, 1e-30), 1e-6)
    num = 0.28 * math.sqrt(math.sqrt(r) * dx * dx + math.sqrt(1.0 / r) * dy * dy)
    den = (r ** 0.25) + ((1.0 / r) ** 0.25)
    return num / den


# ---------------------------------------------------------------------------
# 5. Arps Decline Curve Analysis (DCA) + Bootstrap P90 / P50 / P10 Forecast
# ---------------------------------------------------------------------------
def arps_rate(t_yr: np.ndarray, qi: float, di: float, b: float) -> np.ndarray:
    t = np.maximum(np.asarray(t_yr, dtype=float), 0.0)
    if abs(b) < 1e-5:
        return qi * np.exp(-di * t)
    return qi * np.power(np.maximum(1.0 + b * di * t, 1e-9), -1.0 / b)


def fit_arps_forecast(
    days: list[float],
    rates_sm3d: list[float],
    forecast_years: float = 10.0,
    econ_limit_sm3d: float = 5.0,
    seed: int = 42,
) -> dict[str, Any]:
    """Fit modified Arps hyperbolic decline to real history (post-peak) and forecast with P90/P50/P10."""
    t_all = np.asarray(days, dtype=float)
    q_all = np.asarray(rates_sm3d, dtype=float)
    valid = np.isfinite(t_all) & np.isfinite(q_all) & (q_all > 0.5)
    if np.sum(valid) < 4:
        return {"fitted": False, "reason": "Insufficient non-zero production points (need >= 4)"}

    t_v = t_all[valid]
    q_v = q_all[valid]
    # Fit decline starting from peak rate
    peak_idx = int(np.argmax(q_v))
    if len(t_v) - peak_idx < 4:
        peak_idx = 0
    t_fit = (t_v[peak_idx:] - t_v[peak_idx]) / YEAR_DAYS
    q_fit = q_v[peak_idx:]

    qi0 = float(q_fit[0])
    p0 = np.array([qi0, 0.35, 0.45], dtype=float)
    bounds = ([qi0 * 0.4, 0.02, 0.0], [qi0 * 2.2, 3.0, 1.2])

    def resid(params: np.ndarray) -> np.ndarray:
        pred = arps_rate(t_fit, params[0], params[1], params[2])
        return np.log(np.maximum(pred, 1e-3)) - np.log(np.maximum(q_fit, 1e-3))

    res = least_squares(resid, p0, bounds=bounds, loss="soft_l1", max_nfev=400)
    qi, di, b = [float(x) for x in res.x]

    q_hat = arps_rate(t_fit, qi, di, b)
    ss_res = float(np.sum((q_fit - q_hat) ** 2))
    ss_tot = float(np.sum((q_fit - np.mean(q_fit)) ** 2))
    r2 = 1.0 - ss_res / max(ss_tot, 1e-9)
    mape = float(np.mean(np.abs(q_fit - q_hat) / np.maximum(q_fit, 1e-3)))

    # Historical cumulative oil (sm3)
    cum_hist = float(np.trapezoid(q_v, t_v))

    # Forecast grid (monthly)
    t_end_hist_yr = float(t_fit[-1])
    n_fc = int(forecast_years * 12)
    t_fc_yr = np.linspace(t_end_hist_yr, t_end_hist_yr + forecast_years, n_fc + 1)
    q_fc_p50 = arps_rate(t_fc_yr, qi, di, b)

    # Residual bootstrap / parameter uncertainty for P90 (low) and P10 (high)
    rng = np.random.default_rng(seed)
    log_std = float(np.std(np.log(np.maximum(q_fit, 1e-3)) - np.log(np.maximum(q_hat, 1e-3))))
    log_std = max(0.06, min(0.35, log_std))
    n_mc = 250
    fc_samples = np.empty((n_mc, len(t_fc_yr)), dtype=float)
    eur_samples = np.empty(n_mc, dtype=float)

    for m in range(n_mc):
        qi_m = qi * math.exp(rng.normal(0.0, log_std * 0.5))
        di_m = max(0.02, di * math.exp(rng.normal(0.0, 0.18)))
        b_m = float(np.clip(b + rng.normal(0.0, 0.12), 0.0, 1.2))
        q_m = arps_rate(t_fc_yr, qi_m, di_m, b_m)
        q_m = np.where(q_m >= econ_limit_sm3d, q_m, 0.0)
        fc_samples[m] = q_m
        eur_samples[m] = cum_hist + float(np.trapezoid(q_m, t_fc_yr * YEAR_DAYS))

    # SPE-PRMS: P90 = 10th percentile (low), P50 = 50th, P10 = 90th (high)
    q_p90 = np.percentile(fc_samples, 10, axis=0)
    q_p50 = np.percentile(fc_samples, 50, axis=0)
    q_p10 = np.percentile(fc_samples, 90, axis=0)

    eur_p90 = float(np.percentile(eur_samples, 10))
    eur_p50 = float(np.percentile(eur_samples, 50))
    eur_p10 = float(np.percentile(eur_samples, 90))

    return {
        "fitted": True,
        "params": {
            "qi_sm3d": round(qi, 2),
            "di_per_yr": round(di, 4),
            "b_factor": round(b, 4),
            "r2": round(max(-1.0, min(1.0, r2)), 4),
            "mape": round(mape, 4),
        },
        "history": {
            "days": [round(float(x), 1) for x in t_v],
            "oil_rate_sm3d": [round(float(x), 2) for x in q_v],
            "fitted_days": [round(float(t_v[peak_idx] + x * YEAR_DAYS), 1) for x in t_fit],
            "fitted_rate_sm3d": [round(float(x), 2) for x in q_hat],
        },
        "forecast": {
            "days": [round(float(t_v[peak_idx] + x * YEAR_DAYS), 1) for x in t_fc_yr],
            "p90_sm3d": [round(float(x), 2) for x in q_p90],
            "p50_sm3d": [round(float(x), 2) for x in q_p50],
            "p10_sm3d": [round(float(x), 2) for x in q_p10],
        },
        "eur_sm3": {
            "historical": round(cum_hist, 1),
            "p90": round(eur_p90, 1),
            "p50": round(eur_p50, 1),
            "p10": round(eur_p10, 1),
        },
        "eur_mmstb": {
            "historical": round(cum_hist / BBL_M3 / 1e6, 3),
            "p90": round(eur_p90 / BBL_M3 / 1e6, 3),
            "p50": round(eur_p50 / BBL_M3 / 1e6, 3),
            "p10": round(eur_p10 / BBL_M3 / 1e6, 3),
        },
    }


# ---------------------------------------------------------------------------
# 6. Capacitance-Resistance Model (CRM-P) — Injector-Producer Connectivity
# ---------------------------------------------------------------------------
def fit_crm_connectivity(well_series: dict[str, dict[str, list[Any]]], wells_meta: list[dict[str, Any]]) -> dict[str, Any]:
    """Fit bounded CRM gains f_ij between injectors and producers from monthly production/injection."""
    injectors = [w["name"] for w in wells_meta if w["type"] == "INJECTOR"]
    producers = [w["name"] for w in wells_meta if w["type"] == "PRODUCER"]
    if not injectors or not producers:
        return {"fitted": False, "reason": "CRM requires at least 1 injector and 1 producer"}

    # Build aligned date axis
    all_dates = sorted({d for ws in well_series.values() for d in ws.get("dates", [])})
    if len(all_dates) < 6:
        return {"fitted": False, "reason": "CRM requires at least 6 time periods"}
    d_idx = {d: i for i, d in enumerate(all_dates)}
    nt = len(all_dates)

    inj_mat = np.zeros((nt, len(injectors)), dtype=float)
    for j, iname in enumerate(injectors):
        ws = well_series.get(iname, {})
        for d, val in zip(ws.get("dates", []), ws.get("water_inj_rate", [])):
            inj_mat[d_idx[d], j] = float(val or 0.0)

    links: list[dict[str, Any]] = []
    for pname in producers[:12]:
        ws = well_series.get(pname, {})
        q_liq = np.zeros(nt, dtype=float)
        for d, qo, qw in zip(ws.get("dates", []), ws.get("oil_rate", []), ws.get("water_rate", [])):
            q_liq[d_idx[d]] = float(qo or 0.0) + float(qw or 0.0)
        if np.max(q_liq) < 1.0:
            continue

        dt = 30.4375

        def loss(params: np.ndarray) -> float:
            tau = params[0]
            gains = params[1:]
            e = math.exp(-dt / max(tau, 1.0))
            pred = np.zeros(nt, dtype=float)
            pred[0] = q_liq[0]
            for t in range(1, nt):
                pred[t] = pred[t - 1] * e + (1.0 - e) * float(np.dot(gains, inj_mat[t]))
            return float(np.mean((q_liq - pred) ** 2))

        x0 = np.array([45.0] + [1.0 / max(len(injectors), 1)] * len(injectors))
        bnds = [(5.0, 365.0)] + [(0.0, 1.0)] * len(injectors)
        res = minimize(loss, x0, method="L-BFGS-B", bounds=bnds)
        tau_fit = float(res.x[0])
        gains_fit = [float(g) for g in res.x[1:]]
        for iname, g in zip(injectors, gains_fit):
            if g >= 0.03:
                links.append({
                    "injector": iname,
                    "producer": pname,
                    "gain": round(g, 3),
                    "tau_days": round(tau_fit, 1),
                })

    links.sort(key=lambda x: x["gain"], reverse=True)
    return {
        "fitted": True,
        "injectors": injectors,
        "producers": producers,
        "links": links[:30],
    }


# ---------------------------------------------------------------------------
# 7. Minimum-Curvature Conceptual Wellbore Trajectory
# ---------------------------------------------------------------------------
def build_conceptual_trajectory(
    surface_xy: tuple[float, float],
    target_xyz: tuple[float, float, float],
    well_type: str = "vertical",
    lateral_length_m: float = 0.0,
) -> list[dict[str, float]]:
    """Compute conceptual 3D wellbore survey points (x, y, z=TVD positive down, md)."""
    sx, sy = surface_xy
    tx, ty, tz = target_xyz
    stations: list[dict[str, float]] = []
    kop_z = tz * 0.35

    if well_type == "vertical" and math.hypot(tx - sx, ty - sy) < 1.0:
        for frac in np.linspace(0.0, 1.0, 12):
            z = tz * float(frac)
            stations.append({"x": round(sx, 2), "y": round(sy, 2), "z": round(z, 2), "md": round(z, 2)})
        return stations

    # Vertical to KOP, smooth cubic build to target, optional horizontal lateral
    n_vert = 4
    for i in range(n_vert):
        z = kop_z * i / max(n_vert - 1, 1)
        stations.append({"x": round(sx, 2), "y": round(sy, 2), "z": round(z, 2), "md": round(z, 2)})

    n_build = 10
    md_acc = kop_z
    px, py, pz = sx, sy, kop_z
    for i in range(1, n_build + 1):
        u = i / n_build
        # Smooth S/J build curve
        s_h = u * u * (3.0 - 2.0 * u)
        x = sx + (tx - sx) * s_h
        y = sy + (ty - sy) * s_h
        z = kop_z + (tz - kop_z) * u
        md_acc += math.sqrt((x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2)
        stations.append({"x": round(x, 2), "y": round(y, 2), "z": round(z, 2), "md": round(md_acc, 2)})
        px, py, pz = x, y, z

    if lateral_length_m > 10.0:
        az = math.atan2(ty - sy, tx - sx) if math.hypot(tx - sx, ty - sy) > 1.0 else 0.0
        for i in range(1, 7):
            dl = lateral_length_m * (i / 6.0)
            x = tx + dl * math.cos(az)
            y = ty + dl * math.sin(az)
            md_acc += lateral_length_m / 6.0
            stations.append({"x": round(x, 2), "y": round(y, 2), "z": round(tz, 2), "md": round(md_acc, 2)})

    return stations
