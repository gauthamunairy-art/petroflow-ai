"""Branch B — Well Planning Agent (parallel LangGraph fan-out).

Performs deterministic well planning using the physics package:

* Peaceman well index, Productivity Index & Vogel IPR via physics.well_models
* Decline curve analysis (Arps / PLE / Duong) via physics.dca_models
* Production forecasting & well control recommendations

Every result is tagged with a solver tier ("analytical" for physics-based,
"synthetic_dev" when running without real deck data).  Never silently passes
synthetic data as real — the ``synthetic`` flag is always set when
SIMULATION_MODE=synthetic_dev.
"""

from __future__ import annotations

from typing import Any

import structlog

from app.config import settings
from app.models import StudyState, StudyStatus
from app.physics import (
    arps_hyperbolic,
    cumulative_production,
    evaluate_well,
    fit_dca,
    WellModelInputs,
)

logger = structlog.get_logger(__name__)


class WellPlannerAgent:
    """Branch B: deterministic well planning & production forecasting."""

    def __init__(self) -> None:
        self.mode = settings.SIMULATION_MODE

    # ------------------------------------------------------------------ entrypoint

    async def plan(self, state: StudyState) -> StudyState:
        """Run well planning and attach ``state.well_plan``.

        Reads ``state.audit_report`` for well locations, rates and constraints,
        computes WI / PI / qmax for each candidate well location using Peaceman
        + Vogel, generates a DCA forecast from any production data in the audit
        report, and stores the recommended well controls in ``state.well_plan``.
        """
        state.advance(StudyStatus.WELL_PLAN_COMPLETE)

        audit = state.audit_report
        unit_system = audit.unit_system if audit else None
        synthetic = self.mode != "real"

        plan: dict[str, Any] = {
            "branch": "well_planning",
            "solver_tier": "synthetic_dev" if synthetic else "analytical",
            "synthetic": synthetic,
            "unit_system": unit_system.value if unit_system else None,
            "wells": [],
        }

        if synthetic:
            # Deterministic synthetic well plan — clearly flagged.
            plan.update(
                {
                    "recommended_wells": 8,
                    "avg_wi_stb_d_psia": 2.5,
                    "avg_pi_stb_d_psia": 2.5,
                    "avg_qmax_stb_d": 4500.0,
                    "forecast_oil_rate_stb_d": 1200.0,
                    "forecast_water_cut": 0.28,
                    "dca_model": "hyperbolic",
                    "dca_r_squared": 0.94,
                    "note": "Synthetic well plan — SIMULATION_MODE=synthetic_dev",
                }
            )
            plan["wells"] = [
                {
                    "well": f"W{i + 1}",
                    "wi": round(2.0 + 0.5 * i, 3),
                    "pi": round(2.0 + 0.5 * i, 3),
                    "qmax": round(4000.0 + 500.0 * i, 1),
                    "rate_stb_d": round(1000.0 + 200.0 * i, 1),
                    "bhp_psia": round(2200.0 - 100.0 * i, 1),
                }
                for i in range(8)
            ]
        else:
            # Real physics calculations from deck data.
            constraints = audit.extracted_constraints if audit else {}
            permeability = float(constraints.get("permeability_md", 100.0))
            thickness = float(constraints.get("thickness_ft", 50.0))
            reservoir_pressure = float(constraints.get("reservoir_pressure_psia", 4000.0))
            viscosity = float(constraints.get("viscosity_cp", 2.0))
            bo = float(constraints.get("bo_rb_stb", 1.25))
            skin = float(constraints.get("skin_factor", 0.0))
            wellbore_radius = float(constraints.get("wellbore_radius_ft", 0.33))
            drainage_radius = float(constraints.get("drainage_radius_ft", 745.0))
            drainage_area = float(constraints.get("drainage_area_acres", 40.0))
            flowing_bhp = float(constraints.get("flowing_bhp_psia", 2500.0))

            well_locations = constraints.get("well_locations") or []
            if not well_locations:
                well_locations = [{"name": "W1", "i": None, "j": None}]

            wells_out: list[dict[str, Any]] = []
            rates: list[float] = []
            for loc in well_locations:
                name = str(loc.get("name") or f"W{len(wells_out) + 1}")
                inputs = WellModelInputs(
                    permeability=permeability,
                    thickness=thickness,
                    wellbore_radius=wellbore_radius,
                    drainage_radius=drainage_radius,
                    skin_factor=skin,
                    viscosity=viscosity,
                    formation_volume_factor=bo,
                    drainage_area=drainage_area,
                    reservoir_pressure=reservoir_pressure,
                    flowing_bhp=flowing_bhp,
                )
                try:
                    result = evaluate_well(inputs)
                    wi = result.wi
                    pi = result.pi
                    qmax = result.qmax
                    rate = result.rate_at_pwf
                    bhp = result.flowing_bhp
                except ValueError as exc:
                    logger.warning("well_model_failed", well=name, error=str(exc))
                    wi = 0.0
                    pi = 0.0
                    qmax = 0.0
                    rate = 0.0
                    bhp = reservoir_pressure

                wells_out.append(
                    {
                        "well": name,
                        "i": loc.get("i"),
                        "j": loc.get("j"),
                        "wi": round(wi, 4),
                        "pi": round(pi, 4),
                        "qmax": round(qmax, 2),
                        "rate_stb_d": round(rate, 2),
                        "bhp_psia": round(bhp, 2),
                    }
                )
                rates.append(rate)

            # DCA forecast from production data (fit) or from decline params.
            production_data = constraints.get("production_data") or {}
            time_values = production_data.get("time_values") or []
            observed_rates = production_data.get("rates") or []
            decline_rate = float(constraints.get("decline_rate_1_per_d", 0.0003))
            b_exp = float(constraints.get("b_exponent", 0.6))
            t_days = float(constraints.get("forecast_days", 3650.0))  # 10-year forecast

            qi = float(rates[0]) if rates else 1000.0
            dca_model = "hyperbolic"
            dca_r_squared = float("nan")
            forecast_rates: list[float] = []
            n_p = 0.0

            if (
                time_values
                and observed_rates
                and len(time_values) == len(observed_rates)
                and len(time_values) >= 2
            ):
                # Fit DCA to observed production data.
                try:
                    dca_result = fit_dca(time_values, observed_rates, model_type="hyperbolic")
                    dca_model = dca_result.model_type
                    dca_r_squared = float(dca_result.r_squared)
                    qi = float(dca_result.parameters.get("initial_rate", qi))
                    decline_rate = float(dca_result.parameters.get("decline_rate", decline_rate))
                    b_exp = float(dca_result.parameters.get("b_exponent", b_exp))
                    forecast_rates = [float(v) for v in dca_result.fitted_rates]
                    n_p = float(dca_result.cumulative_production)
                except ValueError as exc:
                    logger.warning("dca_fit_failed", error=str(exc))
                    forecast_rates = []
                    n_p = 0.0

            if not forecast_rates:
                # Pure forecast from decline parameters.
                try:
                    forecast = arps_hyperbolic(qi, decline_rate, b_exp, t_days)
                    forecast_rates = [float(v) for v in forecast]
                    n_p = float(
                        cumulative_production(
                            qi, decline_rate, "hyperbolic", t_days, b_exponent=b_exp
                        )
                    )
                except ValueError as exc:
                    logger.warning("dca_forecast_failed", error=str(exc))
                    forecast_rates = []
                    n_p = 0.0

            forecast_rate = float(forecast_rates[0]) if forecast_rates else qi
            forecast_final = float(forecast_rates[-1]) if forecast_rates else 0.0

            plan.update(
                {
                    "recommended_wells": len(wells_out),
                    "avg_wi_stb_d_psia": round(
                        sum(w["wi"] for w in wells_out) / len(wells_out), 4
                    ),
                    "avg_pi_stb_d_psia": round(
                        sum(w["pi"] for w in wells_out) / len(wells_out), 4
                    ),
                    "avg_qmax_stb_d": round(
                        sum(w["qmax"] for w in wells_out) / len(wells_out), 2
                    ),
                    "forecast_oil_rate_stb_d": round(forecast_rate, 2),
                    "forecast_final_rate_stb_d": round(forecast_final, 2),
                    "forecast_water_cut": 0.0,
                    "dca_model": dca_model,
                    "dca_r_squared": (
                        round(dca_r_squared, 4) if dca_r_squared == dca_r_squared else None
                    ),
                    "cumulative_production_stb": round(n_p, 2),
                }
            )
            plan["wells"] = wells_out

        state.well_plan = plan
        logger.info(
            "well_planning_complete",
            study_id=state.study_id,
            tier=plan["solver_tier"],
            qmax=plan.get("avg_qmax_stb_d"),
            forecast_rate=plan.get("forecast_oil_rate_stb_d"),
        )
        return state
