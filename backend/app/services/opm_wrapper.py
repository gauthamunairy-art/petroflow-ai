from __future__ import annotations

import hashlib
import json
import os
import shutil
import signal
import subprocess
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable

from app.config import settings
from app.models import SimulationRunStatus

ALLOWED_DECK_SUFFIXES = {
    ".DATA",
    ".INC",
    ".GRDECL",
    ".EGRID",
    ".INIT",
    ".UNRST",
    ".SMSPEC",
    ".UNSMRY",
}


class OPMError(RuntimeError):
    pass


@dataclass(frozen=True)
class RunResult:
    status: SimulationRunStatus
    returncode: int | None
    stdout: str
    stderr: str
    case_root: str
    summary_path: str | None
    runtime_seconds: float
    warnings: list[str] = field(default_factory=list)
    error: str | None = None


@dataclass(frozen=True)
class SummaryResult:
    values: dict[str, float | None]
    units: dict[str, str]
    end_day: float | None
    available_vectors: list[str]


def file_sha256(path: str | Path) -> str:
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def deck_family_sha256(root: str | Path) -> str:
    root_path = Path(root).resolve()
    digest = hashlib.sha256()
    files = sorted(
        path
        for path in root_path.rglob("*")
        if path.is_file() and path.suffix.upper() in ALLOWED_DECK_SUFFIXES
    )
    for path in files:
        digest.update(path.relative_to(root_path).as_posix().encode("utf-8"))
        digest.update(file_sha256(path).encode("ascii"))
    return digest.hexdigest()


def simulator_command(deck_path: Path) -> list[str]:
    configured = settings.OPM_FLOW_BIN.strip()
    if configured.lower() == "python":
        return [sys.executable, "-m", "app.services.opm_worker", str(deck_path)]

    executable = shutil.which(configured)
    if executable:
        return [executable, str(deck_path)]

    raise OPMError(
        "OPM Flow is unavailable. Install backend[sim] on Linux x86-64, "
        "or set OPM_FLOW_BIN to a valid Flow executable."
    )


def is_available() -> bool:
    configured = settings.OPM_FLOW_BIN.strip()
    if configured.lower() == "python":
        try:
            probe = subprocess.run(
                [
                    sys.executable,
                    "-c",
                    "from opm.simulators import BlackOilSimulator; from resdata.summary import Summary",
                ],
                capture_output=True,
                text=True,
                timeout=30,
                check=False,
            )
            return probe.returncode == 0
        except Exception:
            return False

    return shutil.which(configured) is not None


def prepare_run_case(source_deck: str | Path, run_dir: str | Path) -> Path:
    source_deck = Path(source_deck).resolve()
    if not source_deck.is_file():
        raise OPMError(f"deck not found: {source_deck}")
    if source_deck.suffix.upper() != ".DATA":
        raise OPMError(f"main deck must be a .DATA file: {source_deck.name}")

    run_dir = Path(run_dir).resolve()
    case_dir = run_dir / "case"
    case_dir.mkdir(parents=True, exist_ok=True)
    source_root = source_deck.parent.resolve()

    for source in source_root.rglob("*"):
        relative = source.relative_to(source_root)
        if source.is_symlink():
            raise OPMError(f"symlink rejected in deck package: {relative}")

        target = (case_dir / relative).resolve()
        if case_dir.resolve() not in target.parents and target != case_dir.resolve():
            raise OPMError(f"path escaped run directory: {relative}")

        if source.is_dir():
            target.mkdir(parents=True, exist_ok=True)
        elif source.is_file():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)

    copied_deck = case_dir / source_deck.name
    if not copied_deck.is_file():
        raise OPMError("deck copy failed")
    return copied_deck


