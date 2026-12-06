"""Phase 6.1 & §16.4: Typed Agent Contracts (WorkOrder, AgentResult, Plan, Budget, DoctorReport)."""

from __future__ import annotations

import time
from typing import Any, Literal

from pydantic import BaseModel, Field

AgentKind = Literal[
    "qc",
    "pvt_scal",
    "sensitivity",
    "history_match",
    "surrogate",
    "optimizer",
    "economics",
    "risk",
    "verifier",
    "reporter",
    "run_doctor",
]


class ArtifactRef(BaseModel):
    artifact_id: str
    kind: str
    sha256: str
    created_at: float = Field(default_factory=time.time)


class Budget(BaseModel):
    opm_runs: int = Field(default=0, ge=0)
    sim_runs: int = Field(default=60, ge=0)
    cpu_seconds: float = Field(default=300.0, ge=0.0)
    llm_calls: int = Field(default=15, ge=0)
    wall_s: float = Field(default=300.0, ge=1.0)


class CheckSpec(BaseModel):
    name: str
    metric: str
    operator: Literal["<=", ">=", "==", "<", ">", "bool_true"]
    threshold: float | bool


class CheckResult(BaseModel):
    name: str
    passed: bool
    value: Any = None
    threshold: Any = None
    detail: str = ""
    veto: bool = True


class WorkOrder(BaseModel):
    id: str
    study_id: str
    task: str
    agent: AgentKind
    objective: str
    inputs: list[ArtifactRef] = Field(default_factory=list)
    allowed_tools: list[str] = Field(default_factory=list)
    depends_on: list[str] = Field(default_factory=list)
    estimated_sim_runs: int = Field(default=1, ge=0)
    needs_approval: bool = False
    budget: Budget = Field(default_factory=Budget)
    acceptance: list[CheckSpec] = Field(default_factory=list)
    idempotency_key: str = ""


class AgentResult(BaseModel):
    work_order_id: str
    agent: AgentKind
    status: Literal["succeeded", "failed", "blocked", "needs_approval"]
    outputs: list[ArtifactRef] = Field(default_factory=list)
    checks: list[CheckResult] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    narrative: str = ""
    elapsed_s: float = 0.0


class Plan(BaseModel):
    version: int = 1
    study_id: str
    planner_source: Literal["default_rules", "llm_validated"] = "default_rules"
    reason: str = "Initial study execution plan"
    autonomy_level: Literal["L0", "L1", "L2", "L3"] = "L2"
    orders: list[WorkOrder] = Field(default_factory=list)
    estimated_total_sims: int = 0
    created_at: float = Field(default_factory=time.time)


class DoctorReport(BaseModel):
    study_id: str
    run_id: str
    failure_class: Literal[
        "none",
        "input_missing_file",
        "input_keyword",
        "diverged_near_well",
        "dt_collapse_after_event",
        "mass_balance",
        "bad_numbers",
        "timeout",
        "unknown",
    ]
    action: str
    proposed_include_inc: str | None = None
    max_retries: int = 0
    retry_allowed: bool = False
    evidence: dict[str, Any] = Field(default_factory=dict)
    created_at: float = Field(default_factory=time.time)
