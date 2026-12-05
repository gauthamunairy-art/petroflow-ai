"""
Reservoir quality maps — permeability heterogeneity quantification.

This module computes two classic reservoir heterogeneity coefficients from a set
of permeability measurements:

* Dykstra-Parsons coefficient (VDP)
* Lorenz coefficient (Lc)

All computations are deterministic and use only NumPy.  The module is LLM-free:
no generative model is invoked anywhere.

Equation references
-------------------
Dykstra-Parsons coefficient [1]_:

    VDP = (k50 - k84.1) / k50

where ``k50`` is the median permeability and ``k84.1`` is the permeability at the
84.1 % cumulative fraction on a permeability distribution sorted in *descending*
order (equivalently the 15.9 % percentile in ascending order).  VDP is 0 for a
perfectly homogeneous reservoir and approaches 1 for highly heterogeneous rock.

Lorenz coefficient [2]_:

    Lc = A_between / A_ideal,   A_ideal = 0.5

where ``A_between`` is the area between the ideal Lorenz curve (the line of
perfect equality, ``y = x``) and the actual Lorenz curve of cumulative
permeability fraction versus cumulative layer fraction.  Normalising by the
ideal area keeps ``Lc`` in ``[0, 1]`` (0 = homogeneous, 1 = maximally
heterogeneous); this is the permeability analogue of the Gini coefficient.

.. [1] Dykstra, H. & Parsons, R. L. (1950). "The prediction of oil recovery by
       waterflooding." *Secondary Recovery of Oil*, API.
.. [2] Lorenz, O. (1905). Methods for quantifying inequality; applied here to
       permeability layering (the Lorenz plot).
"""

from __future__ import annotations

from typing import Sequence

import numpy as np
from pydantic import BaseModel, Field, field_validator


class QualityMapInputs(BaseModel):
    """Validated inputs for reservoir quality / heterogeneity analysis.

    Attributes:
        permeability_values: Permeability ``k`` in millidarcies (md).  Must be a
            non-empty array of strictly positive values.
        depths: Optional formation depths matching ``permeability_values``.
        porosity_values: Optional porosity values matching ``permeability_values``.
    """

    permeability_values: list[float] = Field(
        default_factory=list,
        description="Permeability values in millidarcies (md).",
    )
    depths: list[float] | None = Field(
        default=None, description="Optional formation depths (ft or m)."
    )
    porosity_values: list[float] | None = Field(
        default=None, description="Optional porosity values (fraction)."
    )

    @field_validator("permeability_values")
    @classmethod
    def _validate_permeability(cls, v: Sequence[float]) -> list[float]:
        _as_validated_k_array(v)  # raises ValueError on invalid input
        return list(v)


# Backwards-compatible alias for the previous model name.
ReservoirQualityInput = QualityMapInputs


def _as_validated_k_array(permeability_values: Sequence[float]) -> np.ndarray:
    """Coerce permeability values to a float array and validate them.

    Raises:
        ValueError: if the array is empty, contains non-finite values, or any
            value is not strictly positive.
    """
    k = np.asarray(permeability_values, dtype=float)
    if k.size == 0:
        raise ValueError("permeability_values must be a non-empty array.")
    if not np.all(np.isfinite(k)):
        raise ValueError("permeability_values must contain only finite values.")
    if np.any(k <= 0.0):
        raise ValueError("All permeability values must be positive (md).")
    return k


def permeability_sort(
    permeability_values: Sequence[float],
) -> tuple[np.ndarray, np.ndarray]:
    """Sort permeability in descending order with cumulative probability.

    Parameters
    ----------
    permeability_values:
        Permeability values in millidarcies (md).

    Returns
    -------
    sorted_permeability : np.ndarray
        Permeability sorted in descending order (md).
    cumulative_probability : np.ndarray
        Cumulative layer fraction for each sorted entry, i.e.
        ``cumulative_probability[i] = (i + 1) / n`` where ``n`` is the number
        of samples.  Values lie in ``(0, 1]``.

    Raises:
        ValueError: if the input is empty or contains non-positive values.
    """
    k = _as_validated_k_array(permeability_values)
    n = k.size
    sorted_permeability = np.sort(k)[::-1]
    cumulative_probability = np.arange(1, n + 1, dtype=float) / n
    return sorted_permeability, cumulative_probability


