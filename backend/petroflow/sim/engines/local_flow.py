"""Single-Server OPM Flow Subprocess Engine with RSS Monitor & Poison-Deck Guard (§13.4 & §19).

Runs `flow --threads-per-process=1 --output-extra-convergence-info=none` inside a
single-slot concurrency gate (`heavy_lock`), continuously monitors child RSS memory,
kills cleanly before container OOM, and tracks poison decks (`blocked_oom`) so a
deck that exceeds container RAM cannot crash the server repeatedly.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import threading
import time
from pathlib import Path
from typing import Any

from petroflow.sim.engines.base import SimEngine
from petroflow.sim.engines.summarize import parse_opm_prt

# Global single-slot lock for heavy CPU/RAM simulation jobs (§13.3)
heavy_lock = threading.Lock()
_blocked_oom_hashes: set[str] = set()


def _read_proc_rss_mb(pid: int) -> float | None:
    """Read Linux /proc/<pid>/status VmRSS in MB (returns None on non-Linux hosts)."""
    status_path = Path(f"/proc/{pid}/status")
    if not status_path.exists():
        return None
    try:
        for line in status_path.read_text(encoding="utf-8", errors="ignore").splitlines():
            if line.startswith("VmRSS:"):
                parts = line.split()
                if len(parts) >= 2:
                    return float(parts[1]) / 1024.0
    except Exception:
        return None
    return None


def _deck_fingerprint(deck_path: Path) -> str:
    h = hashlib.sha256()
    if deck_path.exists():
        h.update(deck_path.read_bytes())
    return h.hexdigest()[:16]


class LocalOpmFlowEngine(SimEngine):
    """Single-server OPM Flow subprocess adapter with RAM/timeout guards and .PRT summary parsing."""

    name = "opm_flow_local"
    tier = "opm_flow_verified"

    def __init__(
        self,
        max_rss_mb: float | None = None,
        timeout_s: float | None = None,
    ) -> None:
        self.max_rss_mb = float(max_rss_mb or os.environ.get("MAX_SIM_RSS_MB", "420"))
        self.timeout_s = float(timeout_s or os.environ.get("OPM_TIMEOUT_S", "240"))

    def is_available(self) -> bool:
        return shutil.which("flow") is not None

    def run(
        self,
        deck_path: Path | None,
        grid: dict[str, Any],
        assumptions: dict[str, float],
        *,
        years: float = 8.0,
        extra_wells: list[dict[str, Any]] | None = None,
        bhp_scale_prod: float = 1.0,
        bhp_scale_inj: float = 1.0,
    ) -> dict[str, Any]:
        if not self.is_available():
            raise RuntimeError("OPM Flow binary `flow` is not installed on PATH.")
        if deck_path is None or not deck_path.exists():
            raise RuntimeError("LocalOpmFlowEngine requires an existing .DATA deck file.")

        fp = _deck_fingerprint(deck_path)
        if fp in _blocked_oom_hashes:
            raise MemoryError(f"Deck {deck_path.name} ({fp}) previously exceeded RAM limit ({self.max_rss_mb} MB) and is quarantined (`blocked_oom`).")

        acquired = heavy_lock.acquire(blocking=False)
        if not acquired:
            raise BlockingIOError("Heavy simulation slot is busy (HTTP 503 Retry-After: 5).")

        t0 = time.perf_counter()
        peak_rss_mb = 0.0
        out_dir = deck_path.parent / f"opm_out_{fp}"
        out_dir.mkdir(parents=True, exist_ok=True)
        cmd = [
            "flow",
            "--threads-per-process=1",
            "--output-extra-convergence-info=none",
            f"--output-dir={out_dir}",
            str(deck_path),
        ]

        try:
            proc = subprocess.Popen(
                cmd,
                cwd=str(deck_path.parent),
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            while proc.poll() is None:
                rss = _read_proc_rss_mb(proc.pid)
                if rss is not None:
                    peak_rss_mb = max(peak_rss_mb, rss)
                    if rss > self.max_rss_mb:
                        proc.kill()
                        _blocked_oom_hashes.add(fp)
                        raise MemoryError(
                            f"OPM Flow killed at {rss:.1f} MB RSS (> {self.max_rss_mb:.0f} MB limit); deck marked blocked_oom."
                        )
                if (time.perf_counter() - t0) > self.timeout_s:
                    proc.kill()
                    raise TimeoutError(f"OPM Flow timed out after {self.timeout_s:.0f}s.")
                time.sleep(0.25)

            stdout, stderr = proc.communicate(timeout=5)
            elapsed = round(time.perf_counter() - t0, 2)
            prt_path = out_dir / f"{deck_path.stem}.PRT"
            prt_diag = parse_opm_prt(prt_path)
            if proc.returncode != 0 or not prt_diag["converged"]:
                raise RuntimeError(
                    f"OPM Flow exited with code {proc.returncode}: {prt_diag['errors'] or stderr[:300]}"
                )
            return {
                "solver_tier": self.tier,
                "solver_name": "OPM Flow (Local Single-Server Verified)",
                "deck_sha16": fp,
                "elapsed_s": elapsed,
                "peak_rss_mb": round(peak_rss_mb, 1),
                "output_dir": str(out_dir),
                "prt_diagnostics": prt_diag,
                "stdout_tail": stdout[-500:] if stdout else "",
            }
        finally:
            heavy_lock.release()
