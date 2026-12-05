"""After-tax petroleum economics for PetroFlow AI.

Pure NumPy implementation (no LLM calls, no SciPy requirement).  Implements
discounted cash-flow petroleum economics: after-tax NPV with straight-line
depreciation, royalty and income tax, internal rate of return, simple payback,
correlated Monte-Carlo NPV distributions (P10/P50/P90), one-at-a-time tornado
sensitivity, and a single Ensemble Smoother with Multiple Data Assimilation
(ES-MDA) history-matching update.

Equation references
-------------------
[1] NPV                       : NPV = sum_t CF_t / (1 + r)^t,  CF_0 = -CAPEX
[2] After-tax cash flow       : CF_t = (R_oil + R_gas - Royalty - Opex - Water
                                      - Tax) * working_interest
[3] Royalty                   : Royalty = (R_oil + R_gas) * royalty_rate
[4] Income tax                : Tax = max(Revenue - Royalty - Opex - Water
                                      - Depreciation, 0) * tax_rate
[5] Depreciation (straight-line): Depreciation = CAPEX / project_years
[6] IRR                       : NPV(IRR) = 0  (solved by bisection)
[7] Payback                   : first t with sum_{0..t} CF_t > 0
[8] ES-MDA                    : theta_a = theta_f + C_theta_d
                                      (C_dd + alpha * R)^{-1}
                                      (d_obs + eps - d_f)

Only ``monte_carlo_npv`` (sampling) and the perturbed-observation step of
``es_mda_iteration`` use randomness; both are seeded and therefore reproducible.
All other functions are fully deterministic.
"""

from __future__ import annotations

from typing import Sequence

import numpy as np
from pydantic import BaseModel, ConfigDict, Field, field_validator

DAYS_PER_YEAR = 365.0

# Economic drivers perturbed one-at-a-time by the tornado analysis, in a fixed
# order so the output is deterministic and repeatable.
_TORNADO_DRIVERS: tuple[str, ...] = (
    "oil_price",
    "gas_price",
    "capex_per_well",
    "opex_per_stb",
    "water_handling_cost",
    "discount_rate",
    "tax_rate",
    "royalty_rate",
    "working_interest",
)

# Drivers whose values must stay in [0, 1] (rates and fractions).
_RATE_DRIVERS: frozenset[str] = frozenset(
    ("discount_rate", "tax_rate", "royalty_rate", "working_interest")
)

# Drivers that must remain strictly positive (prices and costs).
_POSITIVE_DRIVERS: frozenset[str] = frozenset(
    (
        "oil_price",
        "gas_price",
        "capex_per_well",
        "opex_per_stb",
        "water_handling_cost",
    )
)

# Default standard-deviation fractions (of the base value) used by the Monte
# Carlo analysis when the caller does not supply ``sigma_frac``.
_DEFAULT_SIGMA_FRAC: dict[str, float] = {
    "oil_price": 0.15,
    "gas_price": 0.15,
    "capex_per_well": 0.15,
    "opex_per_stb": 0.10,
    "water_handling_cost": 0.10,
    "discount_rate": 0.20,
}

# Default correlation matrix for the Monte-Carlo uncertain inputs, ordered as
# (oil_price, gas_price, capex_per_well, opex_per_stb, water_handling_cost,
# discount_rate).
_DEFAULT_CORRELATION: np.ndarray = np.array(
    [
        [1.00, 0.50, 0.30, 0.30, 0.30, 0.00],
        [0.50, 1.00, 0.30, 0.30, 0.30, 0.00],
        [0.30, 0.30, 1.00, 0.50, 0.50, 0.00],
        [0.30, 0.30, 0.50, 1.00, 0.50, 0.00],
        [0.30, 0.30, 0.50, 0.50, 1.00, 0.00],
        [0.00, 0.00, 0.00, 0.00, 0.00, 1.00],
    ]
)

_MONTE_CARLO_ORDER: tuple[str, ...] = (
    "oil_price",
    "gas_price",
    "capex_per_well",
    "opex_per_stb",
    "water_handling_cost",
    "discount_rate",
)