def dykstra_parons_vdp(permeability_values: Sequence[float]) -> float:
    """Dykstra-Parsons coefficient (VDP) of permeability heterogeneity.

    .. math::
        VDP = (k50 - k84.1) / k50

    where ``k50`` is the median permeability and ``k84.1`` is the permeability at
    the 84.1 % cumulative fraction on a descending permeability sort (the 15.9 %
    percentile in ascending order).

    Parameters
    ----------
    permeability_values:
        Permeability values in millidarcies (md).

    Returns
    -------
    float
        VDP coefficient.  ``0`` indicates a homogeneous reservoir; values closer
        to ``1`` indicate stronger heterogeneity.

    Raises:
        ValueError: if the input is empty or contains non-positive values.
    """
    k = _as_validated_k_array(permeability_values)
    k50 = float(np.percentile(k, 50.0))
    # 84.1 % cumulative fraction on a descending sort == 15.9 % percentile ascending.
    k84_1 = float(np.percentile(k, 100.0 - 84.1))
    if k50 == 0.0:
        # Guarded by the positivity check above; kept for numerical safety.
        return 0.0
    vdp = (k50 - k84_1) / k50
    return float(vdp)


def lorenz_coefficient(permeability_values: Sequence[float]) -> float:
    """Lorenz coefficient (Lc) from the Lorenz plot of permeability.

    The area between the ideal Lorenz curve (line of perfect equality,
    ``y = x``) and the actual Lorenz curve of cumulative permeability fraction
    versus cumulative layer fraction is normalised by the ideal area (0.5) so
    that ``Lc`` lies in ``[0, 1]``.

    .. math::
        Lc = A_{between} / A_{ideal},\\quad A_{ideal} = 0.5

    Parameters
    ----------
    permeability_values:
        Permeability values in millidarcies (md).

    Returns
    -------
    float
        Lorenz coefficient.  ``0`` = homogeneous, ``1`` = maximally
        heterogeneous.

    Raises:
        ValueError: if the input is empty or contains non-positive values.
    """
    k = _as_validated_k_array(permeability_values)
    # Lorenz curve orders layers by *increasing* permeability so the curve lies
    # below the line of perfect equality (standard inequality Lorenz plot).
    sorted_k = np.sort(k)
    total = float(sorted_k.sum())
    n = sorted_k.size

    # Cumulative layer fraction x and cumulative permeability fraction y.
    # Prepend (0, 0) so the curve starts at the origin.
    x = np.concatenate(([0.0], np.arange(1, n + 1, dtype=float) / n))
    y = np.concatenate(([0.0], np.cumsum(sorted_k) / total))

    # Area under the actual Lorenz curve via the trapezoidal rule.
    dx = np.diff(x)
    area_under = float(np.sum(dx * (y[:-1] + y[1:]) / 2.0))

    area_ideal = 0.5
    area_between = area_ideal - area_under
    # Guard against small negative values from floating-point round-off.
    area_between = max(area_between, 0.0)
    lc = area_between / area_ideal
    return float(lc)


def quality_classification(vdp: float) -> str:
    """Classify reservoir quality from the Dykstra-Parsons coefficient.

    Thresholds:
        * ``vdp < 0.5``      -> ``"homogeneous"``
        * ``0.5 <= vdp <= 0.7``  -> ``"heterogeneous"``
        * ``vdp > 0.7``      -> ``"very heterogeneous"``

    Parameters
    ----------
    vdp:
        Dykstra-Parsons coefficient.

    Returns
    -------
    str
        One of ``"homogeneous"``, ``"heterogeneous"``,
        ``"very heterogeneous"``.

    Raises:
        ValueError: if ``vdp`` is not finite or is negative.
    """
    vdp = float(vdp)
    if not np.isfinite(vdp) or vdp < 0.0:
        raise ValueError("vdp must be a finite, non-negative number.")
    if vdp < 0.5:
        return "homogeneous"
    if vdp <= 0.7:
        return "heterogeneous"
    return "very heterogeneous"


def heterogeneity_index(permeability_values: Sequence[float]) -> float:
    """Combined heterogeneity score from VDP and the Lorenz coefficient.

    .. math::
        H = VDP + Lc

    Parameters
    ----------
    permeability_values:
        Permeability values in millidarcies (md).

    Returns
    -------
    float
        Combined score (range ``[0, 2]``; higher = more heterogeneous).

    Raises:
        ValueError: if the input is empty or contains non-positive values.
    """
    k = _as_validated_k_array(permeability_values)
    vdp = dykstra_parons_vdp(k)
    lc = lorenz_coefficient(k)
    return float(vdp + lc)


__all__ = [
    "QualityMapInputs",
    "ReservoirQualityInput",
    "dykstra_parons_vdp",
    "lorenz_coefficient",
    "permeability_sort",
    "quality_classification",
    "heterogeneity_index",
]
