"""Supervisor / Orchestrator Agent — LangGraph state machine.

Manages the study state machine:
INTAKE -> AUDIT -> AWAITING_GAPS -> DOE_SAMPLING -> SURROGATE_TRAINING ->
OPTIMIZATION -> PHYSICS_VALIDATION -> REPORTING -> COMPLETED

Spawns worker agents in sequence, tracks telemetry, and persists state via a
LangGraph SQLite checkpointer so the system can be interrupted and resumed.
"""

from __future__ import annotations

from typing import Any

from langgraph.graph import StateGraph, END

from app.agents.critic_agent import CriticAgent
from app.agents.intake_agent import IntakeAgent
from app.agents.optimizer_agent import OptimizerAgent
from app.agents.simulation_agent import SimulationAgent
from app.agents.surrogate_agent import SurrogateAgent
from app.config import settings
from app.models import StudyState, StudyStatus


class Supervisor:
    def __init__(self, nim_gateway=None, db_path: str | None = None) -> None:
        self.gateway = nim_gateway
        self.intake = IntakeAgent(gateway=nim_gateway)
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
        builder.add_node("doe", self._node_doe)
        builder.add_node("surrogate", self._node_surrogate)
        builder.add_node("optimizer", self._node_optimizer)
        builder.add_node("critic", self._node_critic)
        builder.add_node("reporting", self._node_reporting)

        builder.set_entry_point("intake")
        builder.add_edge("intake", "audit")
        builder.add_conditional_edges(
            "audit",
            self._route_after_audit,
            {
                "awaiting_gaps": END,
                "doe": "doe",
            },
        )
        builder.add_edge("doe", "surrogate")
        builder.add_edge("surrogate", "optimizer")
        builder.add_edge("optimizer", "critic")
        builder.add_conditional_edges(
            "critic",
            self._route_after_critic,
            {
                "doe": "doe",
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
        # Audit node is a pass-through: intake already set the status.
        # Re-serialize so the graph carries the latest status.
        st = StudyState(**state) if not isinstance(state, StudyState) else state
        return self._serialize(st)

    async def _node_doe(self, state: dict) -> dict:
        st = StudyState(**state) if not isinstance(state, StudyState) else state
        st = await self.simulation.run_doe(st)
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
            return "doe"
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
        report = {
            "study_id": state.study_id,
            "status": state.status.value,
            "unit_system": state.audit_report.unit_system.value if state.audit_report else None,
            "deck_sha256": state.audit_report.deck_sha256 if state.audit_report else None,
            "doe_runs": len(state.doe_runs),
            "converged_runs": sum(1 for r in state.doe_runs if r.converged),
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
