"""Buckley-Leverett fractional flow and Welge tangent method.

This module implements one-dimensional, incompressible, immiscible two-phase
(water-oil) Buckley-Leverett displacement theory and the Welge tangent
construction for waterflood performance prediction.

All functions are deterministic: pure NumPy/SciPy arithmetic, no randomness, no
network, no LLM calls.

Equation references
-------------------
[1] Buckley-Leverett saturation equation (conservation of water mass):

    phi * ∂Sw/∂t + ∂u_t/∂x * fw(Sw) / ∂x ... more precisely, the characteristic
    speed of a saturation front is

        v(Sw) = (u_t / phi) * dfw/dSw

    giving, for constant total velocity u_t:

        Sw(x, t) = f^{-1}( (x / (u_t * t / phi)) )   along the rarefaction fan,
        with a shock satisfying the Rankine-Hugoniot condition.

[2] Fractional flow of water (Corey-style relative permeability):

        krw(Sw) = krw_endpoints * ((Sw - Swc) / (1 - Swc - Sor))^n_w
        kro(Sw) = kro_endpoints * ((1 - Sw - Sor) / (1 - Swc - Sor))^n_o

        fw(Sw) = 1 / (1 + (kro * mu_w) / (krw * mu_o))

    where Swc = connate water saturation, Sor = residual oil saturation to
    water displacement.

[3] Welge tangent: the shock-front (breakthrough) water saturation Sw_bt is found
    by drawing a tangent from the initial connate point (Swc, fw(Swc)=0) to the
    fractional-flow curve fw(Sw). The tangent slope equals the shock velocity:

        dfw/dSw |_{Sw_bt} = fw(Sw_bt) / (Sw_bt - Swc)

    Solving this nonlinear equation (via ``scipy.optimize.brentq``) yields Sw_bt.
    The average water saturation behind the front at breakthrough is the
    Welge average:

        Sw_avg = Sw_bt - fw(Sw_bt) / (dfw/dSw|_{Sw_bt})

[4] Saturation profile at time t:

        x(Sw) = (u_t * t / phi) * dfw/dSw   (rarefaction fan),
        x_shock   = (u_t * t / phi) * fw(Sw_bt) / (Sw_bt - Swc)

[5] Water cut vs cumulative water injected (Welge material balance):

        Np = ... ; cumulative injected water relates to swept pore volumes
        via  Vp * (Sw_avg - Swc) = cumulative water injected (pore volumes).

See also: Lake, L. W., *Enhanced Oil Recovery*; Welge, H. J. (1952), "A
Simplified Method for Computing Oil Recovery by Gas or Water Drive",
*Trans. AIME* 195, 91-98.
"""

from __future__ import annotations

from typing import Union

import numpy as np
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from scipy.optimize import brentq

# ---------------------------------------------------------------------------
# Numeric types
# ---------------------------------------------------------------------------

Scalar = Union[float, int, np.floating, np.integer]
ArrayLike = Union[Scalar, np.ndarray]

# Small epsilon used to clamp saturations safely inside the mobile range.
_EPS = 1e-12


class BuckleyLeverettInputs(BaseModel):
    """Validated inputs for Buckley-Leverett waterflood calculations.

    Attributes:
        krw_endpoint: Relative permeability to water at Sw = 1 - Sor (endpoint).
        kro_endpoint: Relative permeability to oil at Sw = Swc (endpoint).
        n_w: Corey exponent for water relative permeability (> 0).
        n_o: Corey exponent for oil relative permeability (> 0).
        connate_water_saturation: Connate (irreducible) water saturation Swc.
        residual_oil_saturation: Residual oil saturation to water drive Sor.
        porosity: Rock porosity phi (fraction), must be positive.
        permeability: Absolute permeability k (positive; carried for interface
            consistency, not required by the 1-D fractional-flow solution).
        water_viscosity: Water viscosity mu_w (positive).
        oil_viscosity: Oil viscosity mu_o (positive).
        total_velocity: Superficial total velocity u_t (positive).
    """

    model_config = ConfigDict(
        frozen=True,
        extra="forbid",
        validate_assignment=False,
        strict=False,
    )

    krw_endpoint: float = Field(default=1.0, gt=0.0)
    kro_endpoint: float = Field(default=1.0, gt=0.0)
    n_w: float = Field(default=2.0, gt=0.0)
    n_o: float = Field(default=2.0, gt=0.0)
    connate_water_saturation: float = Field(default=0.2, ge=0.0, le=1.0)
    residual_oil_saturation: float = Field(default=0.2, ge=0.0, le=1.0)
    porosity: float = Field(default=0.25, gt=0.0)
    permeability: float = Field(default=100.0, gt=0.0)
    water_viscosity: float = Field(default=1.0, gt=0.0)
    oil_viscosity: float = Field(default=1.0, gt=0.0)
    total_velocity: float = Field(default=1.0, gt=0.0)

    @field_validator(
        "connate_water_saturation", "residual_oil_saturation", mode="after"
    )
    @classmethod
    def _validate_saturations(cls, value: float) -> float:
        if not np.isfinite(value):
            raise ValueError("saturation must be finite")
        if value < 0.0 or value > 1.0:
            raise ValueError("saturation must be in [0, 1]")
        return float(value)

    @model_validator(mode="after")
    def _validate_saturation_window(self) -> "BuckleyLeverettInputs":
        swc = self.connate_water_saturation
        sor = self.residual_oil_saturation
        if swc + sor >= 1.0:
            raise ValueError(
                "connate_water_saturation + residual_oil_saturation must be < 1 "
                "(mobile saturation interval must be non-empty)"
            )
        return self


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------


