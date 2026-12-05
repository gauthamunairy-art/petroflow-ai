"""Decline curve analysis (DCA) models.

Pure NumPy / SciPy implementation of production decline models.  Deterministic
only -- no LLM calls.

Equation references
-------------------
- Arps exponential decline:  q(t) = qi * exp(-Di * t)                                    [Arps, 1945]
- Arps harmonic decline:     q(t) = qi / (1 + Di * t)                                   [Arps, 1945]
- Arps hyperbolic decline:   q(t) = qi / (1 + b * Di * t) ** (1 / b)                    [Arps, 1945]
- Power Law Exponential (PLE): q(t) = qi * exp(-D_inf * t) / (1 + b * Di * t) ** (1 / b)
                                                                          [Ilk et al., 2008, SPE 115669]
- Duong two-segment decline: q(t) = qi / (1 + b * Di * t) ** (1 / b)      for t <= t_transition
                             q(t) = q(t_transition) * exp(-D_inf * (t - t_transition))
                                                                          for t > t_transition
                                                                          [Duong, 2011, SPE 144135]

Cumulative production Np is the time integral of q(t).
"""

from __future__ import annotations

from typing import Literal

import numpy as np
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from scipy.optimize import curve_fit

ModelType = Literal["exponential", "harmonic", "hyperbolic", "ple", "duong"]


class DCAInputs(BaseModel):
    """Validated inputs for a decline-curve analysis.

    Attributes:
        initial_rate: Initial rate qi in stb/d (must be positive).
        decline_rate: Nominal initial decline Di in 1/days (must be positive).
        b_exponent: Hyperbolic decline exponent b.  Required for the hyperbolic,
            PLE and Duong models and must lie in [0, 1].
        time_values: Time points in days (must be positive).
        rates: Observed rates in stb/d used for fitting.  Must be positive and
            match ``time_values`` in length.  Optional for pure forecasts.
    """

    model_config = ConfigDict(frozen=True, extra="forbid")

    initial_rate: float = Field(..., gt=0)
    decline_rate: float = Field(..., gt=0)
    b_exponent: float | None = Field(None, ge=0.0, le=1.0)
    time_values: list[float]
    rates: list[float] | None = None

    @field_validator("time_values")
    @classmethod
    def _validate_time_values(cls, v: list[float]) -> list[float]:
        if not v:
            raise ValueError("time_values must not be empty.")
        if any((not np.isfinite(t)) or t < 0.0 for t in v):
            raise ValueError("All time_values must be non-negative and finite.")
        return [float(t) for t in v]

    @field_validator("rates")
    @classmethod
    def _validate_rates(cls, v: list[float] | None) -> list[float] | None:
        if v is None:
            return None
        if not v:
            raise ValueError("rates must not be empty when provided.")
        if any((not np.isfinite(r)) or r <= 0.0 for r in v):
            raise ValueError("All rates must be positive and finite.")
        return [float(r) for r in v]

    @model_validator(mode="after")
    def _check_lengths_and_b(self) -> "DCAInputs":
        if self.rates is not None and len(self.rates) != len(self.time_values):
            raise ValueError("rates and time_values must have the same length.")
        if self.b_exponent is None:
            return self
        if not 0.0 <= self.b_exponent <= 1.0:
            raise ValueError("b_exponent must lie in [0, 1] for hyperbolic declines.")
        return self


class DCAResult(BaseModel):
    """Structured result of a decline-curve fit or forecast.

    Attributes:
        model_type: Decline model that was applied.
        parameters: Fitted / forecast model parameters.
        fitted_rates: Model rates evaluated at the requested times (stb/d).
        residuals: Observed minus fitted rates (stb/d); empty for forecasts.
        r_squared: Coefficient of determination of the fit; ``nan`` for forecasts.
        rmse: Root-mean-square error of the fit; ``nan`` for forecasts.
        cumulative_production: Cumulated production Np at the final time (stb).
    """

    model_config = ConfigDict(frozen=True)

    model_type: ModelType
    parameters: dict[str, float]
    fitted_rates: list[float]
    residuals: list[float]
    r_squared: float
    rmse: float
    cumulative_production: float


# --------------------------------------------------------------------------- #
# Core rate equations
# --------------------------------------------------------------------------- #


def _as_array(t: float | list[float] | np.ndarray) -> np.ndarray:
    arr = np.asarray(t, dtype=float)
    if not np.all(np.isfinite(arr)) or np.any(arr < 0.0):
        raise ValueError("All time values must be non-negative and finite.")
    return arr


def _require_positive(name: str, value: float) -> float:
    if not np.isfinite(value) or value <= 0.0:
        raise ValueError(f"{name} must be positive and finite, got {value!r}.")
    return float(value)


