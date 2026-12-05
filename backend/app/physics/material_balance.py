"""Havlena-Odeh Material Balance Equation (MBE) for reservoir characterization.

Pure NumPy/SciPy deterministic petrophysics.  No LLM calls.

Equation reference
------------------
Havlena, D. & Odeh, A. S. (1963), "The Material Balance as an Equation of a
Straight Line", SPE 724-PA.

The generalized Havlena-Odeh balance for an oil reservoir (with optional gas
cap) is::

    F + W_e = N * E_fvdw                                                (1)

where

* ``N``        = original oil in place, OOIP                            [STB]
* ``F``        = total withdrawal at reservoir conditions                [bbl]
* ``W_e``      = cumulative water influx (van Everdingen-Hurst, simplified)[bbl]
* ``E_fvdw``   = combined expansion (oil + gas cap + rock/fluid)        [bbl/STB]

Underground withdrawal (reservoir barrels)::

    F = Np * Bo + Np * (Rp - Rs + Rsv) * Bg + Wp * Bw                  (2)

    Rp = Gp / Np            (cumulative producing GOR; if Np = 0, Rp = Rs)

Expansion terms (per STB of OOIP)::

    E_o      = Bo - Boi                                                (3a)
    E_gcap   = m * Boi * (Bg / Bgi - 1)                                (3b)
    E_fw     = Boi * (1 + m) * (c_f + c_w * Swi) * (P_i - P)          (3c)
    E_fvdw   = E_o + E_gcap + E_fw                                     (3d)
    m        = G * Bgi / (N * Boi)                                     (3e)  gas-cap/oil ratio

A plot of ``F`` (y-axis) versus ``E_fvdw`` (x-axis) across several pressure
points is linear::

    F = slope * E_fvdw + intercept                                      (4)

with ``slope ~= N`` (OOIP) and ``intercept ~= 0`` when ``W_e = 0``.  The
least-squares slope is reported as the calculated OOIP.

Water influx
------------
``W_e`` is the cumulative water influx [bbl].  In this simplified
van Everdingen-Hurst treatment it is supplied by the caller (the integrated
influx from an aquifer model) and enters balance (1) additively.

Simplifications
---------------
* Constant rock/water compressibility over the pressure interval.
* Initial solution GOR ``R_si`` is not required; solution-gas evolution is
  captured through the ``(Rp - Rs + Rsv)`` free-gas term.
* Two-phase oil reservoir with optional gas cap only.
* Deterministic; no randomness, no LLM calls.

All inputs are validated; ``ValueError`` is raised on invalid input.
"""

from __future__ import annotations

from typing import Iterable

import numpy as np
from pydantic import BaseModel, ConfigDict, Field
from scipy import stats


class MBEInputs(BaseModel):
    """Validated inputs for a single Havlena-Odeh material-balance pressure point."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    # Original fluids in place
    N: float = Field(..., gt=0, description="Original oil in place, OOIP [STB].")
    G: float = Field(default=0.0, ge=0, description="Original gas in place / gas cap, OGIP [SCF].")

    # Formation volume factors
    Boi: float = Field(..., gt=0, description="Initial oil FVF [bbl/STB].")
    Bgi: float = Field(..., gt=0, description="Initial gas FVF [bbl/SCF].")
    Bw: float = Field(..., gt=0, description="Water FVF [bbl/STB].")
    Bo: float = Field(..., gt=0, description="Oil FVF at current pressure [bbl/STB].")
    Bg: float = Field(..., gt=0, description="Gas FVF at current pressure [bbl/SCF].")

    # Solution / vaporized gas-oil ratios
    Rs: float = Field(default=0.0, ge=0, description="Solution GOR at current pressure [SCF/STB].")
    Rsv: float = Field(default=0.0, ge=0, description="Vaporized GOR at current pressure [SCF/STB].")

    # Pressures
    P: float = Field(..., gt=0, description="Current reservoir pressure [psia].")
    P_i: float = Field(..., gt=0, description="Initial (discovery) reservoir pressure [psia].")

    # Cumulative production
    Np: float = Field(default=0.0, ge=0, description="Cumulative oil production [STB].")
    Gp: float = Field(default=0.0, ge=0, description="Cumulative gas production [SCF].")
    Wp: float = Field(default=0.0, ge=0, description="Cumulative water production [STB].")

    # Water influx (cumulative, simplified van Everdingen-Hurst)
    W_e: float = Field(default=0.0, ge=0, description="Cumulative water influx [bbl].")

    # Rock / fluid compressibility and saturation
    c_f: float = Field(..., gt=0, description="Rock compressibility [1/psia].")
    c_w: float = Field(..., gt=0, description="Water compressibility [1/psia].")
    Swi: float = Field(..., ge=0, le=1, description="Connate water saturation [--].")


class MBEResult(BaseModel):
    """Structured result of a Havlena-Odeh material-balance evaluation."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    original_oil_in_place: float = Field(..., description="Reference OOIP from inputs [STB].")
    calculated_oil_in_place: float = Field(..., description="OOIP from least-squares slope [STB].")
    intercept: float = Field(..., description="Intercept of F vs E_fvdw fit [bbl].")
    r_squared: float = Field(..., description="Coefficient of determination of the fit.")
    f_coordinates: list[float] = Field(..., description="Withdrawal F values (plot y-axis) [bbl].")
    e_fvdw_coordinates: list[float] = Field(
        ..., description="Expansion E_fvdw values (plot x-axis) [bbl/STB]."
    )
    pressures: list[float] = Field(..., description="Pressure for each point [psia].")
    residual: float = Field(..., description="Latest-point MBE imbalance F + W_e - N*E_fvdw [bbl].")
    residuals_per_point: list[float] = Field(..., description="MBE imbalance at each point [bbl].")
    quality_indicator: str = Field(..., description="Qualitative fit quality indicator.")
    m: float = Field(..., description="Gas-cap / oil volume ratio [--].")
    n_points: int = Field(..., description="Number of pressure points used.")