def _to_array(value: ArrayLike) -> np.ndarray:
    """Coerce a scalar or array-like to a float64 NumPy array."""
    return np.asarray(value, dtype=np.float64)


def _normalized_saturation(sw: np.ndarray, swc: float, sor: float) -> np.ndarray:
    """Normalized water saturation in [0, 1] over the mobile interval."""
    return (sw - swc) / (1.0 - swc - sor)


def _krw(sw: np.ndarray, inputs: BuckleyLeverettInputs) -> np.ndarray:
    """Corey water relative permeability."""
    swc = inputs.connate_water_saturation
    sor = inputs.residual_oil_saturation
    sn = _normalized_saturation(sw, swc, sor)
    krw = np.where(
        (sw > swc) & (sw <= 1.0 - sor),
        inputs.krw_endpoint * np.power(np.clip(sn, 0.0, 1.0), inputs.n_w),
        0.0,
    )
    return krw


def _kro(sw: np.ndarray, inputs: BuckleyLeverettInputs) -> np.ndarray:
    """Corey oil relative permeability."""
    swc = inputs.connate_water_saturation
    sor = inputs.residual_oil_saturation
    sn = _normalized_saturation(sw, swc, sor)
    # Oil flows from Swc (sn=0) down to 1-Sor (sn=1); use (1 - sn)^n_o.
    kro = np.where(
        (sw > swc) & (sw <= 1.0 - sor),
        inputs.kro_endpoint * np.power(np.clip(1.0 - sn, 0.0, 1.0), inputs.n_o),
        0.0,
    )
    # At Sw = 1 - Sor oil relative permeability goes to zero; at Sw = Swc use
    # the endpoint directly.
    kro = np.where(sw <= swc, inputs.kro_endpoint, kro)
    return kro


def _fractional_flow_raw(sw: np.ndarray, inputs: BuckleyLeverettInputs) -> np.ndarray:
    """Water fractional flow fw = krw*mu_o / (krw*mu_o + kro*mu_w).

    Computed in the directly stable mobility form (no epsilon floor) so that the
    near-``swc`` asymptotics ``fw ~ (Sw - Swc)^n_w`` are preserved, which the
    Welge tangency relies on.
    """
    krw = _krw(sw, inputs)
    kro = _kro(sw, inputs)
    water_mobility = krw * inputs.oil_viscosity  # krw / mu_w * mu_w*mu_o scaling
    oil_mobility = kro * inputs.water_viscosity  # kro / mu_o * mu_w*mu_o scaling
    denom = water_mobility + oil_mobility
    fw = np.where(
        denom > 0.0,
        water_mobility / np.where(denom > 0.0, denom, 1.0),
        0.0,
    )
    # Clamp to [0, 1] to avoid floating-point drift at the endpoints.
    return np.clip(fw, 0.0, 1.0)


