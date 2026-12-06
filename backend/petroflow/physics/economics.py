"""After-tax petroleum economics, SPE-PRMS Monte Carlo P90/P50/P10 uncertainty, and Tornado sensitivity.

All cashflows come from real simulated or historical/forecasted production volumes.
Probability convention (SPE-PRMS 2018): P90 = low estimate (10th percentile), P50 = median, P10 = high (90th).
"""

from __future__ import annotations

from typing import Any

import numpy as np
from scipy.optimize import brentq

from petroflow.core.units import BBL_M3, MSCF_M3, YEAR_DAYS


def compute_cashflow_metrics(
    days: list[float],
    oil_rate_sm3d: list[float],
    water_rate_sm3d: list[float],
    gas_rate_sm3d: list[float],
    water_inj_rate_sm3d: list[float],
    n_new_wells: int,
    assumptions: dict[str, float],
) -> dict[str, Any]:
    """Compute annual after-tax cashflow, NPV, IRR, payback, and break-even oil price."""
    oil_price = float(assumptions.get("oil_price_usd_bbl", 75.0))
    gas_price = float(assumptions.get("gas_price_usd_mscf", 4.5))
    disc = float(assumptions.get("discount_rate", 0.10))
    royalty = float(assumptions.get("royalty_rate", 0.125))
    tax = float(assumptions.get("tax_rate", 0.30))
    well_capex = float(assumptions.get("well_capex_mmusd", 12.0)) * 1e6
    fixed_opex = float(assumptions.get("fixed_opex_mmusd_yr", 8.0)) * 1e6
    var_oil = float(assumptions.get("var_oil_opex_usd_bbl", 7.5))
    var_wat = float(assumptions.get("var_water_opex_usd_bbl", 2.5))
    var_winj = float(assumptions.get("water_inj_opex_usd_bbl", 1.2))

    t = np.asarray(days, dtype=float)
    qo = np.asarray(oil_rate_sm3d, dtype=float)
    qw = np.asarray(water_rate_sm3d, dtype=float)
    qg = np.asarray(gas_rate_sm3d, dtype=float)
    qwi = np.asarray(water_inj_rate_sm3d, dtype=float)

    if len(t) < 2:
        return {"npv_mmusd": 0.0, "irr_pct": None, "payback_yr": None, "breakeven_usd_bbl": None, "annual": []}

    max_yr = max(1, int(np.ceil((t[-1] - t[0]) / YEAR_DAYS)))
    capex_total = float(n_new_wells) * well_capex

    annual_rows: list[dict[str, float]] = []
    cashflows = [-capex_total]  # Year 0 investment
    cum_cf = -capex_total
    payback_yr: float | None = None
    economic_limit_yr: int | None = None
    total_oil_bbl = 0.0
    peak_oil_bbl = 0.0

    for yr in range(1, max_yr + 1):
        d0 = t[0] + (yr - 1) * YEAR_DAYS
        d1 = t[0] + yr * YEAR_DAYS
        mask = (t >= d0) & (t <= d1)
        if np.sum(mask) >= 2:
            ty = t[mask]
            oil_sm3 = float(np.trapezoid(qo[mask], ty))
            wat_sm3 = float(np.trapezoid(qw[mask], ty))
            gas_sm3 = float(np.trapezoid(qg[mask], ty))
            winj_sm3 = float(np.trapezoid(qwi[mask], ty))
        else:
            # Interpolate midpoint
            mid = 0.5 * (d0 + d1)
            span = min(d1, t[-1]) - max(d0, t[0])
            if span <= 0:
                continue
            oil_sm3 = float(np.interp(mid, t, qo)) * span
            wat_sm3 = float(np.interp(mid, t, qw)) * span
            gas_sm3 = float(np.interp(mid, t, qg)) * span
            winj_sm3 = float(np.interp(mid, t, qwi)) * span

        oil_bbl = oil_sm3 / BBL_M3
        wat_bbl = wat_sm3 / BBL_M3
        gas_mscf = gas_sm3 / MSCF_M3
        winj_bbl = winj_sm3 / BBL_M3

        gross_rev = oil_bbl * oil_price + gas_mscf * gas_price
        net_rev = gross_rev * (1.0 - royalty)
        opex = fixed_opex + oil_bbl * var_oil + wat_bbl * var_wat + winj_bbl * var_winj
        ebt = net_rev - opex
        tax_due = max(0.0, ebt * tax)
        ncf = ebt - tax_due

        # SPE-PRMS §2.1.3 Economic Limit Test (ELT): shut in depleted field once operating NCF turns negative
        if yr >= 2 and ncf < 0 and peak_oil_bbl > 0 and oil_bbl < 0.15 * peak_oil_bbl:
            economic_limit_yr = yr - 1
            break

        peak_oil_bbl = max(peak_oil_bbl, oil_bbl)
        total_oil_bbl += oil_bbl

        prev_cum = cum_cf
        cum_cf += ncf
        if payback_yr is None and cum_cf >= 0 and ncf > 0:
            payback_yr = round((yr - 1) + abs(prev_cum) / ncf, 2)

        cashflows.append(ncf)
        annual_rows.append({
            "year": yr,
            "oil_mmbbl": round(oil_bbl / 1e6, 4),
            "revenue_mmusd": round(net_rev / 1e6, 3),
            "opex_mmusd": round(opex / 1e6, 3),
            "tax_mmusd": round(tax_due / 1e6, 3),
            "ncf_mmusd": round(ncf / 1e6, 3),
            "cum_ncf_mmusd": round(cum_cf / 1e6, 3),
        })

    def npv_at(rate: float) -> float:
        return sum(cf / ((1.0 + rate) ** i) for i, cf in enumerate(cashflows))

    npv_usd = npv_at(disc)

    irr_pct: float | None = None
    try:
        if cashflows[0] < 0 and sum(cashflows[1:]) > 0:
            r_low, r_high = -0.5, 5.0
            if npv_at(r_low) * npv_at(r_high) < 0:
                irr_pct = round(brentq(npv_at, r_low, r_high) * 100.0, 2)
    except Exception:
        irr_pct = None

    # Break-even oil price (price where NPV == 0)
    breakeven: float | None = None
    try:
        def npv_price(p: float) -> float:
            a2 = dict(assumptions, oil_price_usd_bbl=p)
            return _fast_npv(annual_rows, capex_total, a2, oil_price)

        if npv_price(5.0) < 0 < npv_price(250.0):
            breakeven = round(brentq(npv_price, 5.0, 250.0), 2)
    except Exception:
        breakeven = None

    return {
        "npv_mmusd": round(npv_usd / 1e6, 2),
        "irr_pct": irr_pct,
        "payback_yr": payback_yr,
        "economic_limit_yr": economic_limit_yr,
        "breakeven_usd_bbl": breakeven,
        "capex_mmusd": round(capex_total / 1e6, 2),
        "total_oil_mmbbl": round(total_oil_bbl / 1e6, 3),
        "discount_rate": disc,
        "oil_price_usd_bbl": oil_price,
        "annual": annual_rows,
    }