class EconomicsInputs(BaseModel):
    """Validated after-tax economics inputs.

    Attributes:
        oil_price: Oil price in USD/stb (must be positive).
        gas_price: Gas price in USD/Mscf (must be positive).
        capex_per_well: Capital expenditure per well in USD (must be positive).
        opex_per_stb: Operating expenditure in USD/stb net oil (must be positive).
        water_handling_cost: Water handling cost in USD/stb water (must be positive).
        discount_rate: Annual discount rate, fraction in [0, 1].
        project_years: Project life in years (must be >= 1).
        tax_rate: Income tax rate, fraction in [0, 1].
        royalty_rate: Royalty rate, fraction in [0, 1].
        working_interest: Working interest, fraction in [0, 1].
    """

    model_config = ConfigDict(frozen=True, extra="forbid")

    oil_price: float = Field(..., gt=0)
    gas_price: float = Field(..., gt=0)
    capex_per_well: float = Field(..., gt=0)
    opex_per_stb: float = Field(..., gt=0)
    water_handling_cost: float = Field(..., gt=0)
    discount_rate: float = Field(..., ge=0.0, le=1.0)
    project_years: int = Field(..., ge=1)
    tax_rate: float = Field(..., ge=0.0, le=1.0)
    royalty_rate: float = Field(..., ge=0.0, le=1.0)
    working_interest: float = Field(..., ge=0.0, le=1.0)

    @field_validator(
        "oil_price",
        "gas_price",
        "capex_per_well",
        "opex_per_stb",
        "water_handling_cost",
    )
    @classmethod
    def _check_positive(cls, v: float, info) -> float:
        if not np.isfinite(v) or v <= 0.0:
            raise ValueError(f"{info.field_name} must be positive and finite")
        return float(v)

    @field_validator("discount_rate", "tax_rate", "royalty_rate", "working_interest")
    @classmethod
    def _check_unit_rate(cls, v: float, info) -> float:
        if not np.isfinite(v) or not 0.0 <= v <= 1.0:
            raise ValueError(f"{info.field_name} must be in [0, 1]")
        return float(v)

    @field_validator("project_years")
    @classmethod
    def _check_years(cls, v: int) -> int:
        if not np.isfinite(v) or v < 1:
            raise ValueError("project_years must be a positive integer")
        return int(v)


# ---------------------------------------------------------------------------
# Structured results
# ---------------------------------------------------------------------------


class NPVResult(BaseModel):
    """Result of an after-tax NPV evaluation."""

    model_config = ConfigDict(frozen=True)

    npv: float
    """After-tax net present value in USD."""
    pre_tax_npv: float
    """Pre-tax net present value in USD (income tax set to zero)."""
    total_tax: float
    """Cumulative income tax paid over the project life in USD."""
    total_royalty: float
    """Cumulative royalty paid over the project life in USD."""
    annual_cash_flows: list[float]
    """After-tax cash flows [CF_0, CF_1, ..., CF_n] in USD."""
    irr: float | None = None
    """Internal rate of return (fraction), or None when no root exists."""
    payback_years: float | None = None
    """Time to cumulative cash flow > 0 in years, or None if never."""


class TornadoRow(BaseModel):
    """Single one-at-a-time tornado sensitivity row."""

    model_config = ConfigDict(frozen=True)

    driver: str
    base_value: float
    npv_lo: float
    npv_hi: float
    impact: float


class TornadoResult(BaseModel):
    """Tornado sensitivity rows sorted by descending impact."""

    model_config = ConfigDict(frozen=True)

    rows: list[TornadoRow]


class MonteCarloResult(BaseModel):
    """P10/P50/P90 NPV distribution from correlated sampling."""

    model_config = ConfigDict(frozen=True)

    p10: float
    p50: float
    p90: float
    mean: float
    std: float
    seed: int
    n_samples: int
    samples: list[float]


class ESMDAResult(BaseModel):
    """Single ES-MDA analysis update."""

    model_config = ConfigDict(frozen=True)

    parameter_names: list[str]
    prior_means: list[float]
    post_means: list[float]
    updated_ensemble: list[dict[str, float]]
    prior_mismatch: float
    alpha: float


