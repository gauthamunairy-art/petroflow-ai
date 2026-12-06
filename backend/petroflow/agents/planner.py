"""Autonomous Study Planner + Schema & Acyclic DAG Validator (§16.2).

Works 100% deterministically with LLM disabled (`build_default_plan`).
Validates any LLM-proposed or custom plan against:
  1. Allowed task catalogue
  2. Acyclic dependency graph (Kahn topological sort)
  3. Producer-before-consumer artifact satisfaction
  4. Hard simulation budget cap
Persists versioned `plan_v1.json`, `plan_v2.json` inside `study_dir` (max 3 re-plans).
"""

from __future__ import annotations

import hashlib
import json
from collections import deque
from pathlib import Path
from typing import Any

from petroflow.agents.contracts import Budget, Plan, WorkOrder

MAX_REPLANS = 3

TASK_CATALOGUE: dict[str, dict[str, Any]] = {
    "qc_deck": {"agent": "qc", "cost": "cheap", "est_sims": 0, "needs": ["deck"], "makes": ["qc_report"]},
    "init_qc": {"agent": "pvt_scal", "cost": "cheap", "est_sims": 1, "needs": ["qc_report"], "makes": ["init_report"]},
    "sensitivity": {"agent": "sensitivity", "cost": "medium", "est_sims": 10, "needs": ["init_report"], "makes": ["param_ranking"]},
    "history_match": {"agent": "history_match", "cost": "high", "est_sims": 36, "needs": ["param_ranking", "history"], "makes": ["posterior"]},
    "base_forecast": {"agent": "risk", "cost": "medium", "est_sims": 1, "needs": ["init_report"], "makes": ["base_sim"]},
    "optimize_fdp": {"agent": "optimizer", "cost": "high", "est_sims": 16, "needs": ["base_sim"], "makes": ["candidates"]},
    "uncertainty_econ": {"agent": "economics", "cost": "medium", "est_sims": 14, "needs": ["candidates"], "makes": ["decision_pack"]},
    "verify_guardrails": {"agent": "verifier", "cost": "cheap", "est_sims": 0, "needs": ["decision_pack"], "makes": ["verdict"]},
}


def validate_plan(plan: Plan, *, available_artifacts: set[str], max_sim_budget: int = 120) -> tuple[bool, list[str]]:
    """Validate task catalogue membership, acyclic DAG topology, dependency ordering, and budget."""
    errors: list[str] = []
    if not plan.orders:
        return False, ["Plan contains 0 work orders"]

    by_id: dict[str, WorkOrder] = {}
    for wo in plan.orders:
        if wo.id in by_id:
            errors.append(f"Duplicate work order id '{wo.id}'")
        by_id[wo.id] = wo
        if wo.task not in TASK_CATALOGUE:
            errors.append(f"Unknown task '{wo.task}' not in TASK_CATALOGUE")

    # Kahn topological sort cycle check
    indeg: dict[str, int] = {wo.id: 0 for wo in plan.orders}
    adj: dict[str, list[str]] = {wo.id: [] for wo in plan.orders}
    for wo in plan.orders:
        for dep in wo.depends_on:
            if dep not in by_id:
                errors.append(f"Work order '{wo.id}' depends on missing id '{dep}'")
            else:
                adj[dep].append(wo.id)
                indeg[wo.id] += 1

    q = deque([wid for wid, d in indeg.items() if d == 0])
    topo: list[str] = []
    while q:
        u = q.popleft()
        topo.append(u)
        for v in adj[u]:
            indeg[v] -= 1
            if indeg[v] == 0:
                q.append(v)

    if len(topo) != len(plan.orders):
        errors.append("Plan dependency graph contains a cycle (rejected)")

    # Check total estimated sim cost against hard budget
    est_sims = sum(wo.estimated_sim_runs for wo in plan.orders)
    if est_sims > max_sim_budget:
        errors.append(f"Plan estimated sim runs ({est_sims}) exceeds budget ({max_sim_budget})")

    # Check artifact satisfaction in topological order
    if not errors:
        produced = set(available_artifacts)
        for wid in topo:
            wo = by_id[wid]
            spec = TASK_CATALOGUE[wo.task]
            missing_needs = [n for n in spec["needs"] if n not in produced]
            if missing_needs:
                errors.append(f"Task '{wo.task}' missing prerequisite artifact(s): {missing_needs}")
            produced.update(spec["makes"])

    return len(errors) == 0, errors