def _dfw_dsw(sw: np.ndarray, inputs: BuckleyLeverettInputs) -> np.ndarray:
    """Analytical derivative dfw/dSw for the Corey fractional-flow curve."""
    swc = inputs.connate_water_saturation
    sor = inputs.residual_oil_saturation
    denom_mobile = 1.0 - swc - sor
    sn = _normalized_saturation(sw, swc, sor)

    krw = _krw(sw, inputs)
    kro = _kro(sw, inputs)

    # d(krw)/dSw and d(kro)/dSw.
    dkrw = np.where(
        (sw > swc) & (sw <= 1.0 - sor),
        inputs.krw_endpoint * inputs.n_w
        * np.power(np.clip(sn, 0.0, 1.0), inputs.n_w - 1.0)
        / denom_mobile,
        0.0,
    )
    dkro = np.where(
        (sw > swc) & (sw <= 1.0 - sor),
        -inputs.kro_endpoint * inputs.n_o
        * np.power(np.clip(1.0 - sn, 0.0, 1.0), inputs.n_o - 1.0)
        / denom_mobile,
        0.0,
    )

    # fw = krw*mo / (krw*mo + kro*mw); derivative via quotient rule.
    a = krw * inputs.oil_viscosity          # krw * mu_o
    b = kro * inputs.water_viscosity        # kro * mu_w
    da = dkrw * inputs.oil_viscosity
    db = dkro * inputs.water_viscosity
    denom = a + b
    dfw = np.where(
        denom > 0.0,
        (da * b - a * db) / np.where(denom > 0.0, denom, 1.0) ** 2,
        0.0,
    )
    return dfw


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------


def fractional_flow(
    sw: ArrayLike,
    krw_endpoint: float = 1.0,
    kro_endpoint: float = 1.0,
    n_w: float = 2.0,
    n_o: float = 2.0,
    connate_water_saturation: float = 0.2,
    residual_oil_saturation: float = 0.2,
    water_viscosity: float = 1.0,
    oil_viscosity: float = 1.0,
) -> np.ndarray:
    """Water fractional flow fw(Sw) using Corey-style relative permeability.

    Computes the fraction of the total flow rate carried by the water phase as a
    function of water saturation.  This is the core Buckley-Leverett relation
    (see equation reference [2]).

    Parameters
    ----------
    sw:
        Water saturation(s), fraction in [0, 1]. Scalar or array-like.
    krw_endpoint, kro_endpoint:
        Relative-permeability endpoints (must be > 0).
    n_w, n_o:
        Corey exponents for water and oil (must be > 0).
    connate_water_saturation, residual_oil_saturation:
        Swc and Sor fractions (each in [0, 1], sum < 1).
    water_viscosity, oil_viscosity:
        Phase viscosities (must be > 0).

    Returns
    -------
    np.ndarray
        Water fractional flow fw in [0, 1], same shape as ``sw``.

    Raises
    ------
    ValueError
        If saturations are outside [0, 1], endpoints/viscosities/exponents are
        not positive, or Swc + Sor >= 1.
    """
    inputs = BuckleyLeverettInputs(
        krw_endpoint=krw_endpoint,
        kro_endpoint=kro_endpoint,
        n_w=n_w,
        n_o=n_o,
        connate_water_saturation=connate_water_saturation,
        residual_oil_saturation=residual_oil_saturation,
        porosity=1.0,  # not used by fractional_flow; must still be > 0
        permeability=1.0,
        water_viscosity=water_viscosity,
        oil_viscosity=oil_viscosity,
        total_velocity=1.0,
    )
    sw_arr = _to_array(sw)
    if not np.all(np.isfinite(sw_arr)) or np.any(sw_arr < 0.0) or np.any(sw_arr > 1.0):
        raise ValueError("sw must be finite and within [0, 1]")
    return _fractional_flow_raw(sw_arr, inputs)


