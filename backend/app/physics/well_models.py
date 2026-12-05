"""Well inflow/outflow models: Peaceman well index and Vogel IPR.

Pure NumPy/SciPy deterministic petrophysics. No LLM calls.

Equations
---------
Peaceman well index (oilfield units) [1]:

    WI = kh / (141.2 * mu * Bo * (ln(re/rw) - 0.75 + s))

Vogel inflow performance relationship [2]:

    q / qmax = 1 - 0.2 * (pwf / pr) - 0.8 * (pwf / pr) ** 2

The maximum open-flow rate occurs at pwf = 0, so ``qmax = PI * pr`` with
``PI = WI`` under Peaceman steady-state inflow.

Productivity index:

    PI = q / (pr - pwf)

Stabilized flowing BHP for a target rate is obtained by inverting Vogel's
equation, which is quadratic in ``x = pwf / pr``:

    0.8 * x**2 + 0.2 * x + (q / qmax - 1) = 0

References
----------
[1] Peaceman, D. W. (1983), "Interpretation of well-block pressures in
    numerical reservoir modeling of nonuniform grids", SPE 10578.
[2] Vogel, M. V. (1968), "Inflow performance relationships for use in
    reservoir performance forecasting", SPE 2042.
"""

from __future__ import annotations

import math
from typing import Self

from pydantic import BaseModel, ConfigDict, Field, model_validator


class WellModelInputs(BaseModel):
    """Reservoir, fluid, and well geometry inputs for well-model calculations.

    All pressures in psia, rates derived in stb/d, radii in ft, permeability
    in md, thickness in ft, viscosity in cp, formation volume factor in
    rb/stb, drainage area in acres.
    """

    model_config = ConfigDict(frozen=True)

    permeability: float = Field(..., gt=0, description="Permeability (md), must be positive.")
    thickness: float = Field(..., gt=0, description="Net pay thickness (ft), must be positive.")
    wellbore_radius: float = Field(..., gt=0, description="Wellbore radius rw (ft), must be positive.")
    drainage_radius: float = Field(..., gt=0, description="Drainage radius re (ft), must be positive.")
    skin_factor: float = Field(0.0, description="Skin factor s (may be negative or positive).")
    viscosity: float = Field(..., gt=0, description="Viscosity mu (cp), must be positive.")
    formation_volume_factor: float = Field(
        ..., gt=0, description="Formation volume factor Bo (rb/stb), must be positive."
    )
    drainage_area: float = Field(..., gt=0, description="Drainage area (acres), must be positive.")
    reservoir_pressure: float = Field(..., gt=0, description="Reservoir pressure pr (psia), must be positive.")
    flowing_bhp: float = Field(..., ge=0, description="Flowing bottom-hole pressure pwf (psia), 0 <= pwf <= pr.")

    @model_validator(mode="after")
    def _check_bhp_below_reservoir_pressure(self) -> Self:
        if self.flowing_bhp > self.reservoir_pressure:
            raise ValueError(
                "flowing_bhp must be <= reservoir_pressure "
                f"(got pwf={self.flowing_bhp}, pr={self.reservoir_pressure})."
            )
        return self


class WellModelResult(BaseModel):
    """Structured result of a well-model evaluation.

    Attributes:
        wi: Peaceman well index (oilfield units, stb/d/psia).
        pi: Productivity index q / (pr - pwf) (stb/d/psia).
        qmax: Maximum open-flow rate at pwf = 0 (stb/d).
        rate_at_pwf: Rate at the flowing bottom-hole pressure (stb/d).
        flowing_bhp: Flowing bottom-hole pressure used (psia).
        reservoir_pressure: Reservoir pressure pr (psia).
    """

    model_config = ConfigDict(frozen=True)

    wi: float = Field(description="Peaceman well index.")
    pi: float = Field(description="Productivity index q / (pr - pwf).")
    qmax: float = Field(description="Maximum open-flow rate at pwf = 0 (stb/d).")
    rate_at_pwf: float = Field(description="Rate at the flowing bottom-hole pressure (stb/d).")
    flowing_bhp: float = Field(description="Flowing bottom-hole pressure pwf (psia).")
    reservoir_pressure: float = Field(description="Reservoir pressure pr (psia).")


# ---------------------------------------------------------------------------
# Peaceman well index
# ---------------------------------------------------------------------------


def peaceman_well_index(inputs: WellModelInputs) -> float:
    """Peaceman well index in oilfield units.

    WI = kh / (141.2 * mu * Bo * (ln(re/rw) - 0.75 + s))

    Args:
        inputs: Validated well model inputs.

    Returns:
        Well index WI (stb/d/psia).

    Raises:
        ValueError: If the skin-corrected logarithmic term is non-positive
            (singular well index).
    """
    k = inputs.permeability
    h = inputs.thickness
    re_ = inputs.drainage_radius
    rw = inputs.wellbore_radius
    mu = inputs.viscosity
    bo = inputs.formation_volume_factor
    s = inputs.skin_factor

    log_term = math.log(re_ / rw) - 0.75 + s
    if log_term <= 0.0:
        raise ValueError(
            "Peaceman denominator (ln(re/rw) - 0.75 + s) must be positive; "
            f"got {log_term:.6f} (re={re_}, rw={rw}, s={s})."
        )

    return (k * h) / (141.2 * mu * bo * log_term)


# ---------------------------------------------------------------------------
# Vogel IPR
# ---------------------------------------------------------------------------


def vogel_max_rate(inputs: WellModelInputs) -> float:
    """Maximum open-flow rate (qmax) at pwf = 0.

    Under Peaceman steady-state inflow, PI = WI and qmax = PI * pr.

    Args:
        inputs: Validated well model inputs.

    Returns:
        Maximum open-flow rate qmax (stb/d).
    """
    return peaceman_well_index(inputs) * inputs.reservoir_pressure