def _require_b(b: float | None) -> float:
    if b is None:
        raise ValueError("b_exponent is required for this decline model.")
    if not 0.0 <= b <= 1.0:
        raise ValueError(f"b_exponent must lie in [0, 1], got {b!r}.")
    return float(b)


def arps_exponential(
    initial_rate: float,
    decline_rate: float,
    time_values: float | list[float] | np.ndarray,
) -> np.ndarray:
    """Arps exponential decline:  q(t) = qi * exp(-Di * t).  [Arps, 1945]

    Args:
        initial_rate: Initial rate qi in stb/d.
        decline_rate: Nominal initial decline Di in 1/days.
        time_values: Time(s) in days.

    Returns:
        Rate(s) in stb/d.
    """
    qi = _require_positive("initial_rate", initial_rate)
    di = _require_positive("decline_rate", decline_rate)
    t = _as_array(time_values)
    return qi * np.exp(-di * t)


def arps_harmonic(
    initial_rate: float,
    decline_rate: float,
    time_values: float | list[float] | np.ndarray,
) -> np.ndarray:
    """Arps harmonic decline:  q(t) = qi / (1 + Di * t).  [Arps, 1945]

    Args:
        initial_rate: Initial rate qi in stb/d.
        decline_rate: Nominal initial decline Di in 1/days.
        time_values: Time(s) in days.

    Returns:
        Rate(s) in stb/d.
    """
    qi = _require_positive("initial_rate", initial_rate)
    di = _require_positive("decline_rate", decline_rate)
    t = _as_array(time_values)
    return qi / (1.0 + di * t)


def arps_hyperbolic(
    initial_rate: float,
    decline_rate: float,
    b_exponent: float,
    time_values: float | list[float] | np.ndarray,
) -> np.ndarray:
    """Arps hyperbolic decline:  q(t) = qi / (1 + b * Di * t) ** (1 / b).

    The limiting case b -> 0 reduces to exponential decline.  [Arps, 1945]

    Args:
        initial_rate: Initial rate qi in stb/d.
        decline_rate: Nominal initial decline Di in 1/days.
        b_exponent: Hyperbolic decline exponent b in [0, 1].
        time_values: Time(s) in days.

    Returns:
        Rate(s) in stb/d.
    """
    qi = _require_positive("initial_rate", initial_rate)
    di = _require_positive("decline_rate", decline_rate)
    b = _require_b(b_exponent)
    t = _as_array(time_values)
    if b == 0.0:
        return arps_exponential(qi, di, t)
    return qi / np.power(1.0 + b * di * t, 1.0 / b)


def ple_decline(
    initial_rate: float,
    decline_rate: float,
    b_exponent: float,
    decline_inf: float,
    time_values: float | list[float] | np.ndarray,
) -> np.ndarray:
    """Power Law Exponential (PLE) decline.

    q(t) = qi * exp(-D_inf * t) / (1 + b * Di * t) ** (1 / b)

    Early time follows hyperbolic decline, late time transitions to exponential
    decline with terminal decline D_inf.  [Ilk et al., 2008, SPE 115669]

    Args:
        initial_rate: Initial rate qi in stb/d.
        decline_rate: Nominal initial decline Di in 1/days.
        b_exponent: Hyperbolic decline exponent b in [0, 1].
        decline_inf: Terminal (late-time) decline D_inf in 1/days (>= 0).
        time_values: Time(s) in days.

    Returns:
        Rate(s) in stb/d.
    """
    qi = _require_positive("initial_rate", initial_rate)
    di = _require_positive("decline_rate", decline_rate)
    b = _require_b(b_exponent)
    if not np.isfinite(decline_inf) or decline_inf < 0.0:
        raise ValueError(f"decline_inf must be >= 0, got {decline_inf!r}.")
    t = _as_array(time_values)
    if b == 0.0:
        return qi * np.exp(-(di + decline_inf) * t)
    return qi * np.exp(-decline_inf * t) / np.power(1.0 + b * di * t, 1.0 / b)