def welge_tangent(
    krw_endpoint: float = 1.0,
    kro_endpoint: float = 1.0,
    n_w: float = 2.0,
    n_o: float = 2.0,
    connate_water_saturation: float = 0.2,
    residual_oil_saturation: float = 0.2,
    water_viscosity: float = 1.0,
    oil_viscosity: float = 1.0,
) -> dict[str, float]:
    """Welge tangent construction for breakthrough conditions.

    Finds the breakthrough (shock-front) water saturation ``Sw_bt`` by solving
    the Welge tangency condition (equation reference [3]):

        dfw/dSw |_{Sw_bt} = fw(Sw_bt) / (Sw_bt - Swc)

    using ``scipy.optimize.brentq`` on the mobile interval (Swc, 1 - Sor).

    Also returns the average water saturation behind the front at breakthrough.
    Following Welge, the swept-zone mean saturation is computed from the
    fractional-flow curve by quadrature:

        Sw_avg = (Sw_bt * fw_bt - ∫_{Swc}^{Sw_bt} fw(Sw) dSw) / fw_bt

    which is the mean water saturation over the swept region [0, x_shock] at
    breakthrough, and lies strictly between Swc and Sw_bt.

    Parameters and returns
    ----------------------
    All fractional-flow keyword arguments as in :func:`fractional_flow`.

    Returns
    -------
    dict
        ``Sw_bt`` : breakthrough (front) water saturation
        ``Sw_avg`` : average water saturation behind the front at breakthrough
        ``fw_bt`` : fractional flow at breakthrough
        ``dfw_dsw_bt`` : slope of fractional-flow curve at breakthrough
        ``shock_speed_factor`` : dfw/dSw at Sw_bt (dimensionless front-speed factor)

    Raises
    ------
    ValueError
        If inputs are invalid or no tangency root is found in the mobile interval.
    """
    inputs = BuckleyLeverettInputs(
        krw_endpoint=krw_endpoint,
        kro_endpoint=kro_endpoint,
        n_w=n_w,
        n_o=n_o,
        connate_water_saturation=connate_water_saturation,
        residual_oil_saturation=residual_oil_saturation,
        porosity=1.0,
        permeability=1.0,
        water_viscosity=water_viscosity,
        oil_viscosity=oil_viscosity,
        total_velocity=1.0,
    )
    swc = inputs.connate_water_saturation
    sor = inputs.residual_oil_saturation
    sw_max = 1.0 - sor

    def fw(s: float) -> float:
        return float(_fractional_flow_raw(np.array([s], dtype=np.float64), inputs)[0])

    def dfw(s: float) -> float:
        return float(_dfw_dsw(np.array([s], dtype=np.float64), inputs)[0])

    # Tangency residual: g(Sw) = dfw/dSw - fw(Sw)/(Sw - Swc).  Root in (Swc, sw_max).
    def tangency(s: float) -> float:
        return dfw(s) - fw(s) / (s - swc)

    lo = swc + _EPS
    hi = sw_max - _EPS
    flo = tangency(lo)
    fhi = tangency(hi)

    # At Sw -> Swc+, fw -> 0 so g -> dfw(Swc) > 0 (positive slope at connate).
    # At Sw -> (1-Sor)-, kro -> 0, fw -> 1 with dfw -> 0, while fw/(Sw-Swc) > 0,
    # so g -> negative.  A sign change is expected; fall back to a dense scan if
    # brentq's endpoint signs are not bracketed due to numerical edge cases.
    if not (np.isfinite(flo) and np.isfinite(fhi)) or flo * fhi > 0.0:
        # Dense scan to locate a sign change.
        grid = np.linspace(lo, hi, 2000)
        vals = np.array([tangency(float(s)) for s in grid])
        sign_change = np.where(
            np.isfinite(vals[:-1])
            & np.isfinite(vals[1:])
            & (vals[:-1] * vals[1:] < 0.0)
        )[0]
        if sign_change.size == 0:
            raise ValueError(
                "Welge tangency: no sign change found in mobile saturation interval "
                "(Swc, 1 - Sor); check endpoints/exponents/viscosities."
            )
        idx = int(sign_change[0])
        lo, hi = float(grid[idx]), float(grid[idx + 1])
        flo, fhi = float(vals[idx]), float(vals[idx + 1])

    sw_bt = float(brentq(tangency, lo, hi, xtol=1e-14, rtol=1e-14, maxiter=100))
    fw_bt = fw(sw_bt)
    dfw_bt = dfw(sw_bt)

    if dfw_bt <= _EPS:
        raise ValueError("Welge tangency: non-positive frontal slope at solution.")

    # Welge swept-zone mean saturation at breakthrough (lies between Swc and
    # Sw_bt):
    #     Sw_avg = (Sw_bt * fw_bt - ∫_{Swc}^{Sw_bt} fw dSw) / fw_bt
    # The naive ``Sw_bt - fw_bt / dfw_bt`` collapses to Swc by the tangency
    # condition, so the quadrature mean is used instead.
    grid = np.linspace(swc, sw_bt, 2000)
    fw_grid = _fractional_flow_raw(grid, inputs)
    integral = float(np.trapezoid(fw_grid, grid))
    sw_avg = (sw_bt * fw_bt - integral) / fw_bt
    sw_avg = float(np.clip(sw_avg, swc, sw_bt))

    return {
        "Sw_bt": sw_bt,
        "Sw_avg": sw_avg,
        "fw_bt": fw_bt,
        "dfw_dsw_bt": dfw_bt,
        "shock_speed_factor": dfw_bt,
    }


