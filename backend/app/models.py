from __future__ import annotations

from enum import Enum
from typing import Any, Self
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field


class UnitSystem(str, Enum):
    METRIC = "METRIC"
    FIELD = "FIELD"
    LAB = "LAB"
    UNKNOWN = "UNKNOWN"


class StudyStatus(str, Enum):
    INTAKE = "INTAKE"
    AUDIT = "AUDIT"
    AWAITING_GAPS = "AWAITING_GAPS"
    SUBSURFACE_SCREENING = "SUBSURFACE_SCREENING"
    SUBSURFACE_COMPLETE = "SUBSURFACE_COMPLETE"
    WELL_PLANNING = "WELL_PLANNING"
    WELL_PLAN_COMPLETE = "WELL_PLAN_COMPLETE"
    DOE_SAMPLING = "DOE_SAMPLING"
    SURROGATE_TRAINING = "SURROGATE_TRAINING"
    OPTIMIZATION = "OPTIMIZATION"
    PHYSICS_VALIDATION = "PHYSICS_VALIDATION"
    REPORTING = "REPORTING"
    COMPLETED = "COMPLETED"
    BLOCKED = "BLOCKED"
    CANCELLED = "CANCELLED"
    FAILED = "FAILED"


class DeckKeyword(str, Enum):
    RUNSPEC = "RUNSPEC"
    GRID = "GRID"
    EDIT = "EDIT"
    PROPS = "PROPS"
    REGIONS = "REGIONS"
    SOLUTION = "SOLUTION"
    SCHEDULE = "SCHEDULE"

    @classmethod
    def required(cls) -> list["DeckKeyword"]:
        return [cls.RUNSPEC, cls.GRID, cls.PROPS, cls.SOLUTION, cls.SCHEDULE]


class ValueSource(str, Enum):
    MEASURED = "measured"
    USER_INPUT = "user_input"
    ASSUMPTION = "assumption"
    CORRELATION = "correlation"
    ANALYTIC_MODEL = "analytic_model"
    SIMULATOR = "simulator"
    SURROGATE = "surrogate"
    LLM_EXTRACTED = "llm_extracted"


class SimulationRunStatus(str, Enum):
    SUCCEEDED = "succeeded"
    FAILED_INPUT = "failed_input"
    FAILED_CONVERGENCE = "failed_convergence"
    TIMEOUT = "timeout"
    CANCELLED = "cancelled"


class Provenance(BaseModel):
    source: ValueSource
    method: str
    version: str = ""
    input_hashes: dict[str, str] = Field(default_factory=dict)


class AuditReport(BaseModel):
    model_config = ConfigDict(frozen=True)

    study_id: str
    is_complete: bool
    unit_system: UnitSystem = UnitSystem.UNKNOWN
    missing_files: list[str] = Field(default_factory=list)
    found_files: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    extracted_constraints: dict[str, Any] = Field(default_factory=dict)
    economics_defaults_used: dict[str, Any] = Field(default_factory=dict)
    deck_sha256: str = ""

    @property
    def gaps(self) -> list[str]:
        return list(self.missing_files)


class WellControl(BaseModel):
    name: str
    i: int | None = None
    j: int | None = None
    kh: float | None = None
    skin: float | None = None
    rate: float | None = None
    bhp: float | None = None


class DoERun(BaseModel):
    run_id: str
    seed: int
    parameters: dict[str, float] = Field(default_factory=dict)
    deck_path: str = ""
    status: SimulationRunStatus = SimulationRunStatus.FAILED_INPUT
    converged: bool = False
    time_series_path: str = ""
    final_oil_rate: float | None = None
    final_water_cut: float | None = None
    avg_bottom_hole_pressure: float | None = None
    cumulative_oil: float | None = None
    end_day: float | None = None
    runtime_seconds: float | None = None
    warnings: list[str] = Field(default_factory=list)
    error: str | None = None
    units: dict[str, str] = Field(
        default_factory=lambda: {
            "final_oil_rate": "stb/d",
            "final_water_cut": "fraction",
            "avg_bottom_hole_pressure": "psia",
            "cumulative_oil": "stb",
            "end_day": "day",
        }
    )
    provenance: Provenance | None = None


class SurrogateMetrics(BaseModel):
    r2: dict[str, float] = Field(default_factory=dict)
    rmse: dict[str, float] = Field(default_factory=dict)
    rel_l2: dict[str, float] = Field(default_factory=dict)
    held_out_runs: int = 0


class OptimizationTrial(BaseModel):
    trial_id: int
    parameters: dict[str, float]
    npv: float
    recovery_factor: float
    water_cut: float
    avg_bhp: float
    constraints_ok: bool


class OptimizationResult(BaseModel):
    study_name: str
    n_trials: int
    best_parameters: dict[str, float] = Field(default_factory=dict)
    best_npv: float = 0.0
    best_recovery_factor: float = 0.0
    trials: list[OptimizationTrial] = Field(default_factory=list)
    p10_npv: float = 0.0
    p50_npv: float = 0.0
    p90_npv: float = 0.0
    tornado: list[dict[str, Any]] = Field(default_factory=list)
    top3: list[dict[str, Any]] = Field(default_factory=list)


class CriticReport(BaseModel):
    passed: bool = False
    violations: list[str] = Field(default_factory=list)
    drift_detected: bool = False
    resample_recommended: bool = False
    max_surrogate_error_percent: float | None = None


class StudyManifest(BaseModel):
    study_id: str
    status: StudyStatus
    random_seeds: dict[str, int] = Field(default_factory=dict)
    opm_flow_version: str | None = None
    deck_sha256: str = ""
    surrogate_metrics: SurrogateMetrics = Field(default_factory=SurrogateMetrics)
    economics: dict[str, Any] = Field(default_factory=dict)
    nim_traces: list[dict[str, Any]] = Field(default_factory=list)
    artifacts: list[str] = Field(default_factory=list)


class StudyState(BaseModel):
    study_id: str = Field(default_factory=lambda: uuid4().hex)
    status: StudyStatus = StudyStatus.INTAKE
    upload_path: str = ""
    audit_report: AuditReport | None = None
    missing_files: list[str] = Field(default_factory=list)
    doe_runs: list[DoERun] = Field(default_factory=list)
    subsurface_report: dict[str, Any] = Field(default_factory=dict)
    well_plan: dict[str, Any] = Field(default_factory=dict)
    surrogate_path: str = ""
    surrogate_metrics: SurrogateMetrics = Field(default_factory=SurrogateMetrics)
    optimization_result: OptimizationResult | None = None
    top3: list[dict[str, Any]] = Field(default_factory=list)
    validation: CriticReport | None = None
    report: dict[str, Any] = Field(default_factory=dict)
    nim_traces: list[dict[str, Any]] = Field(default_factory=list)
    manifest: StudyManifest | None = None
    error: str | None = None
    resample_count: int = 0

    def advance(self, new_status: StudyStatus) -> Self:
        self.status = new_status
        return self

    def add_trace(self, agent: str, prompt_hash: str, cached: bool, reasoning: str | None) -> None:
        self.nim_traces.append(
            {
                "agent": agent,
                "prompt_hash": prompt_hash,
                "cached": cached,
                "reasoning": reasoning,
            }
        )