def duong_decline(
    initial_rate: float,
    decline_rate: float,
    b_exponent: float,
    time_values: float | list[float] | np.ndarray,
    t_transition: float | None = None,
    decline_inf: float = 0.0,
) -> np.ndarray:
    """Duong two-segment decline.

    Segment 1 (t <= t_transition): hyperbolic decline
        q(t) = qi / (1 + b * Di * t) ** (1 / b)
    Segment 2 (t > t_transition): exponential decline matched at t_transition
        q(t) = q(t_transition) * exp(-D_inf * (t - t_transition))

    When ``t_transition`` is None or beyond the requested horizon the model is a
    single-segment hyperbolic decline.  [Duong, 2011, SPE 144135]

    Args:
        initial_rate: Initial rate qi in stb/d.
        decline_rate: Nominal initial decline Di in 1/days.
        b_exponent: Hyperbolic decline exponent b in [0, 1].
        time_values: Time(s) in days.
        t_transition: Time at which to switch from hyperbolic to exponential
            decline.  Must exceed 0 when given.
        decline_inf: Late-time exponential decline D_inf in 1/days (>= 0).

    Returns:
        Rate(s) in stb/d.
    """
    qi = _require_positive("initial_rate", initial_rate)
    di = _require_positive("decline_rate", decline_rate)
    b = _require_b(b_exponent)
    if not np.isfinite(decline_inf) or decline_inf < 0.0:
        raise ValueError(f"decline_inf must be >= 0, got {decline_inf!r}.")
    t = _as_array(time_values)
    q = arps_hyperbolic(qi, di, b, t)
    if t_transition is not None:
        tt = float(t_transition)
        if not np.isfinite(tt) or tt <= 0.0:
            raise ValueError(f"t_transition must be positive, got {tt!r}.")
        q_tt = float(arps_hyperbolic(qi, di, b, np.array([tt]))[0])
        mask = t > tt
        if np.any(mask):
            q = q.copy()
            q[mask] = q_tt * np.exp(-decline_inf * (t[mask] - tt))
    return q


# --------------------------------------------------------------------------- #
# Cumulative production
# --------------------------------------------------------------------------- #


def cumulative_production(
    initial_rate: float,
    decline_rate: float,
    model_type: ModelType,
    t_end: float,
    b_exponent: float | None = None,
    decline_inf: float = 0.0,
    t_transition: float | None = None,
) -> float:
    """Cumulative production Np at ``t_end`` for a decline model.

    Closed-form integrals are used for Arps models; PLE and Duong are
    integrated numerically with the trapezoidal rule.

    Args:
        initial_rate: Initial rate qi in stb/d.
        decline_rate: Nominal initial decline Di in 1/days.
        model_type: One of "exponential", "harmonic", "hyperbolic", "ple",
            "duong".
        t_end: End time in days (must be positive).
        b_exponent: Hyperbolic decline exponent b in [0, 1] (required for
            "hyperbolic", "ple", "duong").
        decline_inf: Terminal decline D_inf in 1/days for PLE / Duong.
        t_transition: Segment-switch time for Duong.

    Returns:
        Cumulative production in stb.
    """
    qi = _require_positive("initial_rate", initial_rate)
    di = _require_positive("decline_rate", decline_rate)
    tend = _require_positive("t_end", t_end)

    if model_type == "exponential":
        return qi / di * (1.0 - np.exp(-di * tend))
    if model_type == "harmonic":
        return qi / di * np.log(1.0 + di * tend)
    if model_type == "hyperbolic":
        b = _require_b(b_exponent)
        if b == 0.0:
            return qi / di * (1.0 - np.exp(-di * tend))
        if b == 1.0:
            return qi / di * np.log(1.0 + di * tend)
        return qi / (di * (1.0 - b)) * (1.0 - np.power(1.0 + b * di * tend, 1.0 - 1.0 / b))
    if model_type == "ple":
        b = _require_b(b_exponent)
        grid = np.linspace(0.0, tend, max(2, int(min(10000, max(100, tend)))) + 1)
        q = ple_decline(qi, di, b, decline_inf, grid)
        return float(np.trapezoid(q, grid))
    if model_type == "duong":
        b = _require_b(b_exponent)
        grid = np.linspace(0.0, tend, max(2, int(min(10000, max(100, tend)))) + 1)
        q = duong_decline(qi, di, b, grid, t_transition=t_transition, decline_inf=decline_inf)
        return float(np.trapezoid(q, grid))
    raise ValueError(f"Unknown model_type: {model_type!r}.")


# --------------------------------------------------------------------------- #
# Fitting
# --------------------------------------------------------------------------- #


def _model_callable(model_type: ModelType):
    if model_type == "exponential":
        return lambda t, qi, di: arps_exponential(qi, di, t)
    if model_type == "harmonic":
        return lambda t, qi, di: arps_harmonic(qi, di, t)
    if model_type == "hyperbolic":
        return lambda t, qi, di, b: arps_hyperbolic(qi, di, b, t)
    if model_type == "ple":
        return lambda t, qi, di, b, dinf: ple_decline(qi, di, b, dinf, t)
    if model_type == "duong":
        return lambda t, qi, di, b, dinf, tt: duong_decline(
            qi, di, b, t, t_transition=tt, decline_inf=dinf
        )
    raise ValueError(f"Unknown model_type: {model_type!r}.")


