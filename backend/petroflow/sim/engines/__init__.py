"""Pluggable Simulation Engine Interface (§5 Phase 2.1, Phase 1–2 & Addendum §13)."""

from petroflow.sim.engines.base import (
    GithubActionsEngine,
    LocalDockerEngine,
    ProxyEngine,
    SimEngine,
    get_active_engine,
)
from petroflow.sim.engines.cache import OpmRunCache, compute_run_cache_key
from petroflow.sim.engines.local_flow import LocalOpmFlowEngine, heavy_lock
from petroflow.sim.engines.overrides import (
    Completion,
    InjectorControl,
    NewWell,
    ProducerControl,
    SchedulePatch,
    insert_include_directive,
    write_perm_poro_overrides,
    write_tuning_override,
)
from petroflow.sim.engines.summarize import parse_opm_prt

__all__ = [
    "SimEngine",
    "ProxyEngine",
    "GithubActionsEngine",
    "LocalDockerEngine",
    "LocalOpmFlowEngine",
    "OpmRunCache",
    "compute_run_cache_key",
    "NewWell",
    "Completion",
    "ProducerControl",
    "InjectorControl",
    "SchedulePatch",
    "write_perm_poro_overrides",
    "write_tuning_override",
    "insert_include_directive",
    "heavy_lock",
    "parse_opm_prt",
    "get_active_engine",
]