class EconomicsResult(BaseModel):
    """Aggregated result of a full economics evaluation."""

    model_config = ConfigDict(frozen=True)

    npv: float
    irr: float | None
    payback_years: float | None
    p10: float
    p50: float
    p90: float
    tornado: list[TornadoRow]
    es_mda: ESMDAResult | None = None


# ---------------------------------------------------------------------------
# Cash-flow engine
# ---------------------------------------------------------------------------


def _cash_flow_profile(
    inputs: EconomicsInputs,
    *,
    n_wells: int,
    initial_oil_rate_stb_d: float,
    annual_decline: float,
    initial_water_cut: float,
    water_cut_growth_per_year: float,
    gas_oil_ratio_scf_stb: float,
    tax_rate: float | None = None,
) -> list[float]:
    """After-tax annual cash flows [CF_0, CF_1, ..., CF_n] (equation [1],[2]).

    CF_0 is the negative CAPEX.  Each subsequent year applies straight-line
    depreciation (equation [5]), royalty (equation [3]) and income tax
    (equation [4]) to the gross revenue less operating and water-handling cost.
    """
    if n_wells < 1:
        raise ValueError("n_wells must be >= 1")
    if not 0.0 <= annual_decline < 1.0:
        raise ValueError("annual_decline must lie in [0, 1)")
    if not 0.0 <= initial_water_cut <= 1.0:
        raise ValueError("initial_water_cut must lie in [0, 1]")
    effective_tax = inputs.tax_rate if tax_rate is None else tax_rate

    capex = inputs.capex_per_well * float(n_wells)
    depreciation = capex / float(inputs.project_years)

    flows: list[float] = [-capex]
    rate = float(initial_oil_rate_stb_d)
    wct = float(initial_water_cut)
    wi = inputs.working_interest

    for _ in range(1, inputs.project_years + 1):
        net_oil = rate * (1.0 - wct)
        water = rate * wct
        gas = rate * gas_oil_ratio_scf_stb

        oil_revenue = net_oil * DAYS_PER_YEAR * inputs.oil_price * wi
        gas_revenue = gas * DAYS_PER_YEAR * inputs.gas_price * wi
        royalty = (oil_revenue + gas_revenue) * inputs.royalty_rate
        opex_cost = net_oil * DAYS_PER_YEAR * inputs.opex_per_stb * wi
        water_cost = water * DAYS_PER_YEAR * inputs.water_handling_cost * wi

        taxable = (
            oil_revenue + gas_revenue - royalty - opex_cost - water_cost - depreciation
        )
        tax = max(taxable, 0.0) * effective_tax

        cf = oil_revenue + gas_revenue - royalty - opex_cost - water_cost - tax
        flows.append(cf)

        rate *= 1.0 - annual_decline
        wct = min(1.0, wct + water_cut_growth_per_year)

    return flows


def _npv_from_flows(flows: Sequence[float], discount_rate: float) -> float:
    """Discounted present value of a cash-flow profile (equation [1])."""
    total = 0.0
    for t, cf in enumerate(flows):
        total += cf / ((1.0 + discount_rate) ** t)
    return float(total)


def _irr_from_flows(flows: Sequence[float]) -> float | None:
    """Internal rate of return by bisection on NPV(r) = 0 (equation [6])."""

    def npv_at(r: float) -> float:
        return _npv_from_flows(flows, r)

    if npv_at(0.0) <= 0.0 and npv_at(1.0) <= 0.0:
        return None

    lo, hi = -0.99, 1.0
    flo = npv_at(lo)
    while npv_at(hi) > 0.0 and hi < 100.0:
        lo, hi = hi, hi * 2.0
        flo = npv_at(lo)
    if npv_at(hi) > 0.0:
        return None

    for _ in range(200):
        mid = 0.5 * (lo + hi)
        fm = npv_at(mid)
        if flo * fm <= 0.0:
            hi = mid
        else:
            lo, flo = mid, fm
    return 0.5 * (lo + hi)