def _fast_npv(annual_rows: list[dict[str, float]], capex_total: float, assumptions: dict[str, float], base_price: float) -> float:
    disc = float(assumptions.get("discount_rate", 0.10))
    royalty = float(assumptions.get("royalty_rate", 0.125))
    tax = float(assumptions.get("tax_rate", 0.30))
    new_price = float(assumptions.get("oil_price_usd_bbl", base_price))
    dp = new_price - base_price
    npv = -capex_total
    for row in annual_rows:
        yr = int(row["year"])
        delta_rev = row["oil_mmbbl"] * 1e6 * dp * (1.0 - royalty)
        rev = row["revenue_mmusd"] * 1e6 + delta_rev
        opex = row["opex_mmusd"] * 1e6
        ebt = rev - opex
        ncf = ebt - max(0.0, ebt * tax)
        npv += ncf / ((1.0 + disc) ** yr)
    return npv


def monte_carlo_and_tornado(
    days: list[float],
    oil_rate_sm3d: list[float],
    water_rate_sm3d: list[float],
    gas_rate_sm3d: list[float],
    water_inj_rate_sm3d: list[float],
    n_new_wells: int,
    assumptions: dict[str, float],
    n_realizations: int = 500,
    seed: int = 42,
) -> dict[str, Any]:
    """Run N=500 SPE-PRMS Monte Carlo realizations and Tornado ±20% sensitivity on the actual case."""
    base = compute_cashflow_metrics(
        days, oil_rate_sm3d, water_rate_sm3d, gas_rate_sm3d, water_inj_rate_sm3d, n_new_wells, assumptions
    )
    base_npv = base["npv_mmusd"]

    rng = np.random.default_rng(seed)
    npvs = np.empty(n_realizations, dtype=float)
    oils = np.empty(n_realizations, dtype=float)

    qo_arr = np.asarray(oil_rate_sm3d, dtype=float)
    qw_arr = np.asarray(water_rate_sm3d, dtype=float)
    qg_arr = np.asarray(gas_rate_sm3d, dtype=float)
    qwi_arr = np.asarray(water_inj_rate_sm3d, dtype=float)

    for i in range(n_realizations):
        oil_mult = float(np.clip(rng.lognormal(0.0, 0.16), 0.55, 1.65))
        price_mult = float(np.clip(rng.normal(1.0, 0.18), 0.55, 1.55))
        capex_mult = float(np.clip(rng.normal(1.0, 0.12), 0.75, 1.35))
        opex_mult = float(np.clip(rng.normal(1.0, 0.10), 0.75, 1.30))

        a_i = dict(assumptions)
        a_i["oil_price_usd_bbl"] = float(assumptions.get("oil_price_usd_bbl", 75.0)) * price_mult
        a_i["well_capex_mmusd"] = float(assumptions.get("well_capex_mmusd", 12.0)) * capex_mult
        a_i["fixed_opex_mmusd_yr"] = float(assumptions.get("fixed_opex_mmusd_yr", 8.0)) * opex_mult

        m = compute_cashflow_metrics(
            days,
            (qo_arr * oil_mult).tolist(),
            qw_arr.tolist(),
            (qg_arr * oil_mult).tolist(),
            qwi_arr.tolist(),
            n_new_wells,
            a_i,
        )
        npvs[i] = m["npv_mmusd"]
        oils[i] = m["total_oil_mmbbl"]

    # SPE-PRMS: P90 <= P50 <= P10
    p90 = float(np.percentile(npvs, 10))
    p50 = float(np.percentile(npvs, 50))
    p10 = float(np.percentile(npvs, 90))
    std_err = float(np.std(npvs) / np.sqrt(n_realizations))

    # Tornado drivers (±20% perturbation of actual case)
    drivers: list[dict[str, Any]] = []
    tornado_specs = [
        ("Oil Price (±20%)", "oil_price_usd_bbl", 0.8, 1.2, "assumption"),
        ("Reservoir EUR / Perm (±20%)", "__oil_mult__", 0.8, 1.2, "reservoir"),
        ("Well CAPEX (±20%)", "well_capex_mmusd", 0.8, 1.2, "assumption"),
        ("Operating Cost (±20%)", "fixed_opex_mmusd_yr", 0.8, 1.2, "assumption"),
        ("Discount Rate (±20%)", "discount_rate", 0.8, 1.2, "assumption"),
        ("Water Handling Cost (±25%)", "var_water_opex_usd_bbl", 0.75, 1.25, "assumption"),
    ]
    for label, key, lo_m, hi_m, kind in tornado_specs:
        if key == "__oil_mult__":
            lo_npv = compute_cashflow_metrics(days, (qo_arr * lo_m).tolist(), qw_arr.tolist(), (qg_arr * lo_m).tolist(), qwi_arr.tolist(), n_new_wells, assumptions)["npv_mmusd"]
            hi_npv = compute_cashflow_metrics(days, (qo_arr * hi_m).tolist(), qw_arr.tolist(), (qg_arr * hi_m).tolist(), qwi_arr.tolist(), n_new_wells, assumptions)["npv_mmusd"]
        else:
            a_lo = dict(assumptions, **{key: float(assumptions.get(key, 1.0)) * lo_m})
            a_hi = dict(assumptions, **{key: float(assumptions.get(key, 1.0)) * hi_m})
            lo_npv = compute_cashflow_metrics(days, oil_rate_sm3d, water_rate_sm3d, gas_rate_sm3d, water_inj_rate_sm3d, n_new_wells, a_lo)["npv_mmusd"]
            hi_npv = compute_cashflow_metrics(days, oil_rate_sm3d, water_rate_sm3d, gas_rate_sm3d, water_inj_rate_sm3d, n_new_wells, a_hi)["npv_mmusd"]
        drivers.append({
            "driver": label,
            "low_delta_mmusd": round(min(lo_npv, hi_npv) - base_npv, 2),
            "high_delta_mmusd": round(max(lo_npv, hi_npv) - base_npv, 2),
            "swing_mmusd": round(abs(hi_npv - lo_npv), 2),
            "category": kind,
        })
    drivers.sort(key=lambda d: d["swing_mmusd"], reverse=True)

    return {
        "base": base,
        "uncertainty": {
            "n_realizations": n_realizations,
            "convention": "SPE-PRMS (P90=low, P50=mid, P10=high)",
            "npv_p90_mmusd": round(p90, 2),
            "npv_p50_mmusd": round(p50, 2),
            "npv_p10_mmusd": round(p10, 2),
            "npv_ci95_mmusd": round(1.96 * std_err, 2),
            "oil_p90_mmbbl": round(float(np.percentile(oils, 10)), 3),
            "oil_p50_mmbbl": round(float(np.percentile(oils, 50)), 3),
            "oil_p10_mmbbl": round(float(np.percentile(oils, 90)), 3),
        },
        "tornado": drivers,
    }
