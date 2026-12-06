"""Autonomous OPM Flow Eligibility Assessor & Unified Dispatcher.

Determines from uploaded study data whether OPM Flow C++ can and should run,
dispatches via local native `flow`, cached local Docker `openporousmedia/opmreleases`,
or the Free GitHub Actions OPM runner (`opm-run.yml`), and explains clearly why
OPM was run or skipped.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import shutil
import subprocess
import time
import uuid
from pathlib import Path
from typing import Any

from petroflow.core.config import settings
from petroflow.core.store import store
from petroflow.reports.exporter import generate_schedule_patch
from petroflow.sim.engines.base import GithubActionsEngine


def opm_hmac(purpose: str, study_id: str, run_id: str) -> str:
    msg = f"{purpose}:{study_id}:{run_id}".encode("utf-8")
    return hmac.new(settings.opm_signing_key, msg, hashlib.sha256).hexdigest()


def infer_bundled_case_path(study: dict[str, Any]) -> str:
    """Return repo dataset path for bundled benchmarks (allows GitHub Actions dispatch even from localhost)."""
    names = " ".join(f.get("rel_path", "") for f in (study.get("files") or [])).upper()
    if "SPE1CASE1" in names:
        return "datasets/opm/spe1/SPE1CASE1.DATA"
    if "SPE9" in names:
        return "datasets/opm/spe9/SPE9_CP.DATA"
    if "NORNE_ATW2013" in names:
        return "datasets/opm/norne/NORNE_ATW2013.DATA"
    return ""


def _has_cached_opm_docker_image() -> bool:
    """Fast (<=2s) check whether Docker daemon is up AND OPM image is already pulled locally."""
    if not shutil.which("docker"):
        return False
    try:
        r = subprocess.run(
            ["docker", "image", "inspect", settings.OPM_DOCKER_IMAGE],
            capture_output=True,
            text=True,
            timeout=2.0,
        )
        return r.returncode == 0
    except Exception:
        return False


def _find_study_deck_path(study: dict[str, Any]) -> Path | None:
    study_dir = settings.studies_dir / str(study["id"]) / "files"
    if not study_dir.exists():
        return None
    for f in study.get("files") or []:
        rel = str(f.get("rel_path") or "")
        if rel.upper().endswith(".DATA"):
            cand = study_dir / rel
            if cand.exists():
                return cand
    found = sorted(study_dir.rglob("*.DATA")) + sorted(study_dir.rglob("*.data"))
    return found[0] if found else None


def assess_opm_eligibility(
    study: dict[str, Any],
    ingested: dict[str, Any] | None = None,
    *,
    public_base_override: str = "",
) -> dict[str, Any]:
    """Evaluate uploaded data + available compute to decide whether OPM Flow should run."""
    data_kind = str(study.get("data_kind") or "")
    qc = study.get("qc") or {}
    deck_meta = (ingested or {}).get("deck") or {}
    deck_file = (qc.get("detected") or {}).get("deck_file") or deck_meta.get("deck_file")
    missing_inc = qc.get("missing_files") or []
    is_complete = bool(qc.get("is_complete", False))
    sections = qc.get("sections") or deck_meta.get("sections") or {}

    reasons_for: list[str] = []
    reasons_against: list[str] = []

    has_deck = data_kind in ("eclipse_deck", "hybrid_deck_and_production") and bool(deck_file)
    if has_deck:
        reasons_for.append(
            f"Uploaded data includes ECLIPSE/OPM deck `{deck_file}` (data_kind={data_kind})."
        )
    else:
        reasons_against.append(
            f"No ECLIPSE/OPM `.DATA` simulation deck present in uploaded files (detected `{data_kind or 'tabular/logs'}`). "
            "OPM Flow requires a complete `.DATA` deck with RUNSPEC, GRID, PROPS, and SCHEDULE sections."
        )

    if has_deck and missing_inc:
        names = ", ".join(str(m.get("filename", "")) for m in missing_inc[:5])
        reasons_against.append(
            f"Missing {len(missing_inc)} required INCLUDE file(s): {names}. Upload missing files before OPM execution."
        )
    elif has_deck and not is_complete:
        reasons_against.append(
            f"Deck QC is incomplete ({qc.get('error_count', 0)} error(s)); resolve QC errors before OPM execution."
        )

    if has_deck and sections:
        missing_secs = [s for s in ("RUNSPEC", "GRID", "SCHEDULE") if not sections.get(s)]
        if missing_secs:
            reasons_against.append(
                f"Deck `{deck_file}` is missing required OPM section(s): {', '.join(missing_secs)}."
            )
        else:
            reasons_for.append("Verified required OPM deck sections: RUNSPEC, GRID, PROPS/SOLUTION, SCHEDULE.")

    eligible = has_deck and len(reasons_against) == 0

    # Determine available OPM runner backend
    runner_mode = "none"
    runner_detail = ""
    public_base = (public_base_override or settings.PUBLIC_API_BASE_URL or "").rstrip("/")
    is_public = bool(public_base) and not any(h in public_base for h in ("localhost", "127.0.0.1"))
    bundled_case = infer_bundled_case_path(study)
    gh_eng = GithubActionsEngine()

    if eligible:
        if shutil.which("flow"):
            runner_mode = "local_native"
            runner_detail = "Native OPM `flow` binary detected on host PATH."
        elif gh_eng.is_available() and (is_public or bundled_case):
            runner_mode = "github_actions"
            runner_detail = f"Free GitHub Actions OPM runner (`{gh_eng.repo}` · `opm-run.yml`) configured and reachable."
        elif _has_cached_opm_docker_image():
            runner_mode = "local_docker"
            runner_detail = f"Local Docker OPM image `{settings.OPM_DOCKER_IMAGE}` detected."
        else:
            runner_mode = "none"
            if not gh_eng.is_available():
                if settings.is_production:
                    runner_detail = (
                        "Deck is OPM-ready, but `GH_DISPATCH_TOKEN` (GitHub PAT with Actions Read/Write) "
                        "is not set in Render Environment Variables yet."
                    )
                else:
                    runner_detail = (
                        "Deck is OPM-ready, but running locally without native `flow`, cached Docker OPM image "
                        f"(`{settings.OPM_DOCKER_IMAGE}`), or `GH_DISPATCH_TOKEN` in `backend/.env`."
                    )
            else:
                runner_detail = (
                    "Deck is a custom uploaded `.DATA` file running on localhost without `PUBLIC_API_BASE_URL`, "
                    "so GitHub Actions cannot download the deck from `localhost`. Run on Render/Vercel or set `PUBLIC_API_BASE_URL`."
                )

    return {
        "eligible": eligible,
        "deck_file": deck_file,
        "runner_mode": runner_mode,
        "can_auto_run": eligible and runner_mode != "none",
        "runner_detail": runner_detail,
        "reasons_for": reasons_for,
        "reasons_against": reasons_against,
    }


def dispatch_opm_for_study(
    study: dict[str, Any],
    *,
    case_variant: str = "base",
    public_base_override: str = "",
    triggered_by: str = "autonomous_agent",
    force: bool = False,
) -> dict[str, Any]:
    """Dispatch OPM Flow for an eligible study (used by both autonomous pipeline and manual /opm-run)."""
    study_id = str(study["id"])
    check = assess_opm_eligibility(study, public_base_override=public_base_override)
    if not check["eligible"]:
        return {
            "dispatched": False,
            "skipped": True,
            "reason": " ".join(check["reasons_against"]) or "Study is not eligible for OPM Flow.",
            "eligibility": check,
        }

    # Deduplication guard so automatic runs never spam duplicate GitHub Actions jobs
    existing_job = ((study.get("results") or {}).get("opm_job") or {})
    if (
        not force
        and existing_job.get("case_variant", "base") == case_variant
        and existing_job.get("status") in ("DISPATCHED", "QUEUED", "IN_PROGRESS", "COMPLETED")
    ):
        return {
            "dispatched": False,
            "already_exists": True,
            "reason": f"OPM Flow ({case_variant}) already {existing_job.get('status')} (run {existing_job.get('run_id')}).",
            "opm_job": existing_job,
            "eligibility": check,
        }

    if check["runner_mode"] == "none":
        return {
            "dispatched": False,
            "not_configured": True,
            "reason": check["runner_detail"],
            "eligibility": check,
        }

    run_id = f"opm_{uuid.uuid4().hex[:10]}"

    if check["runner_mode"] == "github_actions":
        eng = GithubActionsEngine()
        public_base = (public_base_override or settings.PUBLIC_API_BASE_URL or "").rstrip("/")
        is_public = bool(public_base) and not any(h in public_base for h in ("localhost", "127.0.0.1"))
        deck_token = opm_hmac("deck", study_id, run_id)
        cb_token = opm_hmac("callback", study_id, run_id)
        deck_url = f"{public_base}/api/v1/opm/deck/{study_id}?run_id={run_id}&token={deck_token}" if is_public else ""
        callback_url = f"{public_base}/api/v1/opm/callback" if is_public else ""
        case_path = infer_bundled_case_path(study)

        overrides_b64 = ""
        if case_variant == "recommended":
            inc_txt = generate_schedule_patch(study)
            overrides_b64 = base64.b64encode(inc_txt.encode("utf-8")).decode("ascii")

        disp = eng.dispatch(
            study_id=study_id,
            run_id=run_id,
            case_variant=case_variant,
            case_path=case_path,
            deck_url=deck_url,
            overrides_inc_b64=overrides_b64,
            callback_url=callback_url,
            callback_token=cb_token if callback_url else "",
        )
        opm_job = {
            "run_id": run_id,
            "case_variant": case_variant,
            "status": "DISPATCHED",
            "mode": "github_actions",
            "triggered_by": triggered_by,
            "repo": eng.repo,
            "actions_url": disp["actions_url"],
            "dispatched_at": time.time(),
        }
        results = dict(study.get("results") or {})
        results["opm_job"] = opm_job
        store.update_study(study_id, results=results)
        return {
            "dispatched": True,
            "mode": "github_actions",
            "opm_job": opm_job,
            "eligibility": check,
        }

    # Native `flow` or cached local Docker image
    deck_path = _find_study_deck_path(study)
    if not deck_path:
        return {
            "dispatched": False,
            "skipped": True,
            "reason": "Could not locate `.DATA` deck file on disk for local OPM execution.",
            "eligibility": check,
        }

    opm_job = {
        "run_id": run_id,
        "case_variant": case_variant,
        "status": "QUEUED",
        "mode": check["runner_mode"],
        "triggered_by": triggered_by,
        "deck_file": deck_path.name,
        "dispatched_at": time.time(),
    }
    results = dict(study.get("results") or {})
    results["opm_job"] = opm_job
    store.update_study(study_id, results=results)
    return {
        "dispatched": True,
        "mode": check["runner_mode"],
        "opm_job": opm_job,
        "deck_path": str(deck_path),
        "eligibility": check,
    }