def _payback_from_flows(flows: Sequence[float]) -> float | None:
    """First time cumulative cash flow exceeds 0 (equation [7])."""
    cumulative = 0.0
    for t, cf in enumerate(flows):
        previous = cumulative
        cumulative += cf
        if cumulative > 0.0:
            if t == 0:
                return 0.0
            return float((t - 1) + (0.0 - previous) / cf)
    return None


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------


def npv_after_tax(
    inputs: EconomicsInputs,
    *,
    n_wells: int = 1,
    initial_oil_rate_stb_d: float = 1000.0,
    annual_decline: float = 0.08,
    initial_water_cut: float = 0.20,
    water_cut_growth_per_year: float = 0.0,
    gas_oil_ratio_scf_stb: float = 100.0,
) -> NPVResult:
    """After-tax NPV with depreciation, tax and royalty.

    Returns a structured :class:`NPVResult` containing the after-tax NPV,
    pre-tax NPV, cumulative tax and royalty, the annual cash-flow profile,
    IRR and simple payback.
    """
    flows = _cash_flow_profile(
        inputs,
        n_wells=n_wells,
        initial_oil_rate_stb_d=initial_oil_rate_stb_d,
        annual_decline=annual_decline,
        initial_water_cut=initial_water_cut,
        water_cut_growth_per_year=water_cut_growth_per_year,
        gas_oil_ratio_scf_stb=gas_oil_ratio_scf_stb,
    )
    pre_tax_flows = _cash_flow_profile(
        inputs,
        n_wells=n_wells,
        initial_oil_rate_stb_d=initial_oil_rate_stb_d,
        annual_decline=annual_decline,
        initial_water_cut=initial_water_cut,
        water_cut_growth_per_year=water_cut_growth_per_year,
        gas_oil_ratio_scf_stb=gas_oil_ratio_scf_stb,
        tax_rate=0.0,
    )

    npv = _npv_from_flows(flows, inputs.discount_rate)
    pre_tax_npv = _npv_from_flows(pre_tax_flows, inputs.discount_rate)

    capex = inputs.capex_per_well * float(n_wells)
    depreciation = capex / float(inputs.project_years)
    total_tax = 0.0
    total_royalty = 0.0
    rate = float(initial_oil_rate_stb_d)
    wct = float(initial_water_cut)
    wi = inputs.working_interest
    for _ in range(1, inputs.project_years + 1):
        net_oil = rate * (1.0 - wct)
        water = rate * wct
        gas = rate * gas_oil_ratio_scf_stb
        oil_revenue = net_oil * DAYS_PER_YEAR * inputs.oil_price * wi
        gas_revenue = gas * DAYS_PER_YEAR * inputs.gas_price * wi
        royalty = (oil_revenue + gas_revenue) * inputs.royalty_rate
        opex_cost = net_oil * DAYS_PER_YEAR * inputs.opex_per_stb * wi
        water_cost = water * DAYS_PER_YEAR * inputs.water_handling_cost * wi
        taxable = oil_revenue + gas_revenue - royalty - opex_cost - water_cost - depreciation
        total_tax += max(taxable, 0.0) * inputs.tax_rate
        total_royalty += royalty
        rate *= 1.0 - annual_decline
        wct = min(1.0, wct + water_cut_growth_per_year)

    return NPVResult(
        npv=float(npv),
        pre_tax_npv=float(pre_tax_npv),
        total_tax=float(total_tax),
        total_royalty=float(total_royalty),
        annual_cash_flows=[float(f) for f in flows],
        irr=_irr_from_flows(flows),
        payback_years=_payback_from_flows(flows),
    )


def irr(
    inputs: EconomicsInputs,
    *,
    n_wells: int = 1,
    initial_oil_rate_stb_d: float = 1000.0,
    annual_decline: float = 0.08,
    initial_water_cut: float = 0.20,
    water_cut_growth_per_year: float = 0.0,
    gas_oil_ratio_scf_stb: float = 100.0,
) -> float | None:
    """Internal rate of return (fraction) by bisection, or None if no root."""
    flows = _cash_flow_profile(
        inputs,
        n_wells=n_wells,
        initial_oil_rate_stb_d=initial_oil_rate_stb_d,
        annual_decline=annual_decline,
        initial_water_cut=initial_water_cut,
        water_cut_growth_per_year=water_cut_growth_per_year,
        gas_oil_ratio_scf_stb=gas_oil_ratio_scf_stb,
    )
    return _irr_from_flows(flows)


