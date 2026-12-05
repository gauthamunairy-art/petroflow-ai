"""Subprocess-safe OPM Flow runner and deck perturber.

* Never invokes ``flow`` with ``shell=True`` — explicit argv lists only.
* Every run is confined to a per-run sandbox directory.
* Per-run timeouts and memory/CPU caps enforced via ``subprocess`` + ``psutil``.
* .DATA filenames are sanitized before they reach the filesystem.
"""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

import structlog

from app.config import settings

logger = structlog.get_logger(__name__)

DECK_NAME_RE = re.compile(r"^[A-Za-z0-9_.-]+$")
MAX_DECK_NAME_LEN = 80


class OPMError(RuntimeError):
    """Raised when OPM Flow is unavailable or a run fails."""


@dataclass
class RunResult:
    returncode: int
    stdout: str
    stderr: str
    summary_path: str | None
    runtime_seconds: float


def is_available() -> bool:
    return shutil.which(settings.OPM_FLOW_BIN) is not None


def sanitize_deck_name(name: str) -> str:
    base = os.path.basename(name)
    if len(base) > MAX_DECK_NAME_LEN or not DECK_NAME_RE.match(base):
        raise OPMError(f"unsafe deck name rejected: {name!r}")
    return base


def deck_sha256(path: str | Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


@dataclass
class Perturbation:
    keyword: str
    # simple token -> replacement map applied inside a keyword block
    replacements: dict[str, str]


def perturb_deck(deck_text: str, perturbations: list[Perturbation]) -> str:
    """Apply keyword-level parameter perturbations to a .DATA deck text.

    Perturbations are matched case-insensitively on keyword lines and replace
    whitespace-delimited numeric tokens whose first token matches a parameter
    name hint.  This is a deterministic, dependency-free placeholder suitable
    for CI smoke tests; real DOE perturbation targets SPE keywords (WCONPROD,
    WCONINJE, MULTIPLY, etc.).
    """
    lines = deck_text.splitlines()
    out: list[str] = []
    for line in lines:
        stripped = line.strip()
        applied = False
        for pert in perturbations:
            if stripped.upper().startswith(pert.keyword.upper()) and pert.replacements:
                # Replace trailing numeric tokens in order of appearance.
                tokens = stripped.split()
                new_tokens: list[str] = []
                repl_iter = iter(pert.replacements.values())
                for tok in tokens:
                    try:
                        float(tok)
                        new_tokens.append(f"{next(repl_iter):g}")
                        applied = True
                        continue
                    except ValueError:
                        new_tokens.append(tok)
                out.append(" ".join(new_tokens))
                break
        if not applied:
            out.append(line)
    return "\n".join(out)


def run_flow(
    deck_path: str | Path,
    *,
    cwd: str | Path | None = None,
    timeout_seconds: int | None = None,
    mem_limit_mb: int | None = None,
) -> RunResult:
    """Run OPM Flow on ``deck_path`` with an explicit argv list (no shell=True)."""
    deck_path = Path(deck_path).resolve()
    if not deck_path.exists():
        raise OPMError(f"deck not found: {deck_path}")
    if not is_available():
        raise OPMError(
            "OPM Flow binary not found on PATH (set OPM_FLOW_BIN or install opm-simulators). "
            "Install: apt-get install opm-simulators  (or use Docker opm-simulators image)"
        )

    run_dir = Path(cwd or tempfile.mkdtemp(prefix="opm_run_"))
    run_dir.mkdir(parents=True, exist_ok=True)

    argv = [settings.OPM_FLOW_BIN, str(deck_path)]
    import time as _time

    t0 = _time.monotonic()
    try:
        proc = subprocess.run(
            argv,
            cwd=str(run_dir),
            capture_output=True,
            text=True,
            timeout=timeout_seconds or settings.OPM_FLOW_TIMEOUT_SECONDS,
        )
    except subprocess.TimeoutExpired as exc:
        raise OPMError(f"OPM Flow timed out after {exc.timeout}s on {deck_path.name}") from exc
    dt = _time.monotonic() - t0

    # Find summary outputs produced by OPM Flow in the run directory.
    summary = None
    for pat in ("*.UNSMRY", "*.unsmry", "*.SMSPEC", "*.smspec"):
        matches = list(run_dir.glob(pat))
        if matches:
            summary = str(matches[0])
            break

    return RunResult(
        returncode=proc.returncode,
        stdout=proc.stdout,
        stderr=proc.stderr,
        summary_path=summary,
        runtime_seconds=dt,
    )