def build_default_plan(
    study_id: str,
    *,
    has_history: bool,
    qc_complete: bool,
    max_sim_budget: int = 120,
    autonomy_level: str = "L2",
    version: int = 1,
    reason: str = "Deterministic rule-based engineering plan (LLM-independent)",
) -> Plan:
    """Build a guaranteed-valid DAG plan from live study state (works with LLM disabled)."""
    budget = Budget(sim_runs=max_sim_budget)
    orders: list[WorkOrder] = []

    def _mk(wid: str, task: str, obj: str, deps: list[str], needs_approval: bool = False) -> WorkOrder:
        spec = TASK_CATALOGUE[task]
        ikey = hashlib.sha256(f"{study_id}:{version}:{wid}:{task}".encode()).hexdigest()[:16]
        return WorkOrder(
            id=wid,
            study_id=study_id,
            task=task,
            agent=spec["agent"],
            objective=obj,
            depends_on=deps,
            estimated_sim_runs=int(spec["est_sims"]),
            needs_approval=needs_approval,
            budget=budget,
            idempotency_key=ikey,
        )

    orders.append(_mk("wo_qc", "qc_deck", "Audit uploaded deck, includes, and unit system", []))
    if not qc_complete:
        return Plan(
            version=version,
            study_id=study_id,
            planner_source="default_rules",
            reason="Blocked at QC — missing files or schema errors must be resolved first",
            autonomy_level=autonomy_level,  # type: ignore[arg-type]
            orders=orders,
            estimated_total_sims=0,
        )

    orders.append(_mk("wo_init", "init_qc", "Verify t=0 FOIP and shut-in equilibrium stability", ["wo_qc"]))

    # Skip sensitivity only when budget is critically tight (<25 runs)
    include_sens = max_sim_budget >= 25
    if include_sens:
        orders.append(_mk("wo_sens", "sensitivity", "Rank subsurface parameter influence via LHS+SRC", ["wo_init"]))

    base_deps = ["wo_init"]
    if has_history and include_sens and max_sim_budget >= 60:
        orders.append(_mk("wo_hm", "history_match", "Run multi-stream TSVD ES-MDA with blind hold-out", ["wo_sens"]))
        base_deps = ["wo_hm"]

    orders.append(_mk("wo_base", "base_forecast", "Run No-Further-Action base case forecast", base_deps))
    orders.append(_mk("wo_opt", "optimize_fdp", "Run surrogate-assisted FDP optimization + equal-budget random benchmark", ["wo_base"]))
    orders.append(
        _mk(
            "wo_econ",
            "uncertainty_econ",
            "Propagate posterior ensemble into P90/P50/P10 after-tax economics",
            ["wo_opt"],
            needs_approval=(autonomy_level == "L2"),
        )
    )
    orders.append(_mk("wo_verify", "verify_guardrails", "Run independent veto verifier across physics & economics", ["wo_econ"]))

    est_total = sum(o.estimated_sim_runs for o in orders)
    return Plan(
        version=version,
        study_id=study_id,
        planner_source="default_rules",
        reason=reason,
        autonomy_level=autonomy_level,  # type: ignore[arg-type]
        orders=orders,
        estimated_total_sims=est_total,
    )


def save_plan_version(study_dir: Path, plan: Plan) -> Path:
    study_dir.mkdir(parents=True, exist_ok=True)
    path = study_dir / f"plan_v{plan.version}.json"
    path.write_text(json.dumps(plan.model_dump(), indent=2), encoding="utf-8")
    return path