def payback_period(
    inputs: EconomicsInputs,
    *,
    n_wells: int = 1,
    initial_oil_rate_stb_d: float = 1000.0,
    annual_decline: float = 0.08,
    initial_water_cut: float = 0.20,
    water_cut_growth_per_year: float = 0.0,
    gas_oil_ratio_scf_stb: float = 100.0,
) -> float | None:
    """Time to cumulative after-tax cash flow > 0 in years, or None if never."""
    flows = _cash_flow_profile(
        inputs,
        n_wells=n_wells,
        initial_oil_rate_stb_d=initial_oil_rate_stb_d,
        annual_decline=annual_decline,
        initial_water_cut=initial_water_cut,
        water_cut_growth_per_year=water_cut_growth_per_year,
        gas_oil_ratio_scf_stb=gas_oil_ratio_scf_stb,
    )
    return _payback_from_flows(flows)


def monte_carlo_npv(
    inputs: EconomicsInputs,
    *,
    n_samples: int = 2000,
    seed: int = 42,
    sigma_frac: dict[str, float] | None = None,
    correlation: np.ndarray | None = None,
    n_wells: int = 1,
    initial_oil_rate_stb_d: float = 1000.0,
    annual_decline: float = 0.08,
    initial_water_cut: float = 0.20,
    water_cut_growth_per_year: float = 0.0,
    gas_oil_ratio_scf_stb: float = 100.0,
) -> MonteCarloResult:
    """P10/P50/P90 NPV distribution with correlated uncertain inputs.

    Uncertain inputs (oil_price, gas_price, capex_per_well, opex_per_stb,
    water_handling_cost, discount_rate) are drawn from a correlated lognormal
    distribution centred on the base ``inputs`` values with the supplied
    standard-deviation fractions and correlation matrix.  All other inputs are
    held fixed.  Seeded RNG makes the distribution reproducible.
    """
    if n_samples < 1:
        raise ValueError("n_samples must be >= 1")
    sigma = {**_DEFAULT_SIGMA_FRAC, **{k: float(v) for k, v in (sigma_frac or {}).items()}}
    for name in _MONTE_CARLO_ORDER:
        if sigma[name] <= 0.0:
            raise ValueError(f"sigma_frac['{name}'] must be positive")
    corr = np.asarray(_DEFAULT_CORRELATION if correlation is None else correlation, dtype=float)
    if corr.shape != (len(_MONTE_CARLO_ORDER), len(_MONTE_CARLO_ORDER)):
        raise ValueError("correlation must be a 6x6 matrix")

    rng = np.random.default_rng(seed)
    try:
        chol = np.linalg.cholesky(corr)
    except np.linalg.LinAlgError as exc:
        raise ValueError("correlation matrix must be positive-definite") from exc

    base_values = np.array([getattr(inputs, name) for name in _MONTE_CARLO_ORDER], dtype=float)
    sigmas = np.array([sigma[name] for name in _MONTE_CARLO_ORDER], dtype=float)

    samples: list[float] = []
    for _ in range(n_samples):
        z = chol @ rng.standard_normal(len(_MONTE_CARLO_ORDER))
        perturbed: dict[str, float] = {}
        for i, name in enumerate(_MONTE_CARLO_ORDER):
            value = base_values[i] * float(np.exp(sigmas[i] * z[i]))
            if name == "discount_rate":
                value = float(min(max(value, 0.0), 1.0))
            perturbed[name] = value
        member = inputs.model_copy(update=perturbed)
        flows = _cash_flow_profile(
            member,
            n_wells=n_wells,
            initial_oil_rate_stb_d=initial_oil_rate_stb_d,
            annual_decline=annual_decline,
            initial_water_cut=initial_water_cut,
            water_cut_growth_per_year=water_cut_growth_per_year,
            gas_oil_ratio_scf_stb=gas_oil_ratio_scf_stb,
        )
        samples.append(_npv_from_flows(flows, member.discount_rate))

    arr = np.asarray(samples, dtype=float)
    p10 = float(np.percentile(arr, 10))
    p50 = float(np.percentile(arr, 50))
    p90 = float(np.percentile(arr, 90))
    return MonteCarloResult(
        p10=p10,
        p50=p50,
        p90=p90,
        mean=float(arr.mean()),
        std=float(arr.std()),
        seed=int(seed),
        n_samples=int(n_samples),
        samples=[float(s) for s in samples],
    )


