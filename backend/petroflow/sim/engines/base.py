"""SimEngine Protocol + ProxyEngine, GithubActionsEngine & LocalDockerEngine (§5 Phase 2.1)."""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path
from typing import Any, Literal, Protocol

import httpx

EngineTier = Literal["screening_simulator", "simulator"]
JobState = Literal["queued", "running", "done", "failed"]


class SimEngine(Protocol):
    name: str
    tier: EngineTier

    def is_available(self) -> bool: ...
    def describe(self) -> dict[str, Any]: ...


class ProxyEngine:
    """Built-in SciPy 3D TPFA-IMPES 2-phase screening proxy (always available)."""

    name: str = "petroflow_screening_proxy"
    tier: EngineTier = "screening_simulator"

    def is_available(self) -> bool:
        return True

    def describe(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "tier": self.tier,
            "available": True,
            "label": "Screening Proxy (2-Phase TPFA-IMPES, Analytically Validated)",
        }


class LocalDockerEngine:
    """Runs OPM Flow locally via native `flow` binary or Docker (`openporousmedia/opmreleases`)."""

    name: str = "opm_local_docker"
    tier: EngineTier = "simulator"

    def __init__(self, image: str = "openporousmedia/opmreleases:latest") -> None:
        self.image = image

    def is_available(self) -> bool:
        return bool(shutil.which("flow") or shutil.which("docker"))

    def run_deck(self, deck_path: Path, output_dir: Path, timeout_s: int = 1800) -> dict[str, Any]:
        output_dir.mkdir(parents=True, exist_ok=True)
        native = shutil.which("flow")
        if native:
            cmd = [native, deck_path.name, f"--output-dir={output_dir}"]
            proc = subprocess.run(cmd, cwd=deck_path.parent, capture_output=True, text=True, timeout=timeout_s)
        elif shutil.which("docker"):
            cmd = [
                "docker", "run", "--rm", "--network=none", "--memory=4g",
                "-v", f"{deck_path.parent.resolve()}:/work", "-w", "/work",
                self.image, "flow", deck_path.name, f"--output-dir=/work/{output_dir.name}",
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout_s)
        else:
            raise RuntimeError("Neither native OPM `flow` nor `docker` is installed on this host.")
        return {
            "exit_code": proc.returncode,
            "stdout_tail": (proc.stdout or "")[-2500:],
            "stderr_tail": (proc.stderr or "")[-1500:],
            "tier": self.tier,
        }

    def describe(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "tier": self.tier,
            "available": self.is_available(),
            "native_flow": shutil.which("flow") is not None,
            "docker_cli": shutil.which("docker") is not None,
            "label": "OPM Flow (Local Native / Docker)",
        }


class GithubActionsEngine:
    """Dispatches full-physics OPM Flow runs via GitHub Actions `workflow_dispatch` (Phase 2.2b)."""

    name: str = "opm_github_actions"
    tier: EngineTier = "simulator"

    def __init__(self, repo: str | None = None, token: str | None = None) -> None:
        from petroflow.core.config import settings

        self.repo = (repo or settings.GH_ENGINE_REPO or os.environ.get("GH_ENGINE_REPO", "")).strip()
        self.token = (token or settings.GH_DISPATCH_TOKEN or os.environ.get("GH_DISPATCH_TOKEN", "")).strip()

    def is_available(self) -> bool:
        return bool(self.repo and self.token)

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        }

    def dispatch(
        self,
        *,
        study_id: str,
        run_id: str,
        case_variant: str = "base",
        case_path: str = "",
        deck_url: str = "",
        overrides_inc_b64: str = "",
        callback_url: str = "",
        callback_token: str = "",
        ref: str = "main",
    ) -> dict[str, Any]:
        if not self.is_available():
            raise RuntimeError(
                "GH_ENGINE_REPO and GH_DISPATCH_TOKEN env vars are required for GitHub Actions OPM dispatch."
            )
        r = httpx.post(
            f"https://api.github.com/repos/{self.repo}/actions/workflows/opm-run.yml/dispatches",
            headers=self._headers(),
            json={
                "ref": ref,
                "inputs": {
                    "study_id": study_id,
                    "run_id": run_id,
                    "case_variant": case_variant,
                    "case_path": case_path,
                    "deck_url": deck_url,
                    "overrides_inc_b64": overrides_inc_b64,
                    "callback_url": callback_url,
                    "callback_token": callback_token,
                },
            },
            timeout=25.0,
        )
        r.raise_for_status()
        return {
            "dispatched": True,
            "run_id": run_id,
            "study_id": study_id,
            "repo": self.repo,
            "tier": self.tier,
            "actions_url": f"https://github.com/{self.repo}/actions/workflows/opm-run.yml",
        }

    def get_run_status(self, run_id: str) -> dict[str, Any] | None:
        """Query GitHub Actions workflow runs for `opm-<run_id>`."""
        if not self.is_available():
            return None
        try:
            r = httpx.get(
                f"https://api.github.com/repos/{self.repo}/actions/workflows/opm-run.yml/runs",
                headers=self._headers(),
                params={"per_page": 12},
                timeout=15.0,
            )
            if r.status_code != 200:
                return None
            target = f"opm-{run_id}"
            for run in r.json().get("workflow_runs") or []:
                if run.get("name") == target or run.get("display_title") == target:
                    return {
                        "github_run_id": run.get("id"),
                        "status": run.get("status"),  # queued | in_progress | completed
                        "conclusion": run.get("conclusion"),  # success | failure | cancelled | None
                        "html_url": run.get("html_url"),
                        "updated_at": run.get("updated_at"),
                    }
        except Exception:
            return None
        return None

    def describe(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "tier": self.tier,
            "available": self.is_available(),
            "repo": self.repo or None,
            "label": "OPM Flow (GitHub Actions Runner)",
        }


def get_active_engine() -> dict[str, Any]:
    """Return inventory of available simulation engines."""
    engines = [ProxyEngine(), LocalDockerEngine(), GithubActionsEngine()]
    return {
        "default": "petroflow_screening_proxy",
        "opm_available": any(e.is_available() and e.tier == "simulator" for e in engines),
        "engines": [e.describe() for e in engines],
    }