def _initial_guess_and_bounds(
    model_type: ModelType,
    t: np.ndarray,
    y: np.ndarray,
    b_exponent: float | None,
) -> tuple[list[float], tuple[list[float], list[float]]]:
    qi0 = float(y[0])
    di0 = 1.0 / max(float(t[-1] - t[0]), 1e-6)
    if model_type == "exponential":
        p0 = [qi0, di0]
        bounds = ([1e-9, 1e-12], [np.inf, np.inf])
    elif model_type == "harmonic":
        p0 = [qi0, di0]
        bounds = ([1e-9, 1e-12], [np.inf, np.inf])
    elif model_type == "hyperbolic":
        b0 = 0.5 if b_exponent is None else float(b_exponent)
        p0 = [qi0, di0, b0]
        bounds = ([1e-9, 1e-12, 0.0], [np.inf, np.inf, 1.0])
    elif model_type == "ple":
        b0 = 0.5 if b_exponent is None else float(b_exponent)
        p0 = [qi0, di0, b0, di0 * 0.1]
        bounds = ([1e-9, 1e-12, 0.0, 0.0], [np.inf, np.inf, 1.0, np.inf])
    elif model_type == "duong":
        b0 = 0.5 if b_exponent is None else float(b_exponent)
        tt0 = 0.5 * float(t[-1])
        p0 = [qi0, di0, b0, di0 * 0.1, tt0]
        bounds = ([1e-9, 1e-12, 0.0, 0.0, t[0]], [np.inf, np.inf, 1.0, np.inf, t[-1]])
    else:
        raise ValueError(f"Unknown model_type: {model_type!r}.")
    return p0, bounds


def fit_dca(
    time_values: float | list[float] | np.ndarray,
    rates: float | list[float] | np.ndarray,
    model_type: ModelType = "hyperbolic",
    b_exponent: float | None = None,
) -> DCAResult:
    """Fit decline parameters to rate-time data using scipy.optimize.curve_fit.

    Args:
        time_values: Time points in days (positive).
        rates: Observed rates in stb/d (positive).
        model_type: Decline model to fit.
        b_exponent: Fixed b in [0, 1] for hyperbolic-family models.  When None,
            b is fitted freely within [0, 1].

    Returns:
        DCAResult with parameters, fitted rates, residuals, R², RMSE and
        cumulative production at the final time.
    """
    t = _as_array(time_values)
    y = np.asarray(rates, dtype=float)
    if y.shape != t.shape:
        y = y.reshape(-1)
    if y.shape != t.shape:
        raise ValueError("rates and time_values must have the same length.")
    if y.size < 2:
        raise ValueError("At least two observations are required to fit a DCA model.")
    if not np.all(np.isfinite(y)) or np.any(y <= 0.0):
        raise ValueError("All rates must be positive and finite.")

    func = _model_callable(model_type)
    p0, bounds = _initial_guess_and_bounds(model_type, t, y, b_exponent)

    try:
        popt, _pcov = curve_fit(func, t, y, p0=p0, bounds=bounds, maxfev=100000)
    except (RuntimeError, ValueError) as exc:
        raise ValueError(f"DCA curve_fit failed for {model_type}: {exc}") from exc

    fitted = np.asarray(func(t, *popt), dtype=float)
    residuals = y - fitted
    ss_res = float(np.sum(residuals**2))
    ss_tot = float(np.sum((y - np.mean(y)) ** 2))
    r_squared = 1.0 - ss_res / ss_tot if ss_tot > 0.0 else float("nan")
    rmse = float(np.sqrt(np.mean(residuals**2)))

    param_names: list[str]
    if model_type == "exponential":
        param_names = ["initial_rate", "decline_rate"]
    elif model_type == "harmonic":
        param_names = ["initial_rate", "decline_rate"]
    elif model_type == "hyperbolic":
        param_names = ["initial_rate", "decline_rate", "b_exponent"]
    elif model_type == "ple":
        param_names = ["initial_rate", "decline_rate", "b_exponent", "decline_inf"]
    else:  # duong
        param_names = [
            "initial_rate",
            "decline_rate",
            "b_exponent",
            "decline_inf",
            "t_transition",
        ]
    parameters = {name: float(val) for name, val in zip(param_names, popt, strict=True)}

    np_end = cumulative_production(
        parameters["initial_rate"],
        parameters["decline_rate"],
        model_type,
        float(t[-1]),
        b_exponent=parameters.get("b_exponent"),
        decline_inf=parameters.get("decline_inf", 0.0),
        t_transition=parameters.get("t_transition"),
    )

    return DCAResult(
        model_type=model_type,
        parameters=parameters,
        fitted_rates=[float(v) for v in fitted],
        residuals=[float(v) for v in residuals],
        r_squared=float(r_squared),
        rmse=rmse,
        cumulative_production=float(np_end),
    )


# Resolve forward references (ModelType alias) for the pydantic models.
DCAResult.model_rebuild()
