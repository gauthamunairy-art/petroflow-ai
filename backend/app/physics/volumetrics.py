"""Deterministic reservoir volumetric calculations (OOIP / OGIP).

This module implements stock-tank oil originally in place (OOIP) and gas
originally in place (OGIP) calculations using the standard published
volumetric petroleum-engineering equations (e.g. Craft & Hawkins, *Petroleum
Reservoir Engineering*; Tarek, *The Reservoir Engineering Aspects of ...*).

Equations
---------
Field units (barrels, acre-ft, standard cubic feet):

    OOIP [STB] = 7758 * BulkVolume[ac-ft] * NTG * phi * (1 - Sw) / Bo

    OGIP [scf] = 43560 * BulkVolume[ac-ft] * NTG * phi * (1 - Sw) / Bg

Metric units (cubic metres, standard cubic metres):

    OOIP [sm3] = BulkVolume[m3] * NTG * phi * (1 - Sw) / Bo

    OGIP [sm3] = BulkVolume[m3] * NTG * phi * (1 - Sw) / Bg

where:

* ``BulkVolume``  - gross bulk reservoir volume
* ``NTG``         - net-to-gross ratio (fraction of gross that is pay)
* ``phi``         - porosity (fraction)
* ``Sw``          - water saturation (fraction of pore space occupied by water)
* ``Bo``          - oil formation volume factor (rb/stb or m3/sm3)
* ``Bg``          - gas formation volume factor (rb/scf or m3/sm3)

The constants 7758 (bbl/ac-ft) and 43560 (scf/ac-ft) arise from unit
conversions between acre-feet, barrels and standard cubic feet.

Conversion factors used between unit systems:

* 1 acre-ft = 1233.48 m3
* 1 bbl     = 0.158987294928 m3
* 1 scf     = 0.028316846592 m3

Gas-cap oil
-----------
``calculate_gas_cap_ooip`` applies the same volumetric OOIP equation to the
gas-cap bulk volume (the oil column associated with / underlying a gas cap),
returning stock-tank oil originally in place for that zone.

All functions are deterministic: no randomness, no network, no LLM calls — pure
NumPy/SciPy-free NumPy arithmetic over scalar or array inputs.
"""

from __future__ import annotations

import math
from enum import Enum
from typing import Union

import numpy as np
from pydantic import BaseModel, ConfigDict, field_validator, model_validator

# ---------------------------------------------------------------------------
# Unit conversion constants
# ---------------------------------------------------------------------------

# Field -> metric volume conversions
ACRE_FOOT_TO_M3: float = 1233.48  # m3 per acre-foot
BBL_TO_M3: float = 0.158987294928  # m3 per barrel (US oil barrel)
SCF_TO_M3: float = 0.028316846592  # m3 per standard cubic foot

# Volumetric constants (field units)
BBL_PER_ACRE_FOOT: float = 7758.0  # barrels per acre-foot
SCF_PER_ACRE_FOOT: float = 43560.0  # standard cubic feet per acre-foot

# Numeric type accepted by the public API.
Scalar = Union[float, int, np.floating, np.integer]
ArrayLike = Union[Scalar, np.ndarray]


class UnitSystem(str, Enum):
    """Reservoir engineering unit system."""

    METRIC = "metric"
    FIELD = "field"


