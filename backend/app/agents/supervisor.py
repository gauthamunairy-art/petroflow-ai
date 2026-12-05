"""Supervisor / Orchestrator Agent — LangGraph state machine with parallel branches.

Study state machine:
    INTAKE -> AUDIT -> [SUBSURFACE_SCREENING || WELL_PLANNING || DOE_SAMPLING]
                                   -> SURROGATE_TRAINING -> OPTIMIZATION ->
                                   PHYSICS_VALIDATION -> REPORTING -> COMPLETED

Branch A (subsurface), Branch B (well planning) and Branch C (DOE sampling) run
concurrently inside a single ``parallel_branches`` node via ``asyncio.gather``.
A join node gates SURROGATE_TRAINING until all three branches finish.

Spawns worker agents in sequence / parallel, tracks telemetry, and persists
state via a LangGraph SQLite checkpointer so the system can be interrupted
and resumed.
"""

from __future__ import annotations

import asyncio
from typing import Any

from langgraph.graph import StateGraph, END

from app.agents.intake_agent import IntakeAgent
from app.agents.subsurface_agent import SubsurfaceAgent
from app.agents.well_planner_agent import WellPlannerAgent
from app.agents.simulation_agent import SimulationAgent
from app.agents.surrogate_agent import SurrogateAgent
from app.agents.optimizer_agent import OptimizerAgent
from app.agents.critic_agent import CriticAgent
from app.config import settings
from app.models import StudyState, StudyStatus