def tornado_sensitivity(
    inputs: EconomicsInputs,
    *,
    spread: float = 0.10,
    n_wells: int = 1,
    initial_oil_rate_stb_d: float = 1000.0,
    annual_decline: float = 0.08,
    initial_water_cut: float = 0.20,
    water_cut_growth_per_year: float = 0.0,
    gas_oil_ratio_scf_stb: float = 100.0,
) -> TornadoResult:
    """One-at-a-time NPV sensitivity to each economic driver.

    Each driver is perturbed to base * (1 - spread) and base * (1 + spread)
    (rates are clipped to [0, 1]).  Rows are sorted by descending impact
    ``abs(npv_hi - npv_lo)``.
    """
    if not 0.0 < spread < 1.0:
        raise ValueError("spread must lie in (0, 1)")

    def npv_with(driver: str, value: float) -> float:
        member = inputs.model_copy(update={driver: value})
        flows = _cash_flow_profile(
            member,
            n_wells=n_wells,
            initial_oil_rate_stb_d=initial_oil_rate_stb_d,
            annual_decline=annual_decline,
            initial_water_cut=initial_water_cut,
            water_cut_growth_per_year=water_cut_growth_per_year,
            gas_oil_ratio_scf_stb=gas_oil_ratio_scf_stb,
        )
        return _npv_from_flows(flows, member.discount_rate)

    rows: list[TornadoRow] = []
    for driver in _TORNADO_DRIVERS:
        base = getattr(inputs, driver)
        lo_value = base * (1.0 - spread)
        hi_value = base * (1.0 + spread)
        if driver in _RATE_DRIVERS:
            lo_value = min(max(lo_value, 0.0), 1.0)
            hi_value = min(max(hi_value, 0.0), 1.0)
        elif driver in _POSITIVE_DRIVERS:
            lo_value = max(lo_value, 1e-9)
        npv_lo = npv_with(driver, lo_value)
        npv_hi = npv_with(driver, hi_value)
        rows.append(
            TornadoRow(
                driver=driver,
                base_value=float(base),
                npv_lo=float(npv_lo),
                npv_hi=float(npv_hi),
                impact=float(abs(npv_hi - npv_lo)),
            )
        )
    rows.sort(key=lambda r: r.impact, reverse=True)
    return TornadoResult(rows=rows)