def run_flow(
    deck_path: str | Path,
    *,
    cwd: str | Path,
    timeout_seconds: int | None = None,
) -> RunResult:
    deck_path = Path(deck_path).resolve()
    run_dir = Path(cwd).resolve()
    run_dir.mkdir(parents=True, exist_ok=True)

    command = simulator_command(deck_path)
    environment = {
        **os.environ,
        "OMP_NUM_THREADS": str(settings.OPM_THREADS_PER_RUN),
        "OPENBLAS_NUM_THREADS": "1",
        "MKL_NUM_THREADS": "1",
        "OMP_WAIT_POLICY": "PASSIVE",
    }

    started = time.monotonic()
    process = subprocess.Popen(
        command,
        cwd=run_dir,
        env=environment,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        start_new_session=True,
    )

    try:
        stdout, stderr = process.communicate(
            timeout=timeout_seconds or settings.OPM_FLOW_TIMEOUT_SECONDS
        )
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGTERM)
        try:
            stdout, stderr = process.communicate(timeout=10)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            stdout, stderr = process.communicate()

        return RunResult(
            status=SimulationRunStatus.TIMEOUT,
            returncode=None,
            stdout=stdout,
            stderr=stderr,
            case_root=str(deck_path.with_suffix("")),
            summary_path=None,
            runtime_seconds=time.monotonic() - started,
            error="OPM Flow exceeded its wall-clock timeout.",
        )

    runtime = time.monotonic() - started
    case_root = deck_path.with_suffix("")
    smspec = case_root.with_suffix(".SMSPEC")
    unsmry = case_root.with_suffix(".UNSMRY")
    warnings = extract_warnings(stdout + "\n" + stderr)

    if process.returncode != 0:
        status = (
            SimulationRunStatus.FAILED_CONVERGENCE
            if "CONVERGEN" in (stdout + stderr).upper()
            else SimulationRunStatus.FAILED_INPUT
        )
        return RunResult(
            status=status,
            returncode=process.returncode,
            stdout=stdout,
            stderr=stderr,
            case_root=str(case_root),
            summary_path=None,
            runtime_seconds=runtime,
            warnings=warnings,
            error=tail(stderr or stdout),
        )

    if not smspec.exists() or not unsmry.exists():
        return RunResult(
            status=SimulationRunStatus.FAILED_INPUT,
            returncode=process.returncode,
            stdout=stdout,
            stderr=stderr,
            case_root=str(case_root),
            summary_path=None,
            runtime_seconds=runtime,
            warnings=warnings,
            error="OPM exited successfully but did not produce SMSPEC and UNSMRY files.",
        )

    return RunResult(
        status=SimulationRunStatus.SUCCEEDED,
        returncode=process.returncode,
        stdout=stdout,
        stderr=stderr,
        case_root=str(case_root),
        summary_path=str(unsmry),
        runtime_seconds=runtime,
        warnings=warnings,
    )


def read_summary(case_root: str | Path) -> SummaryResult:
    try:
        from resdata.summary import Summary
    except ImportError as exc:
        raise OPMError("resdata is not installed; install backend[sim].") from exc

    root = Path(case_root).resolve()
    summary = Summary(str(root))
    available = sorted(str(key) for key in summary.keys())
    days = summary.days
    end_day = float(days[-1]) if len(days) else None

    values: dict[str, float | None] = {
        "final_oil_rate": last(summary, "FOPR"),
        "final_water_cut": last(summary, "FWCT"),
        "cumulative_oil": last(summary, "FOPT"),
        "field_gor": last(summary, "FGOR"),
        "avg_bottom_hole_pressure": average_matching(summary, ("WBHP:",)),
    }

    return SummaryResult(
        values=values,
        units={
            "final_oil_rate": unit_or(summary, "FOPR", "stb/d"),
            "final_water_cut": unit_or(summary, "FWCT", "fraction"),
            "cumulative_oil": unit_or(summary, "FOPT", "stb"),
            "field_gor": unit_or(summary, "FGOR", "Mscf/stb"),
            "avg_bottom_hole_pressure": "psia",
        },
        end_day=end_day,
        available_vectors=available,
    )


def write_run_manifest(
    path: str | Path,
    *,
    source_deck: Path,
    run_result: RunResult,
    parameters: dict[str, float],
) -> None:
    manifest = {
        "source_deck": source_deck.name,
        "input_hash": deck_family_sha256(source_deck.parent),
        "parameters": parameters,
        "status": run_result.status.value,
        "returncode": run_result.returncode,
        "runtime_seconds": run_result.runtime_seconds,
        "warnings": run_result.warnings,
        "error": run_result.error,
    }
    Path(path).write_text(json.dumps(manifest, indent=2), encoding="utf-8")


def last(summary: object, key: str) -> float | None:
    try:
        vector = summary.numpy_vector(key)
        return float(vector[-1]) if len(vector) else None
    except Exception:
        return None


def unit_or(summary: object, key: str, fallback: str) -> str:
    try:
        return str(summary.unit(key))
    except Exception:
        return fallback


def average_matching(summary: object, prefixes: Iterable[str]) -> float | None:
    matches = [
        str(key)
        for key in summary.keys()
        if any(str(key).upper().startswith(prefix) for prefix in prefixes)
    ]
    values: list[float] = []
    for key in matches:
        value = last(summary, key)
        if value is not None:
            values.append(value)
    return sum(values) / len(values) if values else None


def extract_warnings(text: str) -> list[str]:
    output: list[str] = []
    for line in text.splitlines():
        upper = line.upper()
        if "WARNING" in upper or "TIME STEP" in upper or "MATERIAL BALANCE" in upper:
            output.append(line.strip())
    return output[-100:]


def tail(text: str, length: int = 4000) -> str:
    cleaned = text.strip()
    return cleaned[-length:] if cleaned else "OPM Flow failed without an error message."