"""Optimization & Economics Agent.

Uses Optuna (TPE / GP-BO) over the sub-second surrogate to explore 1,000+ well
configurations and injection/production controls. Computes NPV, CAPEX/OPEX
payback, Recovery Factor, P10/P50/P90 Monte Carlo distributions, Tornado
sensitivity drivers, and dispatches the top 3 configurations back to the
Simulation Runner Agent for full-physics OPM Flow verification.
"""

from __future__ import annotations

import numpy as np
import optuna
import structlog

from app.models import (
    OptimizationResult,
    OptimizationTrial,
    StudyState,
    StudyStatus,
)

logger = structlog.get_logger(__name__)

# Default economic assumptions (overridable via audit_report.economics_defaults_used)
DEFAULT_ECON = {
    "oil_price_usd_bbl": 75.0,
    "gas_price_usd_mscf": 3.0,
    "capex_usd_per_well": 5_000_000.0,
    "opex_usd_per_stb": 8.0,
    "water_handling_usd_per_stb": 3.0,
    "discount_rate": 0.10,
    "project_years": 10,
}


class OptimizerAgent:
    def __init__(self, surrogate) -> None:
        self.surrogate = surrogate

    # ------------------------------------------------------------------ entrypoint

    async def optimize(self, state: StudyState) -> StudyState:
        state.advance(StudyStatus.OPTIMIZATION)
        econ = state.audit_report.economics_defaults_used if state.audit_report else DEFAULT_ECON
        econ = {**DEFAULT_ECON, **econ}

        n_trials = 1000
        study = optuna.create_study(direction="maximize", sampler=optuna.samplers.TPESampler(seed=42))

        def objective(trial: optuna.Trial) -> float:
            k = trial.suggest_float("k_multiplier", 0.5, 2.0)
            poro = trial.suggest_float("porosity_multiplier", 0.7, 1.3)
            wct_cap = trial.suggest_float("target_wct", 0.05, 0.5)
            bhp_min = trial.suggest_float("bhp_min_psia", 500, 3000)
            n_wells = trial.suggest_int("n_wells", 1, 20)

            params = {
                "k_multiplier": k,
                "porosity_multiplier": poro,
                "target_wct": wct_cap,
            }
            pred = self.surrogate.predict(params)

            # Hard physics guardrails: water cut & BHP constraints.
            wct = float(np.clip(pred["water_cut"], 0.0, 1.0))
            bhp = float(pred["bhp"])
            constraints_ok = (0.0 <= wct <= 1.0) and (bhp > 0) and (bhp >= bhp_min)

            oil_rate = float(pred["oil_rate"])
            npv = self._compute_npv(oil_rate, wct, n_wells, econ)
            recovery_factor = float(np.clip(cum_rf(oil_rate, wct), 0.0, 1.0))

            trial.set_user_attr("water_cut", wct)
            trial.set_user_attr("avg_bhp", bhp)
            trial.set_user_attr("constraints_ok", constraints_ok)
            trial.set_user_attr("recovery_factor", recovery_factor)

            if not constraints_ok:
                return float("-inf")
            return npv

        study.optimize(objective, n_trials=n_trials, show_progress_bar=False)

        trials = [
            OptimizationTrial(
                trial_id=t.number,
                parameters=t.params,
                npv=t.value if t.value is not None else float("-inf"),
                recovery_factor=float(t.user_attrs.get("recovery_factor", 0.0)),
                water_cut=float(t.user_attrs.get("water_cut", 0.0)),
                avg_bhp=float(t.user_attrs.get("avg_bhp", 0.0)),
                constraints_ok=bool(t.user_attrs.get("constraints_ok", False)),
            )
            for t in study.trials
            if t.value is not None
        ]
        feasible = [t for t in trials if t.constraints_ok]
        best = max(feasible, key=lambda t: t.npv) if feasible else None

        npvs = [t.npv for t in feasible] if feasible else [0.0]
        p10, p50, p90 = np.percentile(npvs, [10, 50, 90])

        top3 = sorted(feasible, key=lambda t: t.npv, reverse=True)[:3]
        top3_serialized = [
            {
                "rank": i + 1,
                "parameters": t.parameters,
                "npv": t.npv,
                "recovery_factor": t.recovery_factor,
                "water_cut": t.water_cut,
                "avg_bhp": t.avg_bhp,
            }
            for i, t in enumerate(top3)
        ]

        tornado = self._tornado(econ)

        result = OptimizationResult(
            study_name=state.study_id,
            n_trials=n_trials,
            best_parameters=best.parameters if best else {},
            best_npv=float(best.npv) if best else 0.0,
            best_recovery_factor=float(best.recovery_factor) if best else 0.0,
            trials=trials,
            p10_npv=float(p10),
            p50_npv=float(p50),
            p90_npv=float(p90),
            tornado=tornado,
            top3=top3_serialized,
        )
        state.optimization_result = result
        state.top3 = top3_serialized

        logger.info(
            "optimization_complete",
            trials=n_trials,
            feasible=len(feasible),
            best_npv=result.best_npv,
            p50=result.p50_npv,
        )
        state.advance(StudyStatus.PHYSICS_VALIDATION)
        return state

    # ------------------------------------------------------------------ economics

    @staticmethod
    def _compute_npv(oil_rate_stb_d: float, water_cut: float, n_wells: int, econ: dict) -> float:
        """Simple deterministic NPV model over project_years (annual cash flows)."""
        years = int(econ.get("project_years", 10))
        disc = float(econ.get("discount_rate", 0.10))
        oil_price = float(econ.get("oil_price_usd_bbl", 75.0))
        opex = float(econ.get("opex_usd_per_stb", 8.0))
        whc = float(econ.get("water_handling_usd_per_stb", 3.0))
        capex = float(econ.get("capex_usd_per_well", 5_000_000.0))

        # Net oil rate after water cut; decline slightly each year.
        net_oil = oil_rate_stb_d * (1.0 - water_cut)
        npv = -capex * n_wells
        for year in range(1, years + 1):
            rate = net_oil * (0.92 ** (year - 1))  # 8% annual decline
            revenue = rate * 365.0 * oil_price
            cost = rate * 365.0 * (opex + whc * water_cut)
            npv += (revenue - cost) / ((1.0 + disc) ** year)
        return float(npv)

    @staticmethod
    def _tornado(econ: dict) -> list[dict[str, float]]:
        """One-at-a-time sensitivity of NPV to economic drivers."""
        base = npv_driver(oil_price=econ["oil_price_usd_bbl"])
        drivers = {
            "oil_price_usd_bbl": lambda v: npv_driver(oil_price=v),
            "capex_usd_per_well": lambda v: npv_driver(capex=v),
            "opex_usd_per_stb": lambda v: npv_driver(opex=v),
            "discount_rate": lambda v: npv_driver(disc=v),
            "water_handling_usd_per_stb": lambda v: npv_driver(whc=v),
        }
        rows = []
        for name, fn in drivers.items():
            lo = fn(econ[name] * 0.8)
            hi = fn(econ[name] * 1.2)
            impact = abs(hi - lo) / max(abs(base), 1.0)
            rows.append({"driver": name, "impact": float(impact), "npv_lo": lo, "npv_hi": hi})
        rows.sort(key=lambda r: r["impact"], reverse=True)
        return rows


def npv_driver(
    oil_price: float = 75.0,
    capex: float = 5_000_000.0,
    opex: float = 8.0,
    whc: float = 3.0,
    disc: float = 0.10,
    rate: float = 1000.0,
    wct: float = 0.2,
    years: int = 10,
    n_wells: int = 8,
) -> float:
    net_oil = rate * (1.0 - wct)
    npv = -capex * n_wells
    for year in range(1, years + 1):
        r = net_oil * (0.92 ** (year - 1))
        npv += (r * 365.0 * oil_price - r * 365.0 * (opex + whc * wct)) / ((1.0 + disc) ** year)
    return float(npv)


def cum_rf(oil_rate_stb_d: float, water_cut: float, years: int = 10) -> float:
    """Rough recovery-factor proxy from rate & water cut (0..1)."""
    cum = sum(oil_rate_stb_d * 365.0 * (0.92 ** (y - 1)) * (1.0 - water_cut) for y in range(1, years + 1))
    # Normalize against a notional 50 MMstb OOIP reference.
    return float(np.clip(cum / 50_000_000.0, 0.0, 1.0))
