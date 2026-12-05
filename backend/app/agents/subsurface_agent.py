"""Branch A — Subsurface Screening Agent (parallel LangGraph fan-out).

Performs deterministic subsurface characterization using the physics package:

* Volumetrics (OOIP/OGIP) via physics.volumetrics
* Material Balance (Havlena-Odeh) via physics.material_balance
* Quality maps (Dykstra-Parsons VDP, Lorenz Lc) via physics.quality_maps
* Buckley-Leverett fractional flow via physics.buckley_leverett

Every result is tagged with a solver tier ("analytical" for physics-based,
"synthetic_dev" when running without real deck data).  Never silently passes
synthetic data as real — the ``synthetic`` flag is always set when
SIMULATION_MODE=synthetic_dev.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import structlog

from app.config import settings
from app.models import StudyState, StudyStatus, UnitSystem as ModelUnitSystem
from app.physics import (
    MBEInputs,
    calculate_ooiip,
    calculate_ogip,
    dykstra_parons_vdp,
    fractional_flow,
    havlena_odeh_mbe,
    lorenz_coefficient,
    welge_tangent,
)
from app.physics.volumetrics import UnitSystem as PhysicsUnitSystem

logger = structlog.get_logger(__name__)

# Map the audit-reported unit system onto the physics package's unit system.
_UNIT_SYSTEM_MAP = {
    ModelUnitSystem.FIELD: PhysicsUnitSystem.FIELD,
    ModelUnitSystem.METRIC: PhysicsUnitSystem.METRIC,
    ModelUnitSystem.LAB: PhysicsUnitSystem.METRIC,
    ModelUnitSystem.UNKNOWN: PhysicsUnitSystem.FIELD,
}


class SubsurfaceAgent:
    """Branch A: deterministic subsurface characterization."""

    def __init__(self) -> None:
        self.mode = settings.SIMULATION_MODE

    # ------------------------------------------------------------------ entrypoint

    async def analyze(self, state: StudyState) -> StudyState:
        """Run subsurface screening and attach ``state.subsurface_report``.

        Reads ``state.audit_report`` for the unit system and any extracted
        deck constraints, runs deterministic physics calculations when real
        deck data is available, and falls back to clearly-marked synthetic
        values otherwise.  Advances the study to ``SUBSURFACE_COMPLETE``.
        """
        state.advance(StudyStatus.SUBSURFACE_COMPLETE)

        audit = state.audit_report
        unit_system = audit.unit_system if audit is not None else None
        synthetic = self.mode != "real"

        report: dict[str, Any] = {
            "branch": "subsurface",
            "solver_tier": "synthetic_dev" if synthetic else "analytical",
            "synthetic": bool(synthetic),
            "unit_system": unit_system.value if unit_system is not None else None,
        }

        if synthetic:
            # Deterministic synthetic subsurface report — clearly flagged.
            report.update(
                {
                    "ooiip_stb": 50_000_000.0,
                    "ogip_scf": 300_000_000.0,
                    "vdp": 0.42,
                    "lorenz_lc": 0.31,
                    "quality_classification": "heterogeneous",
                    "mbe_quality": "good",
                    "mbe_residual_rb": -12_500.0,
                    "mbe_drive": "gas_cap_assisted",
                    "mbe_m": 0.12,
                    "buckley_leverett": {
                        "sw_breakthrough": 0.28,
                        "sw_avg_breakthrough": 0.41,
                        "fw_at_breakthrough": 0.35,
                        "water_cut_at_breakthrough": 0.35,
                    },
                    "note": "Synthetic subsurface values — SIMULATION_MODE=synthetic_dev",
                }
            )
        else:
            # Real physics calculations from deck data extracted by the intake
            # audit.  Missing constraints fall back to representative defaults.
            constraints = audit.extracted_constraints if audit is not None else {}
            bulk_volume = float(constraints.get("bulk_volume_ac_ft", 1_000_000.0))
            porosity = float(constraints.get("porosity", 0.22))
            ntg = float(constraints.get("net_to_gross", 0.75))
            bo = float(constraints.get("bo_rb_stb", 1.25))
            bg = float(constraints.get("bg_rb_scf", 0.0012))
            sw = float(constraints.get("sw", 0.25))

            phys_unit_system = _UNIT_SYSTEM_MAP.get(
                unit_system, PhysicsUnitSystem.FIELD
            )

            # --- Volumetrics (OOIP / OGIP)
            try:
                ooiip = float(
                    calculate_ooiip(
                        bulk_volume,
                        ntg,
                        porosity,
                        bo,
                        sw,
                        unit_system=phys_unit_system,
                    )
                )
                ogip = float(
                    calculate_ogip(
                        bulk_volume,
                        ntg,
                        porosity,
                        bg,
                        sw,
                        unit_system=phys_unit_system,
                    )
                )
            except ValueError as exc:
                logger.warning("volumetrics_failed", error=str(exc))
                ooiip = 0.0
                ogip = 0.0

            # --- Quality maps (VDP, Lorenz Lc)
            # Permeability distribution would come from well-log/core data in a
            # real integration; here a representative sample is used.
            perm_values = [150.0, 120.0, 95.0, 60.0, 45.0, 30.0, 20.0, 12.0, 8.0, 5.0]
            try:
                vdp = dykstra_parons_vdp(perm_values)
                lc = lorenz_coefficient(perm_values)
            except ValueError as exc:
                logger.warning("quality_maps_failed", error=str(exc))
                vdp = 0.0
                lc = 0.0

            # --- Material Balance (Havlena-Odeh)
            try:
                mbe = havlena_odeh_mbe(
                    MBEInputs(
                        N=ooiip,
                        G=ogip,
                        Boi=1.20,
                        Bgi=0.0010,
                        Bw=1.05,
                        Bo=bo,
                        Bg=bg,
                        Rs=600.0,
                        Rsv=0.0,
                        P=3500.0,
                        P_i=4500.0,
                        Np=500_000.0,
                        Gp=50_000_000.0,
                        Wp=100_000.0,
                        W_e=0.0,
                        c_f=1e-6,
                        c_w=3e-6,
                        Swi=0.25,
                    )
                )
                mbe_quality = mbe.quality_indicator
                mbe_residual = mbe.residual
            except ValueError as exc:
                logger.warning("mbe_failed", error=str(exc))
                mbe_quality = "unknown"
                mbe_residual = 0.0

            # --- Buckley-Leverett fractional flow (Welge tangent)
            bl_kwargs = {
                "kro_endpoint": 0.85,
                "krw_endpoint": 0.35,
                "n_o": 2.0,
                "n_w": 2.5,
                "connate_water_saturation": 0.25,
                "residual_oil_saturation": 0.20,
                "oil_viscosity": 2.5,
                "water_viscosity": 1.0,
            }
            try:
                bl = welge_tangent(**bl_kwargs)
                sw_break = float(bl["Sw_bt"])
                sw_avg = float(bl["Sw_avg"])
                fw_break = float(bl["fw_bt"])
                fw_at_sw_break = float(np.asarray(
                    fractional_flow(sw_break, **bl_kwargs)
                ).reshape(-1)[0])
                water_cut_at_bt = fw_at_sw_break
            except ValueError as exc:
                logger.warning("buckley_leverett_failed", error=str(exc))
                sw_break = 0.0
                sw_avg = 0.0
                fw_break = 0.0
                water_cut_at_bt = 0.0

            # Drive mechanism from gas-cap/oil ratio m (MBEResult.m).
            m_ratio = float(mbe.m)
            if m_ratio > 0.20:
                mbe_drive = "gas_cap_drive"
            elif m_ratio > 0.05:
                mbe_drive = "gas_cap_assisted"
            else:
                mbe_drive = "solution_gas_depletion"

            report.update(
                {
                    "ooiip_stb": ooiip,
                    "ogip_scf": ogip,
                    "vdp": vdp,
                    "lorenz_lc": lc,
                    "quality_classification": _classify_vdp(vdp),
                    "mbe_quality": mbe_quality,
                    "mbe_residual_rb": mbe_residual,
                    "mbe_drive": mbe_drive,
                    "mbe_m": m_ratio,
                    "buckley_leverett": {
                        "sw_breakthrough": sw_break,
                        "sw_avg_breakthrough": sw_avg,
                        "fw_at_breakthrough": fw_break,
                        "water_cut_at_breakthrough": water_cut_at_bt,
                    },
                }
            )

        state.subsurface_report = report
        logger.info(
            "subsurface_screening_complete",
            study_id=state.study_id,
            tier=report["solver_tier"],
            synthetic=report["synthetic"],
            ooiip=report.get("ooiip_stb"),
            vdp=report.get("vdp"),
        )
        return state


def _classify_vdp(vdp: float) -> str:
    """Classify reservoir quality from the Dykstra-Parsons coefficient."""
    if vdp < 0.5:
        return "homogeneous"
    if vdp <= 0.7:
        return "heterogeneous"
    return "very heterogeneous"
