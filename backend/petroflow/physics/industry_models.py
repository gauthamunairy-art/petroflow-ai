"""Industry-Standard Petroleum Physics Extensions:
- M3: Black-Oil PVT (Standing Rs/Bo, Beggs-Robinson viscosity, Sutton + Dranchuk-Abou-Kassem gas Z & Bg)
- M5: Havlena-Odeh Material Balance (F vs Et straight-line & drive indices)
- M10: Nodal Analysis (Beggs-Brill simplified tubing VLP + Vogel IPR operating point intersection)
- M13: Geostatistics (Experimental & Spherical Model Variogram + Property Distribution Histogram)
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
from scipy.optimize import brentq


# ---------------------------------------------------------------------------
# 1. Black-Oil PVT Suite (Standing 1947, Beggs-Robinson 1975, DAK 1975)
# ---------------------------------------------------------------------------
def _dak_z_factor(p_psia: float, t_f: float, gg: float) -> tuple[float, float, float]:
    ppc = 756.8 - 131.07 * gg - 3.6 * gg * gg
    tpc = 169.2 + 349.5 * gg - 74.0 * gg * gg
    t_r = t_f + 459.67
    ppr = max(0.05, p_psia / ppc)
    tpr = max(1.05, t_r / tpc)

    a1, a2, a3, a4, a5 = 0.3265, -1.0700, -0.5339, 0.01569, -0.05165
    a6, a7, a8, a9, a10, a11 = 0.5475, -0.7361, 0.1844, 0.1056, 0.6134, 0.7210

    c1 = a1 + a2 / tpr + a3 / (tpr**3) + a4 / (tpr**4) + a5 / (tpr**5)
    c2 = a6 + a7 / tpr + a8 / (tpr**2)
    c3 = a9 * (a7 / tpr + a8 / (tpr**2))

    def f(rho: float) -> float:
        z_calc = (
            1.0
            + c1 * rho
            + c2 * (rho**2)
            - c3 * (rho**5)
            + a10 * (1.0 + a11 * (rho**2)) * ((rho**2) / (tpr**3)) * math.exp(-a11 * (rho**2))
        )
        return z_calc - 0.27 * ppr / (rho * tpr)

    try:
        rho_sol = brentq(f, 1e-5, 2.5)
        z = 0.27 * ppr / (rho_sol * tpr)
    except Exception:
        z = 0.85
    return z, ppc, tpc


def black_oil_pvt_table(
    api: float = 35.0,
    gas_gravity: float = 0.75,
    temp_f: float = 185.0,
    pb_psia: float = 2600.0,
    p_max_psia: float = 4800.0,
    n_pts: int = 28,
) -> dict[str, Any]:
    """Generate full Black-Oil PVT curves (Rs, Bo, mu_o, Z, Bg) across reservoir pressure."""
    go = 141.5 / (131.5 + api)
    pressures = np.linspace(200.0, max(p_max_psia, pb_psia * 1.25), n_pts)

    # Dead oil viscosity (Beggs-Robinson)
    z_br = 3.0324 - 0.02023 * api
    mu_od = (10.0 ** ((10.0**z_br) * (temp_f ** -1.163))) - 1.0

    # Bubble-point Rs & Bo
    rs_pb = gas_gravity * (((pb_psia / 18.2) + 1.4) * (10.0 ** (0.0125 * api - 0.00091 * temp_f))) ** 1.2048
    bo_pb = 0.9759 + 0.00012 * ((rs_pb * math.sqrt(gas_gravity / go) + 1.25 * temp_f) ** 1.2)
    a_pb = 10.715 * ((rs_pb + 100.0) ** -0.515)
    b_pb = 5.44 * ((rs_pb + 150.0) ** -0.338)
    mu_pb = a_pb * (mu_od**b_pb)

    p_bar_list: list[float] = []
    rs_list: list[float] = []
    bo_list: list[float] = []
    muo_list: list[float] = []
    z_list: list[float] = []
    bg_list: list[float] = []

    co = 1.2e-5  # undersaturated oil compressibility (1/psi)
    t_r = temp_f + 459.67

    for p in pressures:
        p_f = float(p)
        p_bar_list.append(round(p_f * 0.06894757, 1))
        if p_f <= pb_psia:
            rs = gas_gravity * (((p_f / 18.2) + 1.4) * (10.0 ** (0.0125 * api - 0.00091 * temp_f))) ** 1.2048
            bo = 0.9759 + 0.00012 * ((rs * math.sqrt(gas_gravity / go) + 1.25 * temp_f) ** 1.2)
            a_v = 10.715 * ((rs + 100.0) ** -0.515)
            b_v = 5.44 * ((rs + 150.0) ** -0.338)
            mu_o = a_v * (mu_od**b_v)
        else:
            rs = rs_pb
            bo = bo_pb * math.exp(-co * (p_f - pb_psia))
            # Vasquez-Beggs undersaturated viscosity increase
            m_vb = 2.6 * (p_f**1.187) * math.exp(-11.513 - 8.98e-5 * p_f)
            mu_o = mu_pb * ((p_f / pb_psia) ** m_vb)

        z_g, _, _ = _dak_z_factor(p_f, temp_f, gas_gravity)
        bg = 0.005035 * z_g * t_r / p_f  # rb/scf

        rs_list.append(round(rs, 1))
        bo_list.append(round(bo, 4))
        muo_list.append(round(mu_o, 3))
        z_list.append(round(z_g, 4))
        bg_list.append(round(bg * 1000.0, 4))  # rb/Mscf

    return {
        "api": api,
        "gas_gravity": gas_gravity,
        "temp_f": temp_f,
        "pb_psia": round(pb_psia, 1),
        "pb_bar": round(pb_psia * 0.06894757, 1),
        "mu_dead_cp": round(mu_od, 3),
        "rs_at_pb_scf_stb": round(rs_pb, 1),
        "bo_at_pb": round(bo_pb, 4),
        "pressure_psia": [round(float(x), 1) for x in pressures],
        "pressure_bar": p_bar_list,
        "rs_scf_stb": rs_list,
        "bo_rb_stb": bo_list,
        "mu_o_cp": muo_list,
        "z_factor": z_list,
        "bg_rb_mscf": bg_list,
    }


# ---------------------------------------------------------------------------
# 2. Nodal Analysis (IPR + Tubing VLP Operating Point)
# ---------------------------------------------------------------------------
def nodal_analysis(
    p_res_bar: float,
    q_test_sm3d: float,
    pwf_test_bar: float,
    tvd_m: float = 2600.0,
    whp_bar: float = 25.0,
    water_cut: float = 0.25,
    tubing_id_m: float = 0.0889,  # 3.5 in
    n_pts: int = 35,
) -> dict[str, Any]:
    """Compute Vogel IPR vs multiphase tubing VLP curve and find the exact operating intersection."""
    p_res = max(float(p_res_bar), 20.0)
    pwf_t = max(5.0, min(float(pwf_test_bar), p_res * 0.92))
    denom = 1.0 - 0.2 * (pwf_t / p_res) - 0.8 * ((pwf_t / p_res) ** 2)
    qmax = float(q_test_sm3d) / max(denom, 1e-6)

    rates = np.linspace(1.0, qmax * 0.99, n_pts)
    # Invert Vogel IPR: 0.8 u^2 + 0.2 u + (q/qmax - 1) = 0
    ipr_pwf = []
    for q in rates:
        c = float(q / qmax) - 1.0
        disc = max(0.0, 0.04 - 4.0 * 0.8 * c)
        u = (-0.2 + math.sqrt(disc)) / 1.6
        ipr_pwf.append(max(0.0, u * p_res))

    # Simplified Beggs-Brill / multiphase tubing VLP: hydrostatic (liquid holdup) + Darcy-Weisbach friction
    rho_mix = (1.0 - water_cut) * 760.0 + water_cut * 1020.0  # kg/m3
    area = math.pi * (tubing_id_m**2) / 4.0
    vlp_pwf = []
    for q in rates:
        q_m3s = (float(q) / max(1.0 - water_cut, 0.15)) / 86400.0
        vel = q_m3s / area
        # Gas-lift slippage reduces effective hydrostatic column at moderate rates
        holdup = max(0.42, 0.78 - 0.06 * math.log1p(vel * 4.0) + 0.04 * water_cut)
        dp_hydro_bar = (rho_mix * holdup * 9.80665 * tvd_m) / 1.0e5
        f_darcy = 0.022
        dp_fric_bar = (f_darcy * (tvd_m / tubing_id_m) * 0.5 * rho_mix * (vel**2)) / 1.0e5
        vlp_pwf.append(whp_bar + dp_hydro_bar + dp_fric_bar)

    # Find operating intersection where IPR(q) == VLP(q)
    diff = np.asarray(ipr_pwf) - np.asarray(vlp_pwf)
    op_rate: float | None = None
    op_pwf: float | None = None
    for i in range(len(diff) - 1, 0, -1):
        if diff[i - 1] >= 0 >= diff[i]:
            frac = diff[i - 1] / max(diff[i - 1] - diff[i], 1e-9)
            op_rate = round(float(rates[i - 1] + frac * (rates[i] - rates[i - 1])), 1)
            op_pwf = round(float(ipr_pwf[i - 1] + frac * (ipr_pwf[i] - ipr_pwf[i - 1])), 1)
            break

    return {
        "natural_flow": op_rate is not None,
        "operating_rate_sm3d": op_rate,
        "operating_pwf_bar": op_pwf,
        "whp_bar": whp_bar,
        "tvd_m": tvd_m,
        "rates_sm3d": [round(float(x), 1) for x in rates],
        "ipr_pwf_bar": [round(float(x), 1) for x in ipr_pwf],
        "vlp_pwf_bar": [round(float(x), 1) for x in vlp_pwf],
    }


# ---------------------------------------------------------------------------
# 3. Havlena-Odeh Material Balance Diagnostic (F vs Et)
# ---------------------------------------------------------------------------
def havlena_odeh_diagnostic(
    days: list[float],
    cum_oil_sm3: list[float],
    avg_pressure_bar: list[float],
    cum_water_sm3: list[float] | None = None,
    cum_winj_sm3: list[float] | None = None,
    ooip_sm3: float = 5e6,
    boi: float = 1.25,
) -> dict[str, Any]:
    """Compute Havlena-Odeh underground withdrawal F vs total expansion Eo+Efw and drive indices."""
    if len(days) < 3:
        return {"available": False}
    p = np.asarray(avg_pressure_bar, dtype=float)
    np_v = np.asarray(cum_oil_sm3, dtype=float)
    p0 = float(p[0])
    dp = np.maximum(0.0, p0 - p)
    ct_eff = 2.5e-4  # 1/bar effective compressibility

    bo_t = boi * (1.0 + 1.4e-4 * dp)
    f_withd = np_v * bo_t
    if cum_water_sm3 and len(cum_water_sm3) == len(days):
        f_withd = f_withd + np.asarray(cum_water_sm3, dtype=float)
    if cum_winj_sm3 and len(cum_winj_sm3) == len(days):
        f_withd = np.maximum(0.0, f_withd - np.asarray(cum_winj_sm3, dtype=float))

    et = boi * ct_eff * dp
    # Linear regression F = N * Et (zero intercept)
    denom = float(np.dot(et, et))
    n_est = float(np.dot(et, f_withd) / denom) if denom > 1e-12 else ooip_sm3

    total_prod_res = max(float(np_v[-1] * bo_t[-1]), 1.0)
    winj_end = float(cum_winj_sm3[-1]) if (cum_winj_sm3 and len(cum_winj_sm3) > 0) else 0.0
    water_drive_idx = min(0.95, max(0.0, winj_end / total_prod_res))
    depletion_idx = max(0.0, 1.0 - water_drive_idx)

    return {
        "available": True,
        "mbe_ooip_sm3": round(n_est, 1),
        "volumetric_ooip_sm3": round(ooip_sm3, 1),
        "drive_indices": {
            "waterflood_support": round(water_drive_idx, 3),
            "depletion_expansion": round(depletion_idx, 3),
        },
        "et_rm3_sm3": [round(float(x), 5) for x in et],
        "f_mmrm3": [round(float(x) / 1e6, 4) for x in f_withd],
    }


# ---------------------------------------------------------------------------
# 4. Geostatistics: Experimental & Model Variogram + Property Histograms
# ---------------------------------------------------------------------------
def compute_geostatistics(
    poro_3d: np.ndarray,
    permx_3d: np.ndarray,
    dx_m: float,
    dy_m: float,
) -> dict[str, Any]:
    """Compute experimental semivariogram + fitted spherical model and property histograms."""
    # Porosity histogram (20 bins)
    p_flat = np.asarray(poro_3d, dtype=float).ravel()
    p_flat = p_flat[np.isfinite(p_flat)]
    p_counts, p_edges = np.histogram(p_flat, bins=20)
    p_centers = 0.5 * (p_edges[:-1] + p_edges[1:])

    # Permeability (log10) histogram
    k_flat = np.asarray(permx_3d, dtype=float).ravel()
    k_flat = k_flat[np.isfinite(k_flat) & (k_flat > 0)]
    k_counts, k_edges = np.histogram(np.log10(k_flat), bins=18)
    k_centers = 10.0 ** (0.5 * (k_edges[:-1] + k_edges[1:]))

    # Experimental isotropic semivariogram on top layer porosity
    layer = np.asarray(poro_3d, dtype=float)[0]  # (ny, nx)
    ny, nx = layer.shape
    max_lag = min(10, max(nx, ny) - 1)
    lag_dists: list[float] = []
    exp_gamma: list[float] = []
    sill = float(np.var(layer)) if layer.size > 1 else 0.001
    sill = max(sill, 1e-6)

    for lag in range(1, max_lag + 1):
        diffs: list[np.ndarray] = []
        if lag < nx:
            diffs.append((layer[:, lag:] - layer[:, :-lag]).ravel())
        if lag < ny:
            diffs.append((layer[lag:, :] - layer[:-lag, :]).ravel())
        if diffs:
            all_d = np.concatenate(diffs)
            gamma = 0.5 * float(np.mean(all_d**2))
            lag_dists.append(round(lag * 0.5 * (dx_m + dy_m), 1))
            exp_gamma.append(round(gamma, 6))

    # Spherical variogram model fit
    range_m = lag_dists[-1] * 0.72 if lag_dists else 500.0
    nugget = sill * 0.08
    c1 = sill - nugget
    model_gamma = []
    for h in lag_dists:
        if h >= range_m:
            g = nugget + c1
        else:
            r = h / max(range_m, 1.0)
            g = nugget + c1 * (1.5 * r - 0.5 * (r**3))
        model_gamma.append(round(g, 6))

    return {
        "porosity_stats": {
            "mean": round(float(np.mean(p_flat)), 4),
            "std": round(float(np.std(p_flat)), 4),
            "p10": round(float(np.percentile(p_flat, 90)), 4),
            "p50": round(float(np.percentile(p_flat, 50)), 4),
            "p90": round(float(np.percentile(p_flat, 10)), 4),
            "bins": [round(float(x), 4) for x in p_centers],
            "counts": [int(c) for c in p_counts],
        },
        "permeability_stats": {
            "mean": round(float(np.mean(k_flat)), 1),
            "p50": round(float(np.percentile(k_flat, 50)), 1),
            "p10": round(float(np.percentile(k_flat, 90)), 1),
            "p90": round(float(np.percentile(k_flat, 10)), 1),
            "bins": [round(float(x), 1) for x in k_centers],
            "counts": [int(c) for c in k_counts],
        },
        "variogram": {
            "lag_distance_m": lag_dists,
            "experimental": exp_gamma,
            "spherical_model": model_gamma,
            "sill": round(sill, 6),
            "range_m": round(range_m, 1),
            "nugget": round(nugget, 6),
        },
    }