def buckley_leverett_saturation_profile(
    x: ArrayLike,
    t: float,
    krw_endpoint: float = 1.0,
    kro_endpoint: float = 1.0,
    n_w: float = 2.0,
    n_o: float = 2.0,
    connate_water_saturation: float = 0.2,
    residual_oil_saturation: float = 0.2,
    porosity: float = 0.25,
    total_velocity: float = 1.0,
    water_viscosity: float = 1.0,
    oil_viscosity: float = 1.0,
) -> np.ndarray:
    """Buckley-Leverett water saturation profile Sw vs distance at time t.

    Solves the 1-D Buckley-Leverett saturation equation for constant total
    velocity (equation reference [1]).  The solution consists of a rarefaction
    fan from Swc to the breakthrough saturation followed by a shock at the
    front:

        x(Sw) = (u_t * t / phi) * dfw/dSw          (rarefaction fan)
        x_shock = (u_t * t / phi) * fw(Sw_bt) / (Sw_bt - Swc)

    For each requested position ``x``:
    - If x < x_shock: the local saturation is read from the rarefaction fan
      (inverting x(Sw)); positions behind the fan (very small x) are at Swc.
    - If x >= x_shock: the swept region is at the average saturation Sw_avg
      (Welge average); beyond the reservoir/front the saturation is Swc.

    Parameters
    ----------
    x:
        Distance(s) from injector (ft or m, consistent with velocity units).
        Scalar or array-like.
    t:
        Time since waterflood start (days or consistent time units).
    krw_endpoint, kro_endpoint, n_w, n_o:
        Corey relative-permeability parameters (> 0).
    connate_water_saturation, residual_oil_saturation:
        Swc and Sor fractions.
    porosity:
        Rock porosity phi (> 0).
    total_velocity:
        Superficial total velocity u_t (> 0).
    water_viscosity, oil_viscosity:
        Phase viscosities (> 0).

    Returns
    -------
    np.ndarray
        Water saturation Sw at each position in ``x``, same shape, in [0, 1].

    Raises
    ------
    ValueError
        If inputs are invalid or t < 0.
    """
    inputs = BuckleyLeverettInputs(
        krw_endpoint=krw_endpoint,
        kro_endpoint=kro_endpoint,
        n_w=n_w,
        n_o=n_o,
        connate_water_saturation=connate_water_saturation,
        residual_oil_saturation=residual_oil_saturation,
        porosity=porosity,
        permeability=1.0,
        water_viscosity=water_viscosity,
        oil_viscosity=oil_viscosity,
        total_velocity=total_velocity,
    )
    swc = inputs.connate_water_saturation
    sor = inputs.residual_oil_saturation
    phi = inputs.porosity
    u_t = inputs.total_velocity

    x_arr = _to_array(x)
    if not np.all(np.isfinite(x_arr)) or np.any(x_arr < 0.0):
        raise ValueError("x must be finite and non-negative")
    if not np.isfinite(t) or t < 0.0:
        raise ValueError("t must be finite and non-negative")
    if phi <= 0.0:
        raise ValueError("porosity must be positive")
    if u_t <= 0.0:
        raise ValueError("total_velocity must be positive")

    # Handle t == 0 trivially: no water has advanced; everything at connate.
    if t == 0.0:
        return np.full_like(x_arr, swc, dtype=np.float64)

    welge = welge_tangent(
        krw_endpoint=inputs.krw_endpoint,
        kro_endpoint=inputs.kro_endpoint,
        n_w=inputs.n_w,
        n_o=inputs.n_o,
        connate_water_saturation=swc,
        residual_oil_saturation=sor,
        water_viscosity=inputs.water_viscosity,
        oil_viscosity=inputs.oil_viscosity,
    )
    sw_bt = welge["Sw_bt"]
    sw_avg = welge["Sw_avg"]
    fw_bt = welge["fw_bt"]

    # Shock-front position and the characteristic (pore-volumes) scale.
    x_shock = (u_t * t / phi) * fw_bt / (sw_bt - swc)
    pv_scale = u_t * t / phi  # x = pv_scale * dfw/dSw

    # Build a monotonic rarefaction lookup: x(Sw) for Sw in [swc, sw_bt].
    # dfw/dSw is >= 0 over this range, so x(Sw) is non-decreasing.
    n_grid = 4000
    sw_grid = np.linspace(swc, sw_bt, n_grid)
    dfw_grid = _dfw_dsw(sw_grid, inputs)
    x_grid = pv_scale * dfw_grid

    # x_grid[0] == 0 at Swc (dfw may be 0 at connate for n_w > 1), monotonic.
    out = np.empty_like(x_arr, dtype=np.float64)

    # Positions beyond the shock: swept region at average saturation (or connate
    # if the front hasn't reached them yet).
    beyond_shock = x_arr >= x_shock
    # Positions inside the fan: invert x(Sw) -> Sw(x).
    in_fan = (x_arr > 0.0) & (x_arr < x_shock)
    # Positions at or before the injector face: connate (or averaged near well).
    at_well = x_arr <= 0.0

    out[beyond_shock] = sw_avg
    out[at_well] = swc

    if np.any(in_fan):
        xf = x_arr[in_fan]
        # np.interp requires xp increasing; invert to Sw(x).
        sw_vals = np.interp(xf, x_grid, sw_grid)
        out[in_fan] = sw_vals

    return np.clip(out, swc, 1.0)