def vogel_ipr(inputs: WellModelInputs, pwf: float | None = None) -> float:
    """Flowing rate at a given bottom-hole pressure using Vogel's equation.

    q / qmax = 1 - 0.2 * (pwf / pr) - 0.8 * (pwf / pr) ** 2

    Args:
        inputs: Validated well model inputs.
        pwf: Flowing bottom-hole pressure (psia). Defaults to
            ``inputs.flowing_bhp``. Must satisfy 0 <= pwf <= pr.

    Returns:
        Flowing rate q (stb/d).

    Raises:
        ValueError: If pwf is outside [0, pr].
    """
    pr = inputs.reservoir_pressure
    if pwf is None:
        pwf = inputs.flowing_bhp
    if pwf < 0.0 or pwf > pr:
        raise ValueError(
            f"pwf must satisfy 0 <= pwf <= pr (got pwf={pwf}, pr={pr})."
        )

    qmax = vogel_max_rate(inputs)
    x = pwf / pr
    return qmax * (1.0 - 0.2 * x - 0.8 * x * x)


def productivity_index(
    inputs: WellModelInputs,
    rate: float | None = None,
    pwf: float | None = None,
) -> float:
    """Productivity index PI = q / (pr - pwf).

    If ``rate`` is not supplied it is computed from Vogel's IPR at ``pwf``
    (defaulting to ``inputs.flowing_bhp``).

    Args:
        inputs: Validated well model inputs.
        rate: Flowing rate q (stb/d). If None, computed via Vogel.
        pwf: Flowing bottom-hole pressure (psia). Required when ``rate`` is
            not supplied; defaults to ``inputs.flowing_bhp``.

    Returns:
        Productivity index PI (stb/d/psia). Returns 0.0 when there is no
        drawdown (pwf >= pr).

    Raises:
        ValueError: If pwf is outside [0, pr].
    """
    pr = inputs.reservoir_pressure
    if pwf is None:
        pwf = inputs.flowing_bhp
    if pwf < 0.0 or pwf > pr:
        raise ValueError(
            f"pwf must satisfy 0 <= pwf <= pr (got pwf={pwf}, pr={pr})."
        )

    if pwf >= pr:
        return 0.0

    if rate is None:
        rate = vogel_ipr(inputs, pwf)

    drawdown = pr - pwf
    if drawdown <= 0.0:
        return 0.0
    return rate / drawdown


# ---------------------------------------------------------------------------
# Stabilized flowing BHP (Vogel inverse)
# ---------------------------------------------------------------------------


def stabilized_flowing_bhp(inputs: WellModelInputs, rate: float) -> float:
    """Solve for the stabilized flowing BHP pwf that produces a target rate.

    Inverts Vogel's equation (quadratic in x = pwf / pr):

        0.8 * x**2 + 0.2 * x + (q / qmax - 1) = 0

    The physical root is taken and pwf = x * pr is returned, clamped to [0, pr].

    Args:
        inputs: Validated well model inputs.
        rate: Target flowing rate q (stb/d). Must satisfy 0 <= rate <= qmax.

    Returns:
        Stabilized flowing bottom-hole pressure pwf (psia).

    Raises:
        ValueError: If rate is outside [0, qmax].
    """
    pr = inputs.reservoir_pressure
    qmax = vogel_max_rate(inputs)

    if rate < 0.0:
        raise ValueError(f"rate must be non-negative (got {rate}).")
    if rate > qmax:
        raise ValueError(
            f"rate {rate:.6f} exceeds maximum open-flow rate qmax={qmax:.6f} stb/d."
        )

    if rate == 0.0:
        return pr
    if rate >= qmax:
        return 0.0

    q_ratio = rate / qmax
    discriminant = 0.04 + 3.2 * (1.0 - q_ratio)  # b^2 - 4ac for 0.8x^2+0.2x+(q_ratio-1)
    x = (-0.2 + math.sqrt(discriminant)) / 1.6
    x = min(1.0, max(0.0, x))
    return x * pr


# ---------------------------------------------------------------------------
# Structured evaluation
# ---------------------------------------------------------------------------


def evaluate_well(
    inputs: WellModelInputs,
    pwf: float | None = None,
) -> WellModelResult:
    """Evaluate the full well model and return a structured result.

    Computes WI, qmax, the rate at the given pwf (default
    ``inputs.flowing_bhp``), and PI = q / (pr - pwf).

    Args:
        inputs: Validated well model inputs.
        pwf: Flowing bottom-hole pressure (psia). Defaults to
            ``inputs.flowing_bhp``. Must satisfy 0 <= pwf <= pr.

    Returns:
        WellModelResult with WI, PI, qmax, and rate at pwf.

    Raises:
        ValueError: If pwf is outside [0, pr].
    """
    pr = inputs.reservoir_pressure
    if pwf is None:
        pwf = inputs.flowing_bhp
    if pwf < 0.0 or pwf > pr:
        raise ValueError(
            f"pwf must satisfy 0 <= pwf <= pr (got pwf={pwf}, pr={pr})."
        )

    wi = peaceman_well_index(inputs)
    qmax = vogel_max_rate(inputs)
    rate_at_pwf = vogel_ipr(inputs, pwf)
    pi = productivity_index(inputs, rate=rate_at_pwf, pwf=pwf)

    return WellModelResult(
        wi=wi,
        pi=pi,
        qmax=qmax,
        rate_at_pwf=rate_at_pwf,
        flowing_bhp=pwf,
        reservoir_pressure=pr,
    )