def _energy_terms(inputs: MBEInputs) -> tuple[float, float, float]:
    """Return (F, E_fvdw, m) for a single pressure point.

    Implements equations (2) and (3a)-(3e) of the module docstring.
    """
    i = inputs
    m = i.G * i.Bgi / (i.N * i.Boi)
    Rp = (i.Gp / i.Np) if i.Np > 0 else i.Rs
    F = i.Np * i.Bo + i.Np * (Rp - i.Rs + i.Rsv) * i.Bg + i.Wp * i.Bw
    E_o = i.Bo - i.Boi
    E_gcap = m * i.Boi * (i.Bg / i.Bgi - 1.0)
    E_fw = i.Boi * (1.0 + m) * (i.c_f + i.c_w * i.Swi) * (i.P_i - i.P)
    E_fvdw = E_o + E_gcap + E_fw
    return F, E_fvdw, m


def havlena_odeh_mbe(inputs: MBEInputs | Iterable[MBEInputs]) -> MBEResult:
    """Evaluate the Havlena-Odeh material balance.

    Accepts a single pressure point or an iterable of points.  With two or more
    points, ``F`` is regressed against ``E_fvdw`` (equation 4) and the slope is
    reported as the calculated OOIP.  With a single point, a single-point
    estimate is used and the quality is reported as ``"insufficient_data"``.

    Args:
        inputs: One or more validated material-balance pressure points.

    Returns:
        MBEResult with F vs E_fvdw plot coordinates, calculated OOIP from the
        intercept/slope, residual, and quality indicator.

    Raises:
        ValueError: if no points are supplied.
    """
    if isinstance(inputs, MBEInputs):
        points = [inputs]
    else:
        points = list(inputs)
    if not points:
        raise ValueError("havlena_odeh_mbe requires at least one pressure point.")

    N = points[0].N
    f_vals: list[float] = []
    e_vals: list[float] = []
    p_vals: list[float] = []
    m_vals: list[float] = []
    for pt in points:
        F, E_fvdw, m = _energy_terms(pt)
        f_vals.append(F)
        e_vals.append(E_fvdw)
        p_vals.append(pt.P)
        m_vals.append(m)

    m = float(np.mean(m_vals))
    f_arr = np.asarray(f_vals, dtype=float)
    e_arr = np.asarray(e_vals, dtype=float)

    if len(points) >= 2 and float(np.std(e_arr)) > 0.0:
        fit = stats.linregress(e_arr, f_arr)
        slope = float(fit.slope)
        intercept = float(fit.intercept)
        r_squared = float(fit.rvalue ** 2)
        calculated_ooiip = slope
    else:
        # Single point (or degenerate x): single-point N estimate from balance.
        if abs(e_vals[-1]) > 1e-12:
            calculated_ooiip = (f_vals[-1] + points[-1].W_e) / e_vals[-1]
        else:
            calculated_ooiip = N
        intercept = 0.0
        r_squared = 0.0

    # Material-balance imbalance: F + W_e - N * E_fvdw (~0 when balanced).
    residuals = [
        f_vals[k] + points[k].W_e - N * e_vals[k] for k in range(len(points))
    ]
    residual = residuals[-1]

    if len(points) < 2:
        quality_indicator = "insufficient_data"
    elif r_squared >= 0.95:
        quality_indicator = "good"
    elif r_squared >= 0.80:
        quality_indicator = "fair"
    else:
        quality_indicator = "poor"

    return MBEResult(
        original_oil_in_place=float(N),
        calculated_oil_in_place=float(calculated_ooiip),
        intercept=float(intercept),
        r_squared=float(r_squared),
        f_coordinates=[float(v) for v in f_vals],
        e_fvdw_coordinates=[float(v) for v in e_vals],
        pressures=[float(v) for v in p_vals],
        residual=float(residual),
        residuals_per_point=[float(v) for v in residuals],
        quality_indicator=quality_indicator,
        m=float(m),
        n_points=len(points),
    )


def material_balance_residual(inputs: MBEInputs) -> float:
    """Material-balance residual for a single pressure point.

    Returns ``F + W_e - N * E_fvdw`` [bbl].  A value near zero indicates the
    production, water influx and expansion are in balance (equation 1).
    """
    F, E_fvdw, _ = _energy_terms(inputs)
    return F + inputs.W_e - inputs.N * E_fvdw


__all__ = [
    "MBEInputs",
    "MBEResult",
    "havlena_odeh_mbe",
    "material_balance_residual",
]
