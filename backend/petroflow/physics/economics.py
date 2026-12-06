"""After-tax petroleum economics (§15 upgraded), real ensemble uncertainty, and Tornado sensitivity.

Includes:
- Time-phased drilling CAPEX (rig-slot pacing)
- Straight-line CAPEX depreciation + tax loss carry-forward
- End-of-life abandonment cost (ABEX)
- SPE-PRMS §2.1.3 Economic Limit Test (ELT)
- Working Interest (WI), Profitability Index (PI), Unit Technical Cost (UTC $/boe), IRR, Payback, Breakeven
- Real reservoir-ensemble + economic variance decomposition (Phase 5)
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
    condensate_rate_sm3d: list[float] | None = None,
) -> dict[str, Any]:
    """Compute annual after-tax cashflow with depreciation, loss carry-forward, ABEX, and ELT."""
    oil_price = float(assumptions.get("oil_price_usd_bbl", 75.0))
    gas_price = float(assumptions.get("gas_price_usd_mscf", 4.5))
    cond_price = oil_price * 0.85
    disc = float(assumptions.get("discount_rate", 0.10))
    royalty = float(assumptions.get("royalty_rate", 0.125))
    tax = float(assumptions.get("tax_rate", 0.30))
    well_capex = float(assumptions.get("well_capex_mmusd", 12.0)) * 1e6
    fixed_opex = float(assumptions.get("fixed_opex_mmusd_yr", 8.0)) * 1e6
    var_oil = float(assumptions.get("var_oil_opex_usd_bbl", 7.5))
    var_wat = float(assumptions.get("var_water_opex_usd_bbl", 2.5))
    var_winj = float(assumptions.get("water_inj_opex_usd_bbl", 1.2))
    wi = max(0.01, min(1.0, float(assumptions.get("working_interest", 1.0))))
    rig_slots = max(1, int(assumptions.get("rig_slots_per_year", 4)))
    abex_per_well = float(assumptions.get("abex_per_well_mmusd", 1.5)) * 1e6
    depr_years = max(1, int(assumptions.get("depreciation_years", 5)))

    t = np.asarray(days, dtype=float)
    qo = np.asarray(oil_rate_sm3d, dtype=float)
    qw = np.asarray(water_rate_sm3d, dtype=float)
    qg = np.asarray(gas_rate_sm3d, dtype=float)
    qwi = np.asarray(water_inj_rate_sm3d, dtype=float)
    qc = np.asarray(condensate_rate_sm3d, dtype=float) if condensate_rate_sm3d and len(condensate_rate_sm3d) == len(t) else np.zeros_like(qo)

    if len(t) < 2:
        return {
            "npv_mmusd": 0.0,
            "irr_pct": None,
            "payback_yr": None,
            "economic_limit_yr": None,
            "breakeven_usd_bbl": None,
            "capex_mmusd": 0.0,
            "abex_mmusd": 0.0,
            "profitability_index": None,
            "unit_technical_cost_usd_boe": None,
            "total_oil_mmbbl": 0.0,
            "annual": [],
        }

    max_yr = max(1, int(np.ceil((t[-1] - t[0]) / YEAR_DAYS)))
    capex_total = float(n_new_wells) * well_capex * wi
    abex_total = float(n_new_wells) * abex_per_well * wi if n_new_wells > 0 else 0.0

    # Time-phased CAPEX schedule across rig slots (Year 0 gets first batch, Year 1 next, etc.)
    capex_by_yr: dict[int, float] = {}
    rem_wells = int(n_new_wells)
    yr_idx = 0
    while rem_wells > 0:
        batch = min(rem_wells, rig_slots)
        capex_by_yr[yr_idx] = batch * well_capex * wi
        rem_wells -= batch
        yr_idx += 1

    yr0_capex = capex_by_yr.get(0, 0.0)
    annual_depr = capex_total / depr_years if capex_total > 0 else 0.0

    annual_rows: list[dict[str, float]] = []
    cashflows = [-yr0_capex]  # Year 0 investment
    cum_cf = -yr0_capex
    payback_yr: float | None = None
    economic_limit_yr: int | None = None
    total_oil_bbl = 0.0
    total_gas_mscf = 0.0
    total_opex_usd = 0.0
    peak_oil_bbl = 0.0
    loss_carryforward = 0.0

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
            cond_sm3 = float(np.trapezoid(qc[mask], ty))
        else:
            mid = 0.5 * (d0 + d1)
            span = min(d1, t[-1]) - max(d0, t[0])
            if span <= 0:
                continue
            oil_sm3 = float(np.interp(mid, t, qo)) * span
            wat_sm3 = float(np.interp(mid, t, qw)) * span
            gas_sm3 = float(np.interp(mid, t, qg)) * span
            winj_sm3 = float(np.interp(mid, t, qwi)) * span
            cond_sm3 = float(np.interp(mid, t, qc)) * span

        oil_bbl = (oil_sm3 / BBL_M3) * wi
        wat_bbl = (wat_sm3 / BBL_M3) * wi
        gas_mscf = (gas_sm3 / MSCF_M3) * wi
        winj_bbl = (winj_sm3 / BBL_M3) * wi
        cond_bbl = (cond_sm3 / BBL_M3) * wi

        gross_rev = oil_bbl * oil_price + gas_mscf * gas_price + cond_bbl * cond_price
        net_rev = gross_rev * (1.0 - royalty)
        opex = fixed_opex * wi + oil_bbl * var_oil + wat_bbl * var_wat + winj_bbl * var_winj

        # SPE-PRMS §2.1.3 Economic Limit Test (ELT): shut in depleted field once operating margin turns negative
        if yr >= 2 and (net_rev - opex) < 0 and peak_oil_bbl > 0 and oil_bbl < 0.15 * peak_oil_bbl:
            economic_limit_yr = yr - 1
            break

        yr_capex = capex_by_yr.get(yr, 0.0)
        depr = annual_depr if yr <= depr_years else 0.0
        ebt_pre_lcf = net_rev - opex - depr
        if ebt_pre_lcf < 0:
            loss_carryforward += abs(ebt_pre_lcf)
            taxable = 0.0
        else:
            offset = min(loss_carryforward, ebt_pre_lcf)
            loss_carryforward -= offset
            taxable = ebt_pre_lcf - offset

        tax_due = max(0.0, taxable * tax)
        ncf = net_rev - opex - tax_due - yr_capex

        peak_oil_bbl = max(peak_oil_bbl, oil_bbl)
        total_oil_bbl += oil_bbl
        total_gas_mscf += gas_mscf
        total_opex_usd += opex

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
            "depr_mmusd": round(depr / 1e6, 3),
            "tax_mmusd": round(tax_due / 1e6, 3),
            "capex_mmusd": round(yr_capex / 1e6, 3),
            "ncf_mmusd": round(ncf / 1e6, 3),
            "cum_ncf_mmusd": round(cum_cf / 1e6, 3),
        })

    # Apply end-of-life abandonment (ABEX) in final operating year
    if abex_total > 0 and len(cashflows) > 1:
        cashflows[-1] -= abex_total
        if annual_rows:
            annual_rows[-1]["abex_mmusd"] = round(abex_total / 1e6, 3)
            annual_rows[-1]["ncf_mmusd"] = round(annual_rows[-1]["ncf_mmusd"] - abex_total / 1e6, 3)
            annual_rows[-1]["cum_ncf_mmusd"] = round(annual_rows[-1]["cum_ncf_mmusd"] - abex_total / 1e6, 3)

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
            return _fast_npv(annual_rows, yr0_capex, abex_total, a2, oil_price)

        if npv_price(5.0) < 0 < npv_price(250.0):
            breakeven = round(brentq(npv_price, 5.0, 250.0), 2)
    except Exception:
        breakeven = None

    total_boe = total_oil_bbl + total_gas_mscf / 6.0
    utc_usd_boe = round((capex_total + total_opex_usd + abex_total) / total_boe, 2) if total_boe > 1000 else None
    pv_capex = sum(c / ((1.0 + disc) ** yr_k) for yr_k, c in capex_by_yr.items())
    pi = round(npv_usd / pv_capex, 2) if pv_capex > 1e5 else None

    return {
        "npv_mmusd": round(npv_usd / 1e6, 2),
        "irr_pct": irr_pct,
        "payback_yr": payback_yr,
        "economic_limit_yr": economic_limit_yr,
        "breakeven_usd_bbl": breakeven,
        "capex_mmusd": round(capex_total / 1e6, 2),
        "abex_mmusd": round(abex_total / 1e6, 2),
        "profitability_index": pi,
        "unit_technical_cost_usd_boe": utc_usd_boe,
        "total_oil_mmbbl": round(total_oil_bbl / 1e6, 3),
        "discount_rate": disc,
        "oil_price_usd_bbl": oil_price,
        "fiscal_notes": f"Concession (Royalty {royalty*100:.1f}%, Tax {tax*100:.0f}%, {depr_years}-yr SL Depr + LCF, ABEX ${abex_total/1e6:.1f}M)",
        "annual": annual_rows,
    }


def _fast_npv(
    annual_rows: list[dict[str, float]],
    yr0_capex: float,
    abex_total: float,
    assumptions: dict[str, float],
    base_price: float,
) -> float:
    disc = float(assumptions.get("discount_rate", 0.10))
    royalty = float(assumptions.get("royalty_rate", 0.125))
    tax = float(assumptions.get("tax_rate", 0.30))
    new_price = float(assumptions.get("oil_price_usd_bbl", base_price))
    dp = new_price - base_price
    npv = -yr0_capex
    lcf = 0.0
    for idx, row in enumerate(annual_rows):
        yr = int(row["year"])
        delta_rev = row["oil_mmbbl"] * 1e6 * dp * (1.0 - royalty)
        rev = row["revenue_mmusd"] * 1e6 + delta_rev
        opex = row["opex_mmusd"] * 1e6
        depr = row.get("depr_mmusd", 0.0) * 1e6
        yr_capex = row.get("capex_mmusd", 0.0) * 1e6
        ebt = rev - opex - depr
        if ebt < 0:
            lcf += abs(ebt)
            taxable = 0.0
        else:
            off = min(lcf, ebt)
            lcf -= off
            taxable = ebt - off
        ncf = rev - opex - max(0.0, taxable * tax) - yr_capex
        if idx == len(annual_rows) - 1:
            ncf -= abex_total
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
    ensemble_sims: list[dict[str, Any]] | None = None,
    reservoir_tornado: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Run N=500 uncertainty realizations pairing REAL re-simulated reservoir members (when provided)
    with economic uncertainty, plus variance decomposition (Reservoir vs Economic) and Tornado."""
    base = compute_cashflow_metrics(
        days, oil_rate_sm3d, water_rate_sm3d, gas_rate_sm3d, water_inj_rate_sm3d, n_new_wells, assumptions
    )
    base_npv = base["npv_mmusd"]

    rng = np.random.default_rng(seed)
    npvs = np.empty(n_realizations, dtype=float)
    oils = np.empty(n_realizations, dtype=float)

    use_real_ensemble = bool(ensemble_sims and len(ensemble_sims) >= 4)
    qo_arr = np.asarray(oil_rate_sm3d, dtype=float)
    qw_arr = np.asarray(water_rate_sm3d, dtype=float)
    qg_arr = np.asarray(gas_rate_sm3d, dtype=float)
    qwi_arr = np.asarray(water_inj_rate_sm3d, dtype=float)

    # Compute pure-reservoir NPV spread (holding economics fixed) for variance decomposition (§5.4)
    res_only_npvs: list[float] = []
    if use_real_ensemble and ensemble_sims:
        for sim_m in ensemble_sims:
            ts_m = sim_m["timeseries"]
            em = compute_cashflow_metrics(
                ts_m["days"], ts_m["oil_rate_sm3d"], ts_m["water_rate_sm3d"],
                ts_m["gas_rate_sm3d"], ts_m["water_inj_rate_sm3d"], n_new_wells, assumptions
            )
            res_only_npvs.append(em["npv_mmusd"])

    # Compute pure-economic NPV spread (holding base reservoir fixed)
    econ_only_npvs: list[float] = []
    for i in range(n_realizations):
        price_mult = float(np.clip(rng.normal(1.0, 0.18), 0.55, 1.55))
        capex_mult = float(np.clip(rng.normal(1.0, 0.12), 0.75, 1.35))
        opex_mult = float(np.clip(rng.normal(1.0, 0.10), 0.75, 1.30))

        a_i = dict(assumptions)
        a_i["oil_price_usd_bbl"] = float(assumptions.get("oil_price_usd_bbl", 75.0)) * price_mult
        a_i["well_capex_mmusd"] = float(assumptions.get("well_capex_mmusd", 12.0)) * capex_mult
        a_i["fixed_opex_mmusd_yr"] = float(assumptions.get("fixed_opex_mmusd_yr", 8.0)) * opex_mult

        if i < 60:
            m_ec = compute_cashflow_metrics(
                days, oil_rate_sm3d, water_rate_sm3d, gas_rate_sm3d, water_inj_rate_sm3d, n_new_wells, a_i
            )
            econ_only_npvs.append(m_ec["npv_mmusd"])

        if use_real_ensemble and ensemble_sims:
            pick = ensemble_sims[int(rng.integers(0, len(ensemble_sims)))]
            ts_p = pick["timeseries"]
            m = compute_cashflow_metrics(
                ts_p["days"],
                ts_p["oil_rate_sm3d"],
                ts_p["water_rate_sm3d"],
                ts_p["gas_rate_sm3d"],
                ts_p["water_inj_rate_sm3d"],
                n_new_wells,
                a_i,
            )
        else:
            oil_mult = float(np.clip(rng.lognormal(0.0, 0.16), 0.55, 1.65))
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

    # Exceedance convention: P90 <= P50 <= P10 (P90 = 10th percentile low estimate)
    p90 = float(np.percentile(npvs, 10))
    p50 = float(np.percentile(npvs, 50))
    p10 = float(np.percentile(npvs, 90))
    std_err = float(np.std(npvs) / np.sqrt(n_realizations))

    var_res = float(np.var(res_only_npvs)) if res_only_npvs else 0.0
    var_econ = float(np.var(econ_only_npvs)) if econ_only_npvs else 1.0
    var_tot = max(var_res + var_econ, 1e-6)
    res_var_pct = round(100.0 * var_res / var_tot, 1)
    econ_var_pct = round(100.0 - res_var_pct, 1)

    # Tornado drivers: use REAL re-simulated reservoir drivers when provided + economic drivers
    drivers: list[dict[str, Any]] = []
    if reservoir_tornado:
        drivers.extend(reservoir_tornado)

    econ_specs = [
        ("Oil Price (±20%)", "oil_price_usd_bbl", 0.8, 1.2, "economic"),
        ("Well CAPEX (±20%)", "well_capex_mmusd", 0.8, 1.2, "economic"),
        ("Fixed OPEX (±20%)", "fixed_opex_mmusd_yr", 0.8, 1.2, "economic"),
        ("Discount Rate (±20%)", "discount_rate", 0.8, 1.2, "economic"),
        ("Water Handling Cost (±25%)", "var_water_opex_usd_bbl", 0.75, 1.25, "economic"),
    ]
    if not reservoir_tornado:
        econ_specs.insert(1, ("Production Rate Sensitivity (±20%)", "__oil_mult__", 0.8, 1.2, "reservoir_proxy"))

    for label, key, lo_m, hi_m, kind in econ_specs:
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
            "n_reservoir_members": len(ensemble_sims) if use_real_ensemble and ensemble_sims else 1,
            "method": "re_simulated_reservoir_ensemble_plus_economics" if use_real_ensemble else "economic_plus_rate_scaling",
            "convention": "Scenario P90/P50/P10 Estimates (P90=low 10th pct, P50=median, P10=high 90th pct)",
            "npv_p90_mmusd": round(p90, 2),
            "npv_p50_mmusd": round(p50, 2),
            "npv_p10_mmusd": round(p10, 2),
            "npv_mean_mmusd": round(float(np.mean(npvs)), 2),
            "npv_std_mmusd": round(float(np.std(npvs)), 2),
            "mc_std_error_mmusd": round(std_err, 3),
            "oil_p90_mmbbl": round(float(np.percentile(oils, 10)), 3),
            "oil_p50_mmbbl": round(float(np.percentile(oils, 50)), 3),
            "oil_p10_mmbbl": round(float(np.percentile(oils, 90)), 3),
            "reservoir_variance_pct": res_var_pct,
            "economic_variance_pct": econ_var_pct,
        },
        "tornado": drivers,
    }