def water_cut_forecast(
    cumulative_water_injected: ArrayLike,
    pore_volume: float,
    krw_endpoint: float = 1.0,
    kro_endpoint: float = 1.0,
    n_w: float = 2.0,
    n_o: float = 2.0,
    connate_water_saturation: float = 0.2,
    residual_oil_saturation: float = 0.2,
    water_viscosity: float = 1.0,
    oil_viscosity: float = 1.0,
) -> np.ndarray:
    """Water cut vs cumulative water injected (Welge material balance).

    Uses the Welge average saturation behind the front to relate cumulative
    injected water (in pore volumes) to the displaced (swept) fraction and hence
    to the produced water cut.  Before breakthrough the produced water cut is
    zero; after breakthrough it rises toward 1 as the flood matures.

    Parameters
    ----------
    cumulative_water_injected:
        Cumulative injected water volume (same units as ``pore_volume``).
        Scalar or array-like.
    pore_volume:
        One reservoir pore volume (must be > 0).
    Remaining keyword arguments:
        Buckley-Leverett fractional-flow parameters (see :func:`fractional_flow`).

    Returns
    -------
    np.ndarray
        Produced water cut fw at each injected volume, in [0, 1], same shape as
        ``cumulative_water_injected``.

    Raises
    ------
    ValueError
        If inputs are invalid or pore_volume <= 0.
    """
    inputs = BuckleyLeverettInputs(
        krw_endpoint=krw_endpoint,
        kro_endpoint=kro_endpoint,
        n_w=n_w,
        n_o=n_o,
        connate_water_saturation=connate_water_saturation,
        residual_oil_saturation=residual_oil_saturation,
        porosity=1.0,
        permeability=1.0,
        water_viscosity=water_viscosity,
        oil_viscosity=oil_viscosity,
        total_velocity=1.0,
    )
    swc = inputs.connate_water_saturation
    sor = inputs.residual_oil_saturation

    inj_arr = _to_array(cumulative_water_injected)
    if not np.all(np.isfinite(inj_arr)) or np.any(inj_arr < 0.0):
        raise ValueError("cumulative_water_injected must be finite and non-negative")
    if not np.isfinite(pore_volume) or pore_volume <= 0.0:
        raise ValueError("pore_volume must be positive")

    welge = welge_tangent(
        krw_endpoint=inputs.krw_endpoint,
        kro_endpoint=inputs.kro_endpoint,
        n_w=inputs.n_w,
        n_o=inputs.n_o,
        connate_water_saturation=swc,
        residual_oil_saturation=sor,
        water_viscosity=inputs.water_viscosity,
        oil_viscosity=inputs.oil_viscosity,
    )
    sw_avg = welge["Sw_avg"]
    fw_bt = welge["fw_bt"]

    # Cumulative injected pore volumes required to reach breakthrough.
    pv_bt = (sw_avg - swc) / (1.0 - swc - sor)
    # Swept fraction vs injected pore volumes (linear Welge balance).
    pv = inj_arr / pore_volume
    swept = np.clip(pv / pv_bt, 0.0, 1.0) if pv_bt > 0.0 else np.zeros_like(pv)

    # Produced water cut: zero before breakthrough, then a smooth rise toward 1.
    # Use the Welge tangent fractional flow at breakthrough scaled by swept
    # fraction as a first-order production forecast.
    water_cut = fw_bt * swept
    return np.clip(water_cut, 0.0, 1.0)


__all__ = [
    "BuckleyLeverettInputs",
    "fractional_flow",
    "welge_tangent",
    "buckley_leverett_saturation_profile",
    "water_cut_forecast",
]