class Supervisor:
    def __init__(self, nim_gateway=None, db_path: str | None = None) -> None:
        self.gateway = nim_gateway
        self.intake = IntakeAgent(gateway=nim_gateway)
        self.subsurface = SubsurfaceAgent()
        self.well_planner = WellPlannerAgent()
        self.simulation = SimulationAgent()
        self.surrogate = SurrogateAgent()
        self.optimizer = OptimizerAgent(surrogate=self.surrogate)
        self.critic = CriticAgent(surrogate=self.surrogate)
        self.graph = self._build_graph(db_path)

    # ------------------------------------------------------------------ graph

    def _build_graph(self, db_path: str | None):
        builder = StateGraph(dict)

        builder.add_node("intake", self._node_intake)
        builder.add_node("audit", self._node_audit)

        # Parallel branches run concurrently inside a single node via asyncio.gather.
        builder.add_node("parallel_branches", self._node_parallel_branches)

        # Join gate — runs after the parallel branches node completes.
        builder.add_node("join", self._node_join)

        builder.add_node("surrogate", self._node_surrogate)
        builder.add_node("optimizer", self._node_optimizer)
        builder.add_node("critic", self._node_critic)
        builder.add_node("reporting", self._node_reporting)

        builder.set_entry_point("intake")
        builder.add_edge("intake", "audit")

        # After audit: either await gaps or run all 3 branches concurrently.
        builder.add_conditional_edges(
            "audit",
            self._route_after_audit,
            {
                "awaiting_gaps": END,
                "parallel": "parallel_branches",
            },
        )

        # All 3 parallel branches feed into the join gate (via parallel_branches node).
        builder.add_edge("parallel_branches", "join")

        # Join -> surrogate training.
        builder.add_edge("join", "surrogate")
        builder.add_edge("surrogate", "optimizer")
        builder.add_edge("optimizer", "critic")
        builder.add_conditional_edges(
            "critic",
            self._route_after_critic,
            {
                "doe": "parallel_branches",
                "reporting": "reporting",
                "failed": END,
            },
        )
        builder.add_edge("reporting", END)

        checkpointer = None
        if db_path:
            try:
                from langgraph.checkpoint.sqlite import SqliteSaver

                checkpointer = SqliteSaver.from_conn_string(db_path)
            except Exception:  # pragma: no cover - depends on langgraph version
                checkpointer = None

        return builder.compile(checkpointer=checkpointer)

    # ------------------------------------------------------------------ nodes

    async def _node_intake(self, state: dict) -> dict:
        st = StudyState(**state) if not isinstance(state, StudyState) else state
        st = await self.intake.audit(st)
        return self._serialize(st)

    async def _node_audit(self, state: dict) -> dict:
        st = StudyState(**state) if not isinstance(state, StudyState) else state
        return self._serialize(st)

    # --- Parallel branches node: runs subsurface, well_planning, and doe
    # concurrently via asyncio.gather, then merges results into one state.
    async def _node_parallel_branches(self, state: dict) -> dict:
        """Run Branch A (subsurface), Branch B (well_planning) and Branch C (doe)
        concurrently and merge their outputs into a single StudyState."""

        async def _run_subsurface() -> dict:
            st = StudyState(**state)
            st = await self.subsurface.analyze(st)
            return self._serialize(st)

        async def _run_well_planning() -> dict:
            st = StudyState(**state)
            st = await self.well_planner.plan(st)
            return self._serialize(st)

        async def _run_doe() -> dict:
            st = StudyState(**state)
            st = await self.simulation.run_doe(st)
            return self._serialize(st)

        sub_result, wp_result, doe_result = await asyncio.gather(
            _run_subsurface(),
            _run_well_planning(),
            _run_doe(),
        )

        # Merge all three branch outputs into one state.
        merged = StudyState(**state)
        if sub_result.get("subsurface_report") is not None:
            merged.subsurface_report = sub_result["subsurface_report"]
        if wp_result.get("well_plan") is not None:
            merged.well_plan = wp_result["well_plan"]
        if doe_result.get("doe_runs"):
            merged.doe_runs = doe_result.get("doe_runs", [])
        if doe_result.get("converged_runs") is not None:
            pass  # converged_runs is computed at report time from doe_runs

        return self._serialize(merged)

    # --- Join gate: merge results from all 3 parallel branches
    async def _node_join(self, state: dict) -> dict:
        """Join gate — waits for all 3 parallel branches, then advances to SURROGATE_TRAINING.

        LangGraph guarantees this node only runs after all upstream nodes
        (subsurface, well_planning, doe) have emitted their state.  We merge
        the subsurface_report and well_plan from the branch outputs.
        """
        st = StudyState(**state) if not isinstance(state, StudyState) else state

        # Merge subsurface_report and well_plan from branch results if present
        # in the incoming state dict (LangGraph merges parallel branch states).
        if isinstance(state, dict):
            branch_report = state.get("subsurface_report")
            branch_plan = state.get("well_plan")
            if branch_report is not None:
                st.subsurface_report = branch_report
            if branch_plan is not None:
                st.well_plan = branch_plan

        st.advance(StudyStatus.SURROGATE_TRAINING)
        return self._serialize(st)

    async def _node_surrogate(self, state: dict) -> dict:
        st = StudyState(**state) if not isinstance(state, StudyState) else state
        st = await self.surrogate.train(st)
        return self._serialize(st)

    async def _node_optimizer(self, state: dict) -> dict:
        st = StudyState(**state) if not isinstance(state, StudyState) else state
        st = await self.optimizer.optimize(st)
        return self._serialize(st)

    async def _node_critic(self, state: dict) -> dict:
        st = StudyState(**state) if not isinstance(state, StudyState) else state
        st = await self.critic.validate(st)
        return self._serialize(st)

    async def _node_reporting(self, state: dict) -> dict:
        st = StudyState(**state) if not isinstance(state, StudyState) else state
        st = await self._build_report(st)
        return self._serialize(st)

    # ------------------------------------------------------------------ routing

    @staticmethod
    def _route_after_audit(state: dict) -> str:
        st = StudyState(**state) if not isinstance(state, StudyState) else state
        if st.status == StudyStatus.AWAITING_GAPS:
            return "awaiting_gaps"
        if st.status in (StudyStatus.AUDIT, StudyStatus.DOE_SAMPLING):
            # Run all 3 branches concurrently inside parallel_branches node.
            return "parallel"
        return END

    @staticmethod
    def _route_after_critic(state: dict) -> str:
        st = StudyState(**state) if not isinstance(state, StudyState) else state
        if st.status == StudyStatus.DOE_SAMPLING:
            return "doe"
        if st.status == StudyStatus.REPORTING:
            return "reporting"
        return "failed"

    # ------------------------------------------------------------------ reporting

    async def _build_report(self, state: StudyState) -> StudyState:
        opt = state.optimization_result
        # ---- Tier-1 physics summary (extracted from branch reports) ----
        sub = state.subsurface_report or {}
        wp = state.well_plan or {}
        bl = sub.get("buckley_leverett") or {}
        wells = wp.get("wells") or []

        well_ipr_summary = [
            {
                "well": w.get("well"),
                "wi": w.get("wi"),
                "pi": w.get("pi"),
                "qmax": w.get("qmax"),
                "rate_stb_d": w.get("rate_stb_d"),
                "bhp_psia": w.get("bhp_psia"),
            }
            for w in wells
        ]

        report = {
            "study_id": state.study_id,
            "status": state.status.value,
            "unit_system": state.audit_report.unit_system.value if state.audit_report else None,
            "deck_sha256": state.audit_report.deck_sha256 if state.audit_report else None,
            "doe_runs": len(state.doe_runs),
            "converged_runs": sum(1 for r in state.doe_runs if r.converged),
            # Tier-1 physics summary fields.
            "ooip": sub.get("ooiip_stb"),
            "mbe_drive": sub.get("mbe_drive"),
            "waterflood_breakthrough": {
                "sw_breakthrough": bl.get("sw_breakthrough"),
                "fw_at_breakthrough": bl.get("fw_at_breakthrough"),
                "water_cut_at_breakthrough": bl.get("water_cut_at_breakthrough"),
            },
            "dca_eur": wp.get("cumulative_production_stb"),
            "well_ipr_summary": well_ipr_summary,
            "heterogeneity_vdp_lorenz": {
                "vdp": sub.get("vdp"),
                "lorenz_lc": sub.get("lorenz_lc"),
            },
            "solver_tier": sub.get("solver_tier") or wp.get("solver_tier"),
            "subsurface_report": state.subsurface_report,
            "well_plan": state.well_plan,
            "surrogate_metrics": (
                state.surrogate_metrics.model_dump() if state.surrogate_metrics else {}
            ),
            "best_npv": opt.best_npv if opt else None,
            "best_recovery_factor": opt.best_recovery_factor if opt else None,
            "p10_npv": opt.p10_npv if opt else None,
            "p50_npv": opt.p50_npv if opt else None,
            "p90_npv": opt.p90_npv if opt else None,
            "top3": state.top3,
            "violations": state.validation.violations if state.validation else [],
            "drift_detected": state.validation.drift_detected if state.validation else False,
        }
        state.report = report
        state.advance(StudyStatus.COMPLETED)
        return state

    # ------------------------------------------------------------------ public API

    @staticmethod
    def _serialize(st: StudyState) -> dict:
        return st.model_dump()

    async def run_study(self, study_id: str, upload_path: str) -> dict[str, Any]:
        """Run a complete autonomous study and return the final report dict."""
        initial = StudyState(study_id=study_id, upload_path=upload_path, status=StudyStatus.INTAKE)
        config = {"configurable": {"thread_id": study_id}} if self.graph.checkpointer else {}
        final_state: dict = initial.model_dump()
        async for event in self.graph.astream(initial.model_dump(), config=config):
            # Each event is {node_name: state_dict}; keep the latest overall.
            for _node, state_dict in event.items():
                final_state = state_dict
        return final_state


async def run_study(study_id: str, upload_path: str) -> dict[str, Any]:
    """Convenience top-level entrypoint used by Celery tasks and the API."""
    supervisor = Supervisor(nim_gateway=None, db_path=str(settings.STUDY_ROOT / "langgraph.sqlite"))
    return await supervisor.run_study(study_id, upload_path)