def es_mda_iteration(
    ensemble: Sequence[dict[str, float]],
    observed: Sequence[float],
    simulated: Sequence[Sequence[float]],
    param_names: Sequence[str],
    *,
    alpha: float = 1.0,
    obs_error: float = 0.1,
    seed: int = 42,
) -> ESMDAResult:
    """Single Ensemble Smoother with Multiple Data Assimilation update.

    Perturbs each ensemble member's parameters based on the mismatch between
    observed and simulated production (equation [8]) using perturbed
    observations and an inflation factor ``alpha``.  Seeded RNG makes the
    update reproducible.

    Arguments:
        ensemble: list of member parameter dicts (length n_members).
        observed: observed production data vector (length n_obs).
        simulated: simulated production per member (n_members x n_obs).
        param_names: parameter names (length n_params).
        alpha: ES-MDA inflation factor (typically 1/N_iter for N iterations).
        obs_error: observation error standard deviation (fraction of data).
        seed: RNG seed for perturbed observations.
    """
    if alpha <= 0.0:
        raise ValueError("alpha must be positive")
    if obs_error <= 0.0:
        raise ValueError("obs_error must be positive")
    if len(ensemble) < 2:
        raise ValueError("ensemble must contain at least 2 members")

    param_names = list(param_names)
    n_members = len(ensemble)
    n_params = len(param_names)
    n_obs = len(observed)

    theta = np.array(
        [[float(member[name]) for name in param_names] for member in ensemble],
        dtype=float,
    )
    if theta.shape != (n_members, n_params):
        raise ValueError("every ensemble member must provide all param_names")

    d_sim = np.asarray(simulated, dtype=float)
    if d_sim.shape != (n_members, n_obs):
        raise ValueError("simulated must have shape (n_members, n_obs)")
    d_obs = np.asarray(observed, dtype=float)
    if d_obs.shape != (n_obs,):
        raise ValueError("observed must have shape (n_obs,)")

    theta_mean = theta.mean(axis=0)
    d_mean = d_sim.mean(axis=0)
    a_theta = theta - theta_mean
    a_d = d_sim - d_mean
    c_theta_d = (a_theta.T @ a_d) / float(n_members - 1)
    c_dd = (a_d.T @ a_d) / float(n_members - 1)
    r_mat = (obs_error ** 2) * np.eye(n_obs)
    gain = c_theta_d @ np.linalg.pinv(c_dd + alpha * r_mat)

    rng = np.random.default_rng(seed)
    updated_ensemble: list[dict[str, float]] = []
    for j in range(n_members):
        eps = rng.multivariate_normal(np.zeros(n_obs), alpha * r_mat)
        increment = gain @ (d_obs + eps - d_sim[j])
        updated_ensemble.append(
            {name: float(theta[j, i] + increment[i]) for i, name in enumerate(param_names)}
        )

    post_theta = np.array(
        [[float(member[name]) for name in param_names] for member in updated_ensemble],
        dtype=float,
    )
    prior_mismatch = float(np.mean((d_sim - d_obs[None, :]) ** 2))

    return ESMDAResult(
        parameter_names=param_names,
        prior_means=[float(v) for v in theta_mean],
        post_means=[float(v) for v in post_theta.mean(axis=0)],
        updated_ensemble=updated_ensemble,
        prior_mismatch=prior_mismatch,
        alpha=float(alpha),
    )


def evaluate_all(
    inputs: EconomicsInputs,
    *,
    mc_seed: int = 42,
    n_mc_samples: int = 2000,
    run_es_mda: bool = False,
    es_mda_ensemble: Sequence[dict[str, float]] | None = None,
    es_mda_observed: Sequence[float] | None = None,
    es_mda_simulated: Sequence[Sequence[float]] | None = None,
    es_mda_param_names: Sequence[str] | None = None,
    **npv_kwargs,
) -> EconomicsResult:
    """Convenience: NPV/IRR/payback + Monte-Carlo P10/P50/P90 + tornado.

    Optionally runs a single ES-MDA update when ``run_es_mda`` is True and the
    required ensemble arguments are supplied.
    """
    result = npv_after_tax(inputs, **npv_kwargs)
    mc = monte_carlo_npv(inputs, seed=mc_seed, n_samples=n_mc_samples, **npv_kwargs)
    tornado = tornado_sensitivity(inputs, **npv_kwargs)

    es_mda_result: ESMDAResult | None = None
    if run_es_mda:
        missing = [
            name
            for name, value in (
                ("es_mda_ensemble", es_mda_ensemble),
                ("es_mda_observed", es_mda_observed),
                ("es_mda_simulated", es_mda_simulated),
                ("es_mda_param_names", es_mda_param_names),
            )
            if value is None
        ]
        if missing:
            raise ValueError(
                f"required when run_es_mda=True: {', '.join(missing)}"
            )
        es_mda_result = es_mda_iteration(
            es_mda_ensemble,
            es_mda_observed,
            es_mda_simulated,
            es_mda_param_names,
        )

    return EconomicsResult(
        npv=result.npv,
        irr=result.irr,
        payback_years=result.payback_years,
        p10=mc.p10,
        p50=mc.p50,
        p90=mc.p90,
        tornado=tornado.rows,
        es_mda=es_mda_result,
    )
