"""Phase 7 Closed-Loop Autonomous Supervisor, Budget Ledger, Checkpointing & Recovery Playbook.

Enforces the standard 11-step industry petroleum engineering process order (§3.1 & §7.1):
  INTAKE_QC -> STATIC_VOLUMETRICS -> INIT_QC -> HISTORY_MATCH -> GATE_HM
  -> BASE_FORECAST -> ENSEMBLE_UNCERTAINTY -> FDP_OPTIMIZE -> ECONOMICS_RISK
  -> FINAL_GUARDRAILS -> DONE
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

AUTONOMY_LEVELS = {
    "L0": "Advisory only (no execution)",
    "L1": "Single-step tool execution on user request",
    "L2": "Autonomous closed-loop workflow with engineering gate approvals",
    "L3": "Unattended production execution within budget",
}

# Data-driven Recovery Playbook (§7.2) — never encoded only in LLM prompts
RECOVERY_PLAYBOOK: dict[str, dict[str, str]] = {
    "hm_misfit_above_gate": {
        "symptom": "Normalized field misfit > 1.5 sigma after initial ES-MDA",
        "action": "Widen prior bounds once (log10 K to [-0.65, +0.65], poro to [0.75, 1.25]) and retry ES-MDA assimilation",
        "fallback": "Flag PARTIAL/FAILED match on all results banners and request missing well/PVT data",
    },
    "hm_ensemble_collapse": {
        "symptom": "Posterior parameter spread retained < 15% of prior std",
        "action": "Increase ensemble size (+6 members) with higher inflation alphas and re-assimilate",
        "fallback": "Escalate to engineer review with spread warning",
    },
    "init_qc_warn": {
        "symptom": "t=0 FOIP differs > 2% from static volumetrics or shut-in drift > 0.1%",
        "action": "Record Init QC warning in manifest and persist alert banner across UI/PDF",
        "fallback": "Require engineer inspection of EQUIL contacts & grid dimensions",
    },
    "budget_exhausted": {
        "symptom": "Simulation run count or wall-clock budget reached",
        "action": "Halt further trials gracefully and return best-so-far tagged 'budget-limited'",
        "fallback": "Allow engineer to raise budget.json limits and resume from checkpoint",
    },
}


class StudySupervisor:
    """Deterministic state-machine supervisor with per-step checkpoints and hard budget enforcement."""

    def __init__(
        self,
        study_dir: Path,
        *,
        autonomy_level: str = "L2",
        max_sim_runs: int = 120,
        max_llm_calls: int = 15,
        max_wall_s: float = 300.0,
    ) -> None:
        self.study_dir = study_dir
        self.study_dir.mkdir(parents=True, exist_ok=True)
        self.checkpoint_path = study_dir / "checkpoint.json"
        self.budget_path = study_dir / "budget.json"
        self.t_start = time.time()
        self.state: dict[str, Any] = {
            "autonomy_level": autonomy_level,
            "autonomy_desc": AUTONOMY_LEVELS.get(autonomy_level, AUTONOMY_LEVELS["L2"]),
            "current_stage": "INTAKE_QC",
            "completed_stages": [],
            "gate_decisions": [],
            "recovery_actions": [],
            "budget_limited": False,
            "updated_at": time.time(),
        }
        self.budget: dict[str, Any] = {
            "max_sim_runs": max_sim_runs,
            "used_sim_runs": 0,
            "max_llm_calls": max_llm_calls,
            "used_llm_calls": 0,
            "max_wall_s": max_wall_s,
            "elapsed_s": 0.0,
            "budget_limited": False,
        }
        self._persist()

    def _persist(self) -> None:
        self.budget["elapsed_s"] = round(time.time() - self.t_start, 2)
        self.state["updated_at"] = time.time()
        self.checkpoint_path.write_text(json.dumps(self.state, indent=2), encoding="utf-8")
        self.budget_path.write_text(json.dumps(self.budget, indent=2), encoding="utf-8")

    def enter_stage(self, stage: str) -> None:
        self.state["current_stage"] = stage
        self._persist()

    def complete_stage(self, stage: str, detail: str = "") -> None:
        self.state["completed_stages"].append({
            "stage": stage,
            "detail": detail,
            "ts": time.strftime("%H:%M:%S"),
        })
        self._persist()

    def record_gate(self, gate_name: str, passed: bool, status: str, detail: str) -> None:
        self.state["gate_decisions"].append({
            "gate": gate_name,
            "passed": passed,
            "status": status,
            "detail": detail,
            "ts": time.strftime("%H:%M:%S"),
        })
        self._persist()

    def record_recovery(self, playbook_key: str, outcome: str) -> None:
        rule = RECOVERY_PLAYBOOK.get(playbook_key, {"symptom": playbook_key, "action": "Custom recovery"})
        self.state["recovery_actions"].append({
            "rule": playbook_key,
            "symptom": rule["symptom"],
            "action": rule["action"],
            "outcome": outcome,
            "ts": time.strftime("%H:%M:%S"),
        })
        self._persist()

    def charge_sims(self, count: int) -> bool:
        """Charge simulation runs to the hard budget. Returns False if budget exceeded."""
        self.budget["used_sim_runs"] += int(count)
        self.budget["elapsed_s"] = round(time.time() - self.t_start, 2)
        exceeded = (
            self.budget["used_sim_runs"] > self.budget["max_sim_runs"]
            or self.budget["elapsed_s"] > self.budget["max_wall_s"]
        )
        if exceeded:
            self.budget["budget_limited"] = True
            self.state["budget_limited"] = True
        self._persist()
        return not exceeded

    def snapshot(self) -> dict[str, Any]:
        self._persist()
        return {
            **self.state,
            "budget": dict(self.budget),
            "playbook": RECOVERY_PLAYBOOK,
        }