class VolumetricInputs(BaseModel):
    """Validated inputs for reservoir volumetric calculations.

    Attributes:
        bulk_volume: Gross bulk reservoir volume (acre-ft in FIELD, m3 in METRIC).
        net_to_gross: Net-to-gross ratio, fraction in [0, 1].
        porosity: Porosity, fraction in [0, 1].
        formation_volume_factor: Formation volume factor (rb/stb FIELD or m3/sm3 METRIC).
        water_saturation: Water saturation, fraction in [0, 1].
        unit_system: Unit system for the inputs/outputs.
    """

    model_config = ConfigDict(
        frozen=True,
        extra="forbid",
        validate_assignment=False,
        strict=False,
    )

    bulk_volume: float
    net_to_gross: float
    porosity: float
    formation_volume_factor: float
    water_saturation: float
    unit_system: UnitSystem

    @field_validator("bulk_volume")
    @classmethod
    def _validate_bulk_volume(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("bulk_volume must be finite")
        if value <= 0.0:
            raise ValueError("bulk_volume must be positive")
        return float(value)

    @field_validator("formation_volume_factor")
    @classmethod
    def _validate_fvf(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("formation_volume_factor must be finite")
        if value <= 0.0:
            raise ValueError("formation_volume_factor must be positive")
        return float(value)

    @field_validator("net_to_gross", "porosity", "water_saturation")
    @classmethod
    def _validate_fraction(cls, value: float, field) -> float:  # type: ignore[validators]
        field_name = field.field_name
        if not math.isfinite(value):
            raise ValueError(f"{field_name} must be finite")
        if value < 0.0 or value > 1.0:
            raise ValueError(f"{field_name} must be between 0 and 1 (inclusive)")
        return float(value)

    @model_validator(mode="after")
    def _validate_unit_consistency(self) -> "VolumetricInputs":
        # Cross-field validation can live here if unit-specific ranges are needed.
        return self


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------


def _to_array(value: ArrayLike) -> np.ndarray:
    """Coerce a scalar or array-like to a float64 NumPy array."""
    return np.asarray(value, dtype=np.float64)


def _volumetric_term(
    bulk_volume: ArrayLike,
    net_to_gross: ArrayLike,
    porosity: ArrayLike,
    water_saturation: ArrayLike,
) -> np.ndarray:
    """Compute NTG * phi * (1 - Sw) * bulk volume (the hydrocarbon pore volume)."""
    return (
        _to_array(bulk_volume)
        * _to_array(net_to_gross)
        * _to_array(porosity)
        * (1.0 - _to_array(water_saturation))
    )


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------


def calculate_ooiip(
    bulk_volume: ArrayLike,
    net_to_gross: ArrayLike,
    porosity: ArrayLike,
    formation_volume_factor: ArrayLike,
    water_saturation: ArrayLike,
    unit_system: UnitSystem = UnitSystem.FIELD,
) -> np.ndarray:
    """Stock-tank oil originally in place (OOIP).

    Parameters
    ----------
    bulk_volume:
        Gross bulk reservoir volume (acre-ft if FIELD, m3 if METRIC).
    net_to_gross:
        Net-to-gross ratio, fraction in [0, 1].
    porosity:
        Porosity, fraction in [0, 1].
    formation_volume_factor:
        Oil FVF (rb/stb if FIELD, m3/sm3 if METRIC). Must be positive.
    water_saturation:
        Water saturation, fraction in [0, 1].
    unit_system:
        Unit system of the inputs and of the returned value.

    Returns
    -------
    np.ndarray
        OOIP in STB (FIELD) or sm3 (METRIC), same shape as the broadcast inputs.

    Raises
    ------
    ValueError
        If any fraction is outside [0, 1], or any volume/FVF is not positive
        (or non-finite).
    """
    bv = _to_array(bulk_volume)
    ntg = _to_array(net_to_gross)
    phi = _to_array(porosity)
    bo = _to_array(formation_volume_factor)
    sw = _to_array(water_saturation)

    # Validate scalar inputs element-wise (mirrors VolumetricInputs rules).
    if not np.all(np.isfinite(bv)) or np.any(bv <= 0.0):
        raise ValueError("bulk_volume must be positive and finite")
    if not np.all(np.isfinite(bo)) or np.any(bo <= 0.0):
        raise ValueError("formation_volume_factor must be positive and finite")
    for name, arr in (("net_to_gross", ntg), ("porosity", phi), ("water_saturation", sw)):
        if not np.all(np.isfinite(arr)) or np.any(arr < 0.0) or np.any(arr > 1.0):
            raise ValueError(f"{name} must be between 0 and 1 (inclusive)")

    hcpv = _volumetric_term(bv, ntg, phi, sw)

    if unit_system == UnitSystem.METRIC:
        # Metric: OOIP [sm3] = HCPV[m3] / Bo[m3/sm3]
        return np.asanyarray(hcpv / bo)

    # FIELD: OOIP [STB] = 7758 * HCPV[ac-ft] / Bo[rb/stb]
    # bv is already in acre-ft for FIELD inputs.
    return np.asanyarray(BBL_PER_ACRE_FOOT * hcpv / bo)


def calculate_ogip(
    bulk_volume: ArrayLike,
    net_to_gross: ArrayLike,
    porosity: ArrayLike,
    formation_volume_factor: ArrayLike,
    water_saturation: ArrayLike,
    unit_system: UnitSystem = UnitSystem.FIELD,
) -> np.ndarray:
    """Gas originally in place (OGIP).

    Parameters
    ----------
    bulk_volume:
        Gross bulk reservoir volume (acre-ft if FIELD, m3 if METRIC).
    net_to_gross:
        Net-to-gross ratio, fraction in [0, 1].
    porosity:
        Porosity, fraction in [0, 1].
    formation_volume_factor:
        Gas FVF (rb/scf if FIELD, m3/sm3 if METRIC). Must be positive.
    water_saturation:
        Water saturation, fraction in [0, 1].
    unit_system:
        Unit system of the inputs and of the returned value.

    Returns
    -------
    np.ndarray
        OGIP in scf (FIELD) or sm3 (METRIC), same shape as the broadcast inputs.

    Raises
    ------
    ValueError
        If any fraction is outside [0, 1], or any volume/FVF is not positive
        (or non-finite).
    """
    bv = _to_array(bulk_volume)
    ntg = _to_array(net_to_gross)
    phi = _to_array(porosity)
    bg = _to_array(formation_volume_factor)
    sw = _to_array(water_saturation)

    if not np.all(np.isfinite(bv)) or np.any(bv <= 0.0):
        raise ValueError("bulk_volume must be positive and finite")
    if not np.all(np.isfinite(bg)) or np.any(bg <= 0.0):
        raise ValueError("formation_volume_factor must be positive and finite")
    for name, arr in (("net_to_gross", ntg), ("porosity", phi), ("water_saturation", sw)):
        if not np.all(np.isfinite(arr)) or np.any(arr < 0.0) or np.any(arr > 1.0):
            raise ValueError(f"{name} must be between 0 and 1 (inclusive)")

    hcpv = _volumetric_term(bv, ntg, phi, sw)

    if unit_system == UnitSystem.METRIC:
        # Metric: OGIP [sm3] = HCPV[m3] / Bg[m3/sm3]
        return np.asanyarray(hcpv / bg)

    # FIELD: OGIP [scf] = 43560 * HCPV[ac-ft] / Bg[rb/scf]
    # bv is already in acre-ft for FIELD inputs.
    return np.asanyarray(SCF_PER_ACRE_FOOT * hcpv / bg)


def calculate_gas_cap_ooip(
    gas_cap_bulk_volume: ArrayLike,
    net_to_gross: ArrayLike,
    porosity: ArrayLike,
    formation_volume_factor: ArrayLike,
    water_saturation: ArrayLike,
    unit_system: UnitSystem = UnitSystem.FIELD,
) -> np.ndarray:
    """Stock-tank oil originally in place associated with a gas cap.

    Applies the same volumetric OOIP equation to the gas-cap bulk volume (the
    oil column in communication with / underlying a gas cap). This is the
    standard first-order estimate of gas-cap oil originally in place.

    Parameters
    ----------
    gas_cap_bulk_volume:
        Gross bulk volume of the gas-cap zone (acre-ft if FIELD, m3 if METRIC).
    net_to_gross:
        Net-to-gross ratio, fraction in [0, 1].
    porosity:
        Porosity, fraction in [0, 1].
    formation_volume_factor:
        Oil FVF (rb/stb if FIELD, m3/sm3 if METRIC). Must be positive.
    water_saturation:
        Water saturation, fraction in [0, 1].
    unit_system:
        Unit system of the inputs and of the returned value.

    Returns
    -------
    np.ndarray
        Gas-cap OOIP in STB (FIELD) or sm3 (METRIC), same shape as the
        broadcast inputs.

    Raises
    ------
    ValueError
        If any fraction is outside [0, 1], or any volume/FVF is not positive
        (or non-finite).
    """
    return calculate_ooiip(
        bulk_volume=gas_cap_bulk_volume,
        net_to_gross=net_to_gross,
        porosity=porosity,
        formation_volume_factor=formation_volume_factor,
        water_saturation=water_saturation,
        unit_system=unit_system,
    )


# Convenience alias: OOIP is the commonly used abbreviation for
# "original oil in place" / "stock tank oil originally in place".
calculate_stock_tank_oil_originally_in_place = calculate_ooiip
calculate_gas_originally_in_place = calculate_ogip

__all__ = [
    "UnitSystem",
    "VolumetricInputs",
    "calculate_ooiip",
    "calculate_ogip",
    "calculate_gas_cap_ooip",
    "calculate_stock_tank_oil_originally_in_place",
    "calculate_gas_originally_in_place",
    "ACRE_FOOT_TO_M3",
    "BBL_TO_M3",
    "SCF_TO_M3",
    "BBL_PER_ACRE_FOOT",
    "SCF_PER_ACRE_FOOT",
]
