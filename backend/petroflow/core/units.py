"""Unit conversions. The only place in the code base where conversion factors live.

Internal canonical system for engines: SI (Pa, m, m3, s, Pa.s, m2) inside the simulator;
API results use "metric oilfield" units (sm3/d, bar, m, mD, cP) and declare the unit
string explicitly so the UI can convert for display (FIELD toggle).
"""

from __future__ import annotations

BBL_M3 = 0.158987294928
PSI_PA = 6894.757293168
BAR_PA = 1.0e5
FT_M = 0.3048
MD_M2 = 9.869233e-16
CP_PAS = 1.0e-3
DAY_S = 86400.0
SCF_M3 = 0.028316846592
MSCF_M3 = 28.316846592
ACRE_M2 = 4046.8564224
G = 9.80665
YEAR_DAYS = 365.25

# Gas-oil ratio: 1 Mscf/stb = 28.316846592/0.158987294928 sm3/sm3
MSCF_PER_STB_TO_SM3_PER_SM3 = MSCF_M3 / BBL_M3
SCF_PER_STB_TO_SM3_PER_SM3 = SCF_M3 / BBL_M3


def psi_to_bar(p: float) -> float:
    return p * PSI_PA / BAR_PA


def bar_to_psi(p: float) -> float:
    return p * BAR_PA / PSI_PA


def f_to_c(t: float) -> float:
    return (t - 32.0) / 1.8


def c_to_f(t: float) -> float:
    return t * 1.8 + 32.0


def f_to_rankine(t: float) -> float:
    return t + 459.67


# ---------------------------------------------------------------------------
# Deck unit systems -> SI factors (multiply deck value to get SI)
# ---------------------------------------------------------------------------
DECK_UNITS: dict[str, dict[str, float]] = {
    "FIELD": {
        "length": FT_M,
        "pressure": PSI_PA,
        "perm": MD_M2,
        "visc": CP_PAS,
        "liquid_surface_rate": BBL_M3 / DAY_S,  # stb/d -> m3/s
        "gas_surface_rate": MSCF_M3 / DAY_S,  # Mscf/d -> m3/s
        "reservoir_rate": BBL_M3 / DAY_S,  # rb/d -> m3/s
        "gor": MSCF_PER_STB_TO_SM3_PER_SM3,  # Mscf/stb -> sm3/sm3
        "density": 16.01846337,  # lb/ft3 -> kg/m3
        "compressibility": 1.0 / PSI_PA,  # 1/psi -> 1/Pa
        "time": DAY_S,
        "gas_fvf": BBL_M3 / MSCF_M3,  # rb/Mscf -> rm3/sm3
    },
    "METRIC": {
        "length": 1.0,
        "pressure": BAR_PA,
        "perm": MD_M2,
        "visc": CP_PAS,
        "liquid_surface_rate": 1.0 / DAY_S,
        "gas_surface_rate": 1.0 / DAY_S,
        "reservoir_rate": 1.0 / DAY_S,
        "gor": 1.0,
        "density": 1.0,
        "compressibility": 1.0 / BAR_PA,
        "time": DAY_S,
        "gas_fvf": 1.0,
    },
    "LAB": {
        "length": 0.01,
        "pressure": 101325.0,
        "perm": MD_M2,
        "visc": CP_PAS,
        "liquid_surface_rate": 1e-6 / 3600.0,
        "gas_surface_rate": 1e-6 / 3600.0,
        "reservoir_rate": 1e-6 / 3600.0,
        "gor": 1.0,
        "density": 1000.0,
        "compressibility": 1.0 / 101325.0,
        "time": 3600.0,
        "gas_fvf": 1.0,
    },
}


def deck_factor(system: str, quantity: str) -> float:
    return DECK_UNITS.get(system.upper(), DECK_UNITS["METRIC"])[quantity]


# ---------------------------------------------------------------------------
# Tabular (spreadsheet) volume units -> sm3
# ---------------------------------------------------------------------------
VOLUME_TO_SM3: dict[str, float] = {
    "sm3": 1.0,
    "m3": 1.0,
    "bbl": BBL_M3,
    "stb": BBL_M3,
    "mbbl": 1000 * BBL_M3,
    "kbbl": 1000 * BBL_M3,
    "mmbbl": 1e6 * BBL_M3,
    "scf": SCF_M3,
    "mcf": MSCF_M3,
    "mscf": MSCF_M3,
    "mmscf": 1000 * MSCF_M3,
    "mmcf": 1000 * MSCF_M3,
    "ksm3": 1000.0,
    "e3m3": 1000.0,
}

PRESSURE_TO_BAR: dict[str, float] = {
    "bar": 1.0,
    "bara": 1.0,
    "barg": 1.0,
    "psi": PSI_PA / BAR_PA,
    "psia": PSI_PA / BAR_PA,
    "psig": PSI_PA / BAR_PA,
    "kpa": 0.01,
    "mpa": 10.0,
}
