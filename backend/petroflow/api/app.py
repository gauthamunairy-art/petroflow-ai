"""PetroFlow AI v2 — Hardened FastAPI Backend."""

from __future__ import annotations

import asyncio
import base64
import gc
import hashlib
import hmac
import io
import json
import shutil
import threading
import time
import uuid
import zipfile
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, File, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from sse_starlette.sse import EventSourceResponse

from petroflow import __version__
from petroflow.agents import diagnose_opm_run
from petroflow.ai.agent_brain import (
    NVIDIA_RECOMMENDED_MODELS,
    get_llm_runtime_config,
    run_agent_autostart,
    run_agent_turn,
    save_llm_runtime_config,
    test_llm_connection,
)
from petroflow.ai.evals import run_agent_eval_suite
from petroflow.ai.gateway import nim_quota_status
from petroflow.core.config import settings
from petroflow.core.provenance import PetroFlowError, sha256_file
from petroflow.core.security import (
    SlidingWindowRateLimiter,
    confine_path,
    create_session_token,
    safe_extract_zip,
    sanitize_filename,
    validate_upload_extension,
    verify_password,
    verify_session_token,
)
from petroflow.core.store import store
from petroflow.hm.esmda import run_history_match
from petroflow.ingest.audit import audit_study_workspace
from petroflow.physics.economics import compute_cashflow_metrics
from petroflow.sim.engines import GithubActionsEngine, get_active_engine
from petroflow.sim.fv_simulator import build_grid_model_from_ingested
from petroflow.sim.validation import run_analytical_validation_suite
from petroflow.physics.advanced_screens import (
    compute_interactive_nodal,
    compute_multi_scenario_fdp,
    compute_rig_schedule,
    compute_well_log_correlation,
)
from petroflow.reports.exporter import (
    generate_manifest,
    generate_pdf_brief,
    generate_schedule_patch,
    generate_timeseries_csv,
)
from petroflow.sim.fv_simulator import opm_flow_available
from petroflow.sim.param_lab import (
    apply_live_parameter_tweak,
    ensure_full_assumptions,
    find_agent_optimum,
)
from petroflow.workflows.runner import (
    launch_workflow,
    subscribe_study_events,
    unsubscribe_study_events,
)

UPLOAD_CHUNK = 1024 * 1024  # 1 MiB
SESSION_COOKIE = "petroflow_session"
_api_limiter = SlidingWindowRateLimiter(settings.RATE_LIMIT_PER_MINUTE, 60.0)
_login_limiter = SlidingWindowRateLimiter(settings.LOGIN_RATE_LIMIT_PER_MINUTE, 60.0)
# In-memory async agent job tracker (eliminates 100s reverse-proxy timeouts on Render without extra LLM calls)
_agent_jobs: dict[str, dict[str, Any]] = {}


def _prune_agent_jobs() -> None:
    cutoff = time.time() - 1800.0
    stale = [jid for jid, j in _agent_jobs.items() if float(j.get("created_at", 0.0)) < cutoff]
    for jid in stale:
        _agent_jobs.pop(jid, None)

app = FastAPI(title="PetroFlow AI", version=__version__, docs_url="/api/docs", redoc_url=None)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=(
        settings.CORS_ORIGIN_REGEX.strip()
        if settings.CORS_ORIGIN_REGEX.strip()
        else (None if settings.is_production else r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$")
    ),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


def _copy_dataset_files_to_study(study_id: str, ds: dict[str, Any], study_dir: Path) -> None:
    files_dir = study_dir / "files"
    files_dir.mkdir(parents=True, exist_ok=True)
    base_dir: Path | None = ds.get("_base_dir")
    seen_rel: set[str] = set()
    for src in ds["_paths"]:
        rel: Path
        if base_dir is not None:
            try:
                rel = src.relative_to(base_dir)
            except ValueError:
                rel = Path(src.name)
        else:
            rel = Path(src.name)
        rel_str = str(rel).replace("\\", "/")
        if rel_str in seen_rel:
            continue
        seen_rel.add(rel_str)
        dst = confine_path(files_dir, rel)
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        store.add_file(
            study_id,
            rel_str,
            dst,
            src.suffix.lower().lstrip("."),
            dst.stat().st_size,
            sha256_file(dst),
        )


def _auto_seed_initial_study() -> None:
    """On fresh ephemeral boots (e.g. Render Free), seed all bundled public benchmark studies sequentially."""
    if not settings.AUTO_SEED_DEMO or store.list_studies():
        return
    catalog = {d["id"]: d for d in _load_public_datasets()}
    admin = store.get_user_by_email(settings.ADMIN_EMAIL)
    if not admin:
        return

    # Seed fastest, smallest datasets first so all 6 appear in SQLite within seconds even on 0.1 vCPU
    seed_order = [
        "opm_spe1",
        "egg_model",
        "draugen_north_sea",
        "opm_spe9",
        "opm_norne",
        "volve_excel",
    ]
    # On memory-constrained production free tier (512 MB RAM / 0.1 vCPU), seed all 6 datasets as READY
    # immediately and auto-run only the two fast, low-RAM flagships (SPE1 + Egg) so startup NEVER hits OOM!
    auto_run_ids = {"opm_spe1", "egg_model"} if settings.is_production else set(seed_order)
    for ds_id in seed_order:
        ds = catalog.get(ds_id)
        if not ds or not ds.get("available"):
            continue
        try:
            study = store.create_study(
                admin["id"],
                name=ds["name"],
                field_name=ds["field_name"],
                asset_type="waterflood",
                unit_system=ds["unit_system"],
            )
            study_dir = settings.studies_dir / study["id"]
            _copy_dataset_files_to_study(study["id"], ds, study_dir)
            audit = audit_study_workspace(study_dir)
            store.update_study(
                study["id"],
                qc=audit["qc"],
                assumptions=audit["assumptions"],
                data_kind=audit["data_kind"],
                status=audit["status"],
                unit_system=audit["qc"]["unit_system"],
            )
            if audit["qc"]["is_complete"] and ds_id in auto_run_ids:
                launch_workflow(study["id"], "full_fdp")
        except Exception:
            continue
        finally:
            gc.collect()


@app.on_event("startup")
def _on_startup_seed() -> None:
    def _bg_seed() -> None:
        try:
            _auto_seed_initial_study()
        except Exception:
            pass

    threading.Thread(target=_bg_seed, daemon=True, name="petroflow-startup-seed").start()


@app.middleware("http")
async def security_headers_and_rate_limit(request: Request, call_next):
    client_ip = request.client.host if request.client else "local"
    if not request.url.path.startswith("/healthz"):
        allowed, _, retry_after = _api_limiter.allow(client_ip)
        if not allowed:
            return Response(
                content=json.dumps({"detail": f"Rate limit exceeded. Retry in {retry_after:.1f}s"}),
                status_code=429,
                media_type="application/json",
            )
    resp = await call_next(request)
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Referrer-Policy"] = "no-referrer"
    resp.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    if settings.is_production:
        resp.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return resp


# ---------------------------------------------------------------------------
# Auth dependency
# ---------------------------------------------------------------------------
def get_current_user(request: Request) -> dict[str, Any]:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        auth_hdr = request.headers.get("Authorization", "")
        if auth_hdr.startswith("Bearer "):
            token = auth_hdr[7:].strip()
    if token:
        payload = verify_session_token(token)
        if payload:
            user = store.get_user(payload["uid"])
            if user:
                return {"id": user["id"], "email": user["email"], "name": user["name"], "role": user["role"]}
    if settings.AUTH_DISABLED or not settings.is_production:
        # Local workstation single-user mode (still supports explicit login/logout)
        return {"id": "usr_admin", "email": settings.ADMIN_EMAIL, "name": "Lead Reservoir Engineer", "role": "admin"}
    raise HTTPException(status_code=401, detail="Authentication required")


def _require_study(study_id: str, user: dict[str, Any]) -> dict[str, Any]:
    study = store.get_study(study_id)
    if not study:
        raise HTTPException(status_code=404, detail="Study not found")
    if user["role"] != "admin" and study["owner_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Access denied")
    return study


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------
class LoginReq(BaseModel):
    email: str
    password: str


class CreateStudyReq(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    field_name: str = Field(default="", max_length=120)
    asset_type: str = Field(default="waterflood", max_length=40)
    unit_system: str = Field(default="METRIC", pattern="^(METRIC|FIELD)$")


class FromDatasetReq(BaseModel):
    dataset_id: str
    name: str | None = None
    auto_run: bool = True


class RunReq(BaseModel):
    workflow: str = Field(default="full_fdp", max_length=40)


class AssumptionUpdate(BaseModel):
    key: str
    value: float
    approved: bool = True


class AssumptionsReq(BaseModel):
    updates: list[AssumptionUpdate]


class ApprovalDecisionReq(BaseModel):
    status: str = Field(pattern="^(APPROVED|REJECTED)$")
    comment: str = Field(default="", max_length=500)


class CopilotReq(BaseModel):
    question: str = Field(min_length=2, max_length=6000)
    history: list[dict[str, str]] = Field(default_factory=list)
    view_context: dict[str, Any] | None = None
    enable_web: bool = True


class AIConfigReq(BaseModel):
    provider: str = Field(default="nvidia_nim", max_length=40)
    base_url: str = Field(min_length=8, max_length=300)
    model: str = Field(min_length=2, max_length=150)
    api_key: str | None = Field(default=None, max_length=300)


class NodalCalcReq(BaseModel):
    well_name: str | None = None
    p_res_psia: float | None = None
    water_cut_pct: float | None = None
    gor_scf_stb: float | None = None
    skin: float | None = None
    choke_64: int | None = None
    unit_system: str = Field(default="FIELD", pattern="^(METRIC|FIELD)$")


class AutostartReq(BaseModel):
    trigger: str = Field(default="open", max_length=40)


class HistoryMatchReq(BaseModel):
    n_ensemble: int = Field(default=14, ge=6, le=40)
    n_assim: int = Field(default=4, ge=2, le=8)
    seed: int = Field(default=42, ge=0, le=999999)


def _current_rss_mb() -> float | None:
    try:
        import resource  # Linux/macOS
        ru = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        # Linux reports KB, macOS reports bytes
        return round(ru / 1024.0, 1) if ru < 10_000_000 else round(ru / (1024.0 * 1024.0), 1)
    except Exception:
        return None


_validation_cache: dict[str, Any] | None = None


# ---------------------------------------------------------------------------
# Health, Validation & System Telemetry
# ---------------------------------------------------------------------------
@app.get("/healthz")
def healthz() -> dict[str, Any]:
    return {"status": "ok", "version": __version__, "rss_mb": _current_rss_mb()}


@app.get("/readyz")
@app.get("/api/v1/system/health")
def system_health() -> dict[str, Any]:
    return {
        "status": "ready",
        "version": __version__,
        "env": settings.ENV,
        "rss_mb": _current_rss_mb(),
        "opm_flow_available": opm_flow_available(),
        "builtin_3d_fv_available": True,
        "engines": get_active_engine(),
        "workers": settings.worker_count,
        "nim": nim_quota_status(),
        "limits": {
            "max_upload_mb": round(settings.MAX_UPLOAD_BYTES / (1024 * 1024)),
            "max_sim_cells": settings.MAX_SIM_CELLS,
        },
        "studies_count": len(store.list_studies()),
    }


@app.get("/api/v1/validation")
def get_validation_suite(refresh: bool = False) -> dict[str, Any]:
    """Run or return cached Phase 1 analytical validation benchmarks."""
    global _validation_cache
    if refresh or _validation_cache is None:
        _validation_cache = run_analytical_validation_suite()
    return {"validation": _validation_cache}


@app.post("/api/v1/studies/{study_id}/history-match")
def run_study_history_match(
    study_id: str,
    req: HistoryMatchReq,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Run on-demand ES-MDA Ensemble History Matching on the study's production history."""
    study = _require_study(study_id, user)
    study_dir = settings.studies_dir / study_id
    ingested_path = study_dir / "ingested.json"
    if not ingested_path.exists():
        raise HTTPException(status_code=400, detail="Study data not ingested yet")
    ingested = json.loads(ingested_path.read_text(encoding="utf-8"))
    assumptions_map = {a["key"]: float(a["value"]) for a in (study.get("assumptions") or [])}
    grid = build_grid_model_from_ingested(ingested, assumptions_map)
    prod = ingested.get("production")
    hm = run_history_match(
        grid=grid,
        assumptions=assumptions_map,
        production_history=prod["field_monthly"] if prod else None,
        n_ensemble=req.n_ensemble,
        n_assim=req.n_assim,
        seed=req.seed,
    )
    results = dict(study.get("results") or {})
    results["history_match"] = hm
    summary = dict(study.get("summary") or {})
    summary["hm_status"] = hm["status"]
    store.update_study(study_id, results=results, summary=summary)
    store.log_audit(user["email"], "run_history_match", study_id, {"status": hm["status"], "n_ensemble": req.n_ensemble})
    return {"history_match": hm}


# ---------------------------------------------------------------------------
# Free GitHub Actions OPM Flow Runner Integration (Dispatch, Deck Stream & Callback)
# ---------------------------------------------------------------------------
def _opm_hmac(purpose: str, study_id: str, run_id: str) -> str:
    msg = f"{purpose}:{study_id}:{run_id}".encode("utf-8")
    return hmac.new(settings.opm_signing_key, msg, hashlib.sha256).hexdigest()


def _infer_bundled_case_path(study: dict[str, Any]) -> str:
    """Fallback repo dataset path when dispatching from a non-public local server."""
    names = " ".join(f.get("rel_path", "") for f in (study.get("files") or [])).upper()
    if "SPE1CASE1" in names:
        return "datasets/opm/spe1/SPE1CASE1.DATA"
    if "SPE9" in names:
        return "datasets/opm/spe9/SPE9_CP.DATA"
    if "NORNE_ATW2013" in names:
        return "datasets/opm/norne/NORNE_ATW2013.DATA"
    return ""


@app.post("/api/v1/studies/{study_id}/opm-run")
def dispatch_opm_github_run(
    study_id: str,
    request: Request,
    case_variant: str = "base",
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Dispatch full-physics OPM Flow on the Free GitHub Actions Ubuntu 24.04 runner.

    Supports case_variant='base' (original deck) or 'recommended' (injects typed SchedulePatch include).
    """
    study = _require_study(study_id, user)
    if case_variant not in ("base", "recommended"):
        raise HTTPException(status_code=400, detail="case_variant must be 'base' or 'recommended'")
    if study.get("data_kind") not in ("eclipse_deck", "hybrid_deck_and_production"):
        raise HTTPException(
            status_code=400,
            detail="OPM Flow requires an ECLIPSE .DATA deck (e.g. SPE1, SPE9, Egg Model, Norne, or an uploaded .DATA/.zip bundle).",
        )
    if not (study.get("qc") or {}).get("is_complete"):
        raise HTTPException(status_code=400, detail="Study has missing INCLUDE files or QC errors; resolve QC before running OPM Flow.")

    eng = GithubActionsEngine()
    if not eng.is_available():
        raise HTTPException(
            status_code=503,
            detail="GitHub Actions OPM runner not configured yet. Add GH_DISPATCH_TOKEN (GitHub PAT with Actions read/write) in Render Environment Variables.",
        )

    run_id = f"opm_{uuid.uuid4().hex[:10]}"
    public_base = (settings.PUBLIC_API_BASE_URL or str(request.base_url)).rstrip("/")
    is_public = not any(h in public_base for h in ("localhost", "127.0.0.1"))

    deck_token = _opm_hmac("deck", study_id, run_id)
    cb_token = _opm_hmac("callback", study_id, run_id)
    deck_url = f"{public_base}/api/v1/opm/deck/{study_id}?run_id={run_id}&token={deck_token}" if is_public else ""
    callback_url = f"{public_base}/api/v1/opm/callback" if is_public else ""
    case_path = _infer_bundled_case_path(study)

    if not deck_url and not case_path:
        raise HTTPException(
            status_code=400,
            detail="Set PUBLIC_API_BASE_URL (e.g. https://petroflow-ai-api.onrender.com) so GitHub Actions can download custom study decks.",
        )

    overrides_b64 = ""
    if case_variant == "recommended":
        inc_txt = generate_schedule_patch(study)
        overrides_b64 = base64.b64encode(inc_txt.encode("utf-8")).decode("ascii")

    try:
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
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"GitHub Actions dispatch failed: {exc}") from exc

    opm_job = {
        "run_id": run_id,
        "case_variant": case_variant,
        "status": "DISPATCHED",
        "repo": eng.repo,
        "actions_url": disp["actions_url"],
        "dispatched_at": time.time(),
    }
    results = dict(study.get("results") or {})
    results["opm_job"] = opm_job
    store.update_study(study_id, results=results)
    store.log_audit(user["email"], "dispatch_opm_github", study_id, {"run_id": run_id, "variant": case_variant, "repo": eng.repo})
    return {"opm_job": opm_job}


@app.get("/api/v1/studies/{study_id}/opm-status")
def get_opm_github_status(
    study_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Return live OPM Flow GitHub Actions status and link for the study."""
    study = _require_study(study_id, user)
    results = dict(study.get("results") or {})
    opm_job = dict(results.get("opm_job") or {})
    if not opm_job:
        return {"opm_job": None, "opm_configured": GithubActionsEngine().is_available()}

    if opm_job.get("status") in ("DISPATCHED", "QUEUED", "IN_PROGRESS"):
        eng = GithubActionsEngine()
        gh_state = eng.get_run_status(str(opm_job.get("run_id", "")))
        if gh_state:
            st_map = {"queued": "QUEUED", "in_progress": "IN_PROGRESS"}
            if gh_state["status"] in st_map:
                opm_job["status"] = st_map[gh_state["status"]]
            elif gh_state["status"] == "completed" and gh_state["conclusion"] not in (None, "success"):
                opm_job["status"] = "FAILED"
                opm_job["error"] = f"GitHub Actions run finished with conclusion={gh_state['conclusion']}"
            opm_job["github_run_id"] = gh_state.get("github_run_id")
            if gh_state.get("html_url"):
                opm_job["actions_url"] = gh_state["html_url"]
            results["opm_job"] = opm_job
            store.update_study(study_id, results=results)

    return {
        "opm_job": opm_job,
        "solver_tier": study.get("solver_tier"),
        "opm_configured": GithubActionsEngine().is_available(),
    }


@app.get("/api/v1/opm/deck/{study_id}")
def download_study_deck_for_opm(study_id: str, run_id: str, token: str) -> Response:
    """HMAC-authenticated ZIP download of a study's .DATA/.INC bundle for GitHub Actions OPM Flow."""
    expected = _opm_hmac("deck", study_id, run_id)
    if not hmac.compare_digest(token, expected):
        raise HTTPException(status_code=401, detail="Invalid deck download token")
    study = store.get_study(study_id)
    if not study:
        raise HTTPException(status_code=404, detail="Study not found")
    files_dir = settings.studies_dir / study_id / "files"
    if not files_dir.exists():
        raise HTTPException(status_code=404, detail="Study files directory missing")

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for fpath in sorted(files_dir.rglob("*")):
            if fpath.is_file():
                rel = str(fpath.relative_to(files_dir)).replace("\\", "/")
                zf.write(fpath, arcname=rel)
    return Response(
        content=buf.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{study_id}_deck.zip"'},
    )


@app.post("/api/v1/opm/callback")
async def receive_opm_callback(request: Request) -> dict[str, Any]:
    """HMAC-verified webhook called by GitHub Actions once real OPM Flow finishes."""
    sig = request.headers.get("X-PetroFlow-Signature", "")
    payload = await request.json()
    study_id = str(payload.get("study_id") or "")
    run_id = str(payload.get("run_id") or "")
    if not study_id or not run_id:
        raise HTTPException(status_code=400, detail="Missing study_id or run_id")
    expected = _opm_hmac("callback", study_id, run_id)
    if not hmac.compare_digest(sig, expected):
        raise HTTPException(status_code=401, detail="Invalid OPM callback signature")

    study = store.get_study(study_id)
    if not study:
        raise HTTPException(status_code=404, detail="Study not found")

    results = dict(study.get("results") or {})
    summary = dict(study.get("summary") or {})
    case_variant = str(payload.get("case_variant") or "base")
    opm_job = dict(results.get("opm_job") or {"run_id": run_id, "case_variant": case_variant})
    opm_job["github_run_id"] = payload.get("github_run_id")
    if payload.get("github_run_url"):
        opm_job["actions_url"] = payload["github_run_url"]
    opm_job["completed_at"] = time.time()
    prt_diag = payload.get("prt_diagnostics") or {}
    opm_job["prt_diagnostics"] = prt_diag
    opm_job["run_status"] = payload.get("run_status") or ("succeeded" if payload.get("converged") else "failed_convergence")

    # Run Doctor diagnosis on every OPM callback (Phase 6.3 / §16.5)
    study_dir = settings.studies_dir / study_id
    doctor = diagnose_opm_run(study_id, run_id, prt_diag, output_dir=study_dir)
    results["doctor_report"] = doctor.model_dump()

    if not payload.get("converged") or not payload.get("timeseries"):
        opm_job["status"] = "FAILED"
        opm_job["error"] = payload.get("error") or doctor.action
        results["opm_job"] = opm_job
        results["opm_flow"] = payload
        store.update_study(study_id, results=results)
        return {"status": "recorded_failure", "study_id": study_id, "doctor_class": doctor.failure_class}

    ts = payload["timeseries"]
    opm_metrics = payload.get("metrics") or {}
    assumptions_map = {a["key"]: float(a["value"]) for a in (study.get("assumptions") or [])}
    n_new = (
        len((results.get("optimization") or {}).get("recommended_wells") or [])
        if case_variant == "recommended"
        else 0
    )
    opm_econ = compute_cashflow_metrics(
        ts["days"],
        ts["oil_rate_sm3d"],
        ts["water_rate_sm3d"],
        ts["gas_rate_sm3d"],
        ts["water_inj_rate_sm3d"],
        n_new_wells=n_new,
        assumptions=assumptions_map,
    )

    # NEVER fabricate 0.0 balances: preserve real parsed PRT balance error or None (Phase 0 #5)
    parsed_mb = opm_metrics.get("material_balance_error")
    parsed_wmb = opm_metrics.get("water_balance_error")

    opm_record = {
        **payload,
        "case_variant": case_variant,
        "economics": opm_econ,
        "metrics": {
            **opm_metrics,
            "material_balance_error": parsed_mb,
            "water_balance_error": parsed_wmb,
        },
    }

    # Phase 0/2 Credibility Fix: NEVER overwrite optimized case with base OPM results!
    if case_variant == "recommended":
        results["opm_recommended_run"] = opm_record
        opt_block = dict(results.get("optimization") or {})
        opt_sim = dict(opt_block.get("optimal_sim") or {})
        proxy_opt_rf = float((opt_sim.get("metrics") or {}).get("recovery_factor") or 0.0)
        opt_sim["solver_tier"] = "opm_flow_verified"
        opt_sim["solver_name"] = payload.get("solver_name", "OPM Flow (Full-Physics Black-Oil)")
        opt_sim["timeseries"] = ts
        opt_sim["well_timeseries"] = payload.get("well_timeseries") or {}
        opt_m = dict(opt_sim.get("metrics") or {})
        opt_m.update({
            "ooip_sm3": opm_metrics.get("ooip_sm3") or opt_m.get("ooip_sm3", 0.0),
            "cum_oil_sm3": opm_metrics.get("cum_oil_sm3", 0.0),
            "recovery_factor": opm_metrics.get("recovery_factor", 0.0),
            "final_water_cut": opm_metrics.get("final_water_cut", 0.0),
            "initial_pressure_bar": opm_metrics.get("initial_pressure_bar", opt_m.get("initial_pressure_bar", 0.0)),
            "final_pressure_bar": opm_metrics.get("final_pressure_bar", opt_m.get("final_pressure_bar", 0.0)),
            "material_balance_error": parsed_mb,
            "water_balance_error": parsed_wmb,
        })
        opt_sim["metrics"] = opt_m
        opt_block["optimal_sim"] = opt_sim
        opt_block["economics"] = opm_econ
        opt_block["opm_verified"] = True
        results["optimization"] = opt_block
        results["tier_agreement_recommended"] = {
            "proxy_rf": round(proxy_opt_rf, 4),
            "opm_rf": round(float(opm_metrics.get("recovery_factor", 0.0)), 4),
            "delta_rf_pct": round((float(opm_metrics.get("recovery_factor", 0.0)) - proxy_opt_rf) * 100.0, 2),
        }
        summary.update({
            "npv_mmusd": opm_econ["npv_mmusd"],
            "irr_pct": opm_econ["irr_pct"],
            "breakeven_usd_bbl": opm_econ["breakeven_usd_bbl"],
            "recovery_factor": opt_m["recovery_factor"],
            "final_water_cut": opt_m["final_water_cut"],
            "recommended_opm_verified": True,
        })
    else:
        # Base case OPM run — updates Base simulation & opm_base_run ONLY, never overwrites optimized plan!
        results["opm_base_run"] = opm_record
        sim_block = dict(results.get("simulation") or {})
        proxy_base_rf = float((sim_block.get("metrics") or {}).get("recovery_factor") or 0.0)
        sim_block["solver_tier"] = "opm_flow_verified"
        sim_block["solver_name"] = payload.get("solver_name", "OPM Flow (Full-Physics Black-Oil)")
        sim_block["timeseries"] = ts
        sim_block["well_timeseries"] = payload.get("well_timeseries") or {}
        sim_metrics = dict(sim_block.get("metrics") or {})
        sim_metrics.update({
            "ooip_sm3": opm_metrics.get("ooip_sm3") or sim_metrics.get("ooip_sm3", 0.0),
            "cum_oil_sm3": opm_metrics.get("cum_oil_sm3", 0.0),
            "recovery_factor": opm_metrics.get("recovery_factor", 0.0),
            "final_water_cut": opm_metrics.get("final_water_cut", 0.0),
            "initial_pressure_bar": opm_metrics.get("initial_pressure_bar", sim_metrics.get("initial_pressure_bar", 0.0)),
            "final_pressure_bar": opm_metrics.get("final_pressure_bar", sim_metrics.get("final_pressure_bar", 0.0)),
            "material_balance_error": parsed_mb,
            "water_balance_error": parsed_wmb,
        })
        sim_block["metrics"] = sim_metrics
        results["simulation"] = sim_block
        results["tier_agreement_base"] = {
            "proxy_rf": round(proxy_base_rf, 4),
            "opm_rf": round(float(opm_metrics.get("recovery_factor", 0.0)), 4),
            "delta_rf_pct": round((float(opm_metrics.get("recovery_factor", 0.0)) - proxy_base_rf) * 100.0, 2),
        }
        if results.get("optimization"):
            results["optimization"]["base_economics"] = opm_econ
            results["optimization"]["opm_verified"] = bool((results.get("opm_recommended_run") or {}).get("converged"))
        summary.update({
            "ooip_sm3": sim_metrics["ooip_sm3"],
            "base_npv_mmusd": opm_econ["npv_mmusd"],
            "base_opm_verified": True,
        })
        if not results.get("optimization"):
            summary.update({
                "npv_mmusd": opm_econ["npv_mmusd"],
                "recovery_factor": sim_metrics["recovery_factor"],
                "final_water_cut": sim_metrics["final_water_cut"],
                "irr_pct": opm_econ["irr_pct"],
                "breakeven_usd_bbl": opm_econ["breakeven_usd_bbl"],
            })

    results["solver_tier"] = "opm_flow_verified"
    results["solver_name"] = payload.get("solver_name", "OPM Flow (Full-Physics Black-Oil)")
    results["opm_flow"] = opm_record
    opm_job["status"] = "COMPLETED"
    opm_job["opm_version"] = payload.get("opm_version")
    results["opm_job"] = opm_job
    summary["solver_tier"] = "opm_flow_verified"

    store.update_study(
        study_id,
        status="COMPLETED",
        solver_tier="opm_flow_verified",
        summary=summary,
        results=results,
    )
    store.log_audit("github-actions-opm", "opm_callback_verified", study_id, {"run_id": run_id, "variant": case_variant, "npv_mmusd": opm_econ["npv_mmusd"]})
    return {
        "status": "verified",
        "study_id": study_id,
        "case_variant": case_variant,
        "solver_tier": "opm_flow_verified",
        "npv_mmusd": opm_econ["npv_mmusd"],
        "doctor_class": doctor.failure_class,
    }


@app.get("/api/v1/studies/{study_id}/vectors")
def get_study_summary_vectors(
    study_id: str,
    keys: str = "",
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Columnar Summary-Vector Browser API (Phase 7 P0 / §18.5 A): Field & Per-Well vectors across cases."""
    study = _require_study(study_id, user)
    res = study.get("results") or {}

    cases: dict[str, dict[str, Any]] = {}
    field_map = {
        "FOPR": ("oil_rate_sm3d", "Sm3/d"),
        "FWPR": ("water_rate_sm3d", "Sm3/d"),
        "FGPR": ("gas_rate_sm3d", "Sm3/d"),
        "FWIR": ("water_inj_rate_sm3d", "Sm3/d"),
        "FOPT": ("cum_oil_sm3", "Sm3"),
        "FWCT": ("water_cut", "frac"),
        "FPR": ("avg_pressure_bar", "bar"),
    }

    def _add_case(cid: str, label: str, tier: str, ts: dict[str, Any] | None, well_ts: dict[str, Any] | None = None) -> None:
        if not ts or not ts.get("days"):
            return
        vecs: dict[str, list[float]] = {}
        units: dict[str, str] = {}
        for k, (src_k, u) in field_map.items():
            if src_k in ts:
                vecs[k] = ts[src_k]
                units[k] = u
        if well_ts:
            w_units = {"WOPR": "Sm3/d", "WWPR": "Sm3/d", "WGPR": "Sm3/d", "WWIR": "Sm3/d", "WWCT": "frac", "WGOR": "Sm3/Sm3", "WBHP": "bar"}
            for wname, wmap in well_ts.items():
                for vk, arr in (wmap or {}).items():
                    full_k = f"{vk}:{wname}"
                    vecs[full_k] = arr
                    units[full_k] = w_units.get(vk, "")
        cases[cid] = {"label": label, "tier": tier, "days": ts["days"], "vectors": vecs, "units": units}

    base_sim = res.get("simulation") or {}
    opt_sim = (res.get("optimization") or {}).get("optimal_sim") or {}
    opm_base = res.get("opm_base_run") or {}
    opm_rec = res.get("opm_recommended_run") or {}

    _add_case("base", "Base Case", base_sim.get("solver_tier", "screening_simulator"), base_sim.get("timeseries"), base_sim.get("well_timeseries"))
    if opt_sim and opt_sim is not base_sim:
        _add_case("recommended", "Recommended FDP", opt_sim.get("solver_tier", "screening_simulator"), opt_sim.get("timeseries"), opt_sim.get("well_timeseries"))
    if opm_base.get("timeseries"):
        _add_case("opm_base", "OPM Flow (Base)", "opm_flow_verified", opm_base.get("timeseries"), opm_base.get("well_timeseries"))
    if opm_rec.get("timeseries"):
        _add_case("opm_recommended", "OPM Flow (Recommended)", "opm_flow_verified", opm_rec.get("timeseries"), opm_rec.get("well_timeseries"))

    # Also expose uploaded observed production history as an overlayable case
    prod_hist = res.get("production_history")
    if prod_hist and prod_hist.get("days"):
        p_days = prod_hist["days"]
        d0 = p_days[0] if p_days else 0.0
        obs_vecs: dict[str, list[float]] = {
            "FOPR": prod_hist.get("oil_rate") or [],
            "FWPR": prod_hist.get("water_rate") or [],
            "FGPR": prod_hist.get("gas_rate") or [],
            "FWCT": prod_hist.get("water_cut") or [],
        }
        obs_units = {"FOPR": "Sm3/d", "FWPR": "Sm3/d", "FGPR": "Sm3/d", "FWCT": "frac"}
        for wname, ws in (res.get("production_well_series") or {}).items():
            if ws.get("oil_rate"):
                obs_vecs[f"WOPR:{wname}"] = ws["oil_rate"]
                obs_units[f"WOPR:{wname}"] = "Sm3/d"
        cases["history"] = {
            "label": "Observed History",
            "tier": "measured_history",
            "days": [round(float(d) - float(d0), 2) for d in p_days],
            "vectors": obs_vecs,
            "units": obs_units,
        }

    all_keys = sorted({k for c in cases.values() for k in c["vectors"].keys()})
    req_keys = [k.strip() for k in keys.split(",") if k.strip()] if keys else []
    if req_keys:
        for c in cases.values():
            c["vectors"] = {k: v for k, v in c["vectors"].items() if k in req_keys}

    return {"study_id": study_id, "available_keys": all_keys, "cases": cases}


@app.post("/api/v1/studies/{study_id}/doctor")
async def run_study_doctor(
    study_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Run deterministic Run Doctor diagnosis on the study's latest OPM .PRT diagnostics (§16.5)."""
    study = _require_study(study_id, user)
    body = {}
    try:
        body = await request.json()
    except Exception:
        body = {}
    res = dict(study.get("results") or {})
    prt_diag = body.get("prt_diagnostics") or (res.get("opm_job") or {}).get("prt_diagnostics") or (res.get("opm_flow") or {}).get("prt_diagnostics")
    if not prt_diag:
        return {"doctor_report": None, "detail": "No OPM .PRT diagnostics available yet for this study."}
    run_id = str((res.get("opm_job") or {}).get("run_id") or "manual_doctor")
    rep = diagnose_opm_run(study_id, run_id, prt_diag, attempt=int(body.get("attempt", 0)), output_dir=settings.studies_dir / study_id)
    res["doctor_report"] = rep.model_dump()
    store.update_study(study_id, results=res)
    return {"doctor_report": rep.model_dump()}


@app.get("/api/v1/studies/{study_id}/plan")
def get_study_agent_plan(
    study_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Return versioned Plan DAG, immutable artifacts, Run Doctor report, and Verifier veto checks."""
    study = _require_study(study_id, user)
    res = study.get("results") or {}
    return {
        "study_id": study_id,
        "plan_history": res.get("plan_history") or [],
        "artifacts": res.get("artifacts") or [],
        "supervisor": res.get("supervisor"),
        "doctor_report": res.get("doctor_report"),
        "verification": res.get("verification"),
        "tier_agreement_base": res.get("tier_agreement_base"),
        "tier_agreement_recommended": res.get("tier_agreement_recommended"),
    }


@app.post("/api/v1/studies/{study_id}/update-history")
def trigger_continuous_update_loop(
    study_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Phase 9.4 Continuous Update Loop: re-audits workspace for newly uploaded history and launches re-match."""
    study = _require_study(study_id, user)
    study_dir = settings.studies_dir / study_id
    audit = audit_study_workspace(study_dir, existing_assumptions=study.get("assumptions") or None)
    store.update_study(
        study_id,
        qc=audit["qc"],
        assumptions=audit["assumptions"],
        data_kind=audit["data_kind"],
        status=audit["status"],
    )
    if not audit["qc"]["is_complete"]:
        raise HTTPException(status_code=400, detail="Updated study workspace has blocking QC issues.")
    run = launch_workflow(study_id, "full_fdp")
    store.log_audit(user["email"], "continuous_update_rematch", study_id, {"run_id": run["id"]})
    return {"status": "rematch_launched", "run": run, "qc": audit["qc"]}


# ---------------------------------------------------------------------------
# Auth Endpoints
# ---------------------------------------------------------------------------
@app.post("/api/v1/auth/login")
def login(req: LoginReq, request: Request, response: Response) -> dict[str, Any]:
    ip = request.client.host if request.client else "local"
    allowed, _, retry_after = _login_limiter.allow(f"login:{ip}")
    if not allowed:
        raise HTTPException(status_code=429, detail=f"Too many login attempts. Retry in {retry_after:.0f}s")
    user = store.get_user_by_email(req.email)
    if not user or not verify_password(req.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    token = create_session_token(user["id"], user["email"], user["role"])
    response.set_cookie(
        SESSION_COOKIE,
        token,
        httponly=True,
        samesite="lax",
        secure=settings.is_production,
        max_age=settings.SESSION_TTL_MINUTES * 60,
    )
    store.log_audit(user["email"], "login")
    return {"user": {"id": user["id"], "email": user["email"], "name": user["name"], "role": user["role"]}}


@app.post("/api/v1/auth/logout")
def logout(response: Response) -> dict[str, str]:
    response.delete_cookie(SESSION_COOKIE)
    return {"status": "signed_out"}


@app.get("/api/v1/auth/me")
def me(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"user": user}


# ---------------------------------------------------------------------------
# Public Real Oil & Gas Datasets Catalog
# ---------------------------------------------------------------------------
def _load_public_datasets() -> list[dict[str, Any]]:
    ds_root = settings.DATASETS_DIR
    new_ds_root = ds_root.parent / "New dataset"
    catalog: list[dict[str, Any]] = []

    specs = [
        {
            "id": "volve_excel",
            "name": "Equinor Volve Field — Daily Production & Wireline Logs",
            "field_name": "Volve Field (North Sea, Norway)",
            "kind": "Excel (.xlsx) + Wireline Logs (.las)",
            "description": "Real 2007–2016 daily production history plus Volve/North Sea composite LAS 2.0 well logs (15/9-F-11A, 15/9-19 SR).",
            "licence": "Equinor Open Data Licence",
            "paths": [ds_root / "volve" / "Volve_production_data.xlsx", ds_root / "volve" / "volve_monthly_production.csv"],
            "extra_paths": [ds_root / "las"],
            "base_dir": None,
            "unit_system": "METRIC",
        },
        {
            "id": "opm_spe9",
            "name": "SPE9 Waterflood Benchmark (26 Wells, 9,000 Cells)",
            "field_name": "SPE9 Comparative Project",
            "kind": "ECLIPSE / OPM .DATA + .GRDECL + .INC",
            "description": "Classic 24×25×15 dipping corner-point waterflood benchmark with 25 producers and 1 injector.",
            "licence": "ODbL 1.0 / DbCL 1.0 (OPM/opm-data)",
            "paths": [ds_root / "opm" / "spe9"],
            "base_dir": ds_root / "opm" / "spe9",
            "unit_system": "FIELD",
        },
        {
            "id": "opm_spe1",
            "name": "SPE1 Black-Oil Gas Injection Benchmark",
            "field_name": "SPE1 Comparative Project",
            "kind": "ECLIPSE / OPM .DATA",
            "description": "Fast 10×10×3 3-layer black-oil gas-injection benchmark deck (Odeh 1981) from OPM/opm-data.",
            "licence": "ODbL 1.0 / DbCL 1.0 (OPM/opm-data)",
            "paths": [ds_root / "opm" / "spe1"],
            "base_dir": ds_root / "opm" / "spe1",
            "unit_system": "FIELD",
        },
        {
            "id": "opm_norne",
            "name": "Norne Real-Field Norwegian Sea Model",
            "field_name": "Norne Field (Norwegian Sea)",
            "kind": "ECLIPSE / OPM .DATA + 57 INCLUDEs",
            "description": "Full-field 46×112×22 faulted corner-point reservoir model with real permeability, faults, PVT & VFP tables.",
            "licence": "Norne Benchmark Case Open Licence (Equinor/NTNU/OPM)",
            "paths": [ds_root / "opm" / "norne"],
            "base_dir": ds_root / "opm" / "norne",
            "unit_system": "METRIC",
        },
        {
            "id": "egg_model",
            "name": "TU Delft Egg Model — 3D Channelized Waterflood",
            "field_name": "Egg Model (TU Delft Benchmark)",
            "kind": "ECLIPSE .DATA + Permeability/ACTNUM .INC",
            "description": "60×60×7 channelized fluvial 3D reservoir benchmark with 8 water injectors and 4 oil producers.",
            "licence": "4TU.ResearchData Open Academic Licence",
            "paths": [new_ds_root / "01_Egg_Model_3D_Waterflood"],
            "base_dir": new_ds_root / "01_Egg_Model_3D_Waterflood",
            "unit_system": "METRIC",
        },
        {
            "id": "draugen_north_sea",
            "name": "Draugen North Sea — 33-Year Production & NLOG LAS Logs",
            "field_name": "Draugen / Dutch North Sea",
            "kind": "Production (.csv/.xlsx) + 3 Wireline Logs (.las)",
            "description": "33-year Norwegian Offshore Directorate (SODIR) production history paired with 3 NLOG Dutch North Sea LAS well logs.",
            "licence": "NLOD (SODIR) + CC-BY (TNO/NLOG)",
            "paths": [
                new_ds_root / "03_Draugen_North_Sea_Production" / "Draugen_SODIR_monthly_production.csv",
                new_ds_root / "03_Draugen_North_Sea_Production" / "Draugen_SODIR_monthly_production.xlsx",
            ],
            "extra_paths": [new_ds_root / "02_Dutch_North_Sea_LAS_Logs"],
            "base_dir": None,
            "unit_system": "METRIC",
        },
    ]

    for sp in specs:
        found: list[Path] = []
        for p in sp["paths"]:
            if p.is_file():
                found.append(p)
                break
            if p.is_dir():
                files = sorted(f for f in p.rglob("*") if f.is_file())
                if files:
                    found.extend(files)
                    break
        if found:
            for ep in sp.get("extra_paths", []):
                if ep.is_file():
                    found.append(ep)
                elif ep.is_dir():
                    found.extend(sorted(f for f in ep.rglob("*") if f.is_file()))
            total_bytes = sum(f.stat().st_size for f in found)
            catalog.append({
                "id": sp["id"],
                "name": sp["name"],
                "field_name": sp["field_name"],
                "kind": sp["kind"],
                "description": sp["description"],
                "licence": sp["licence"],
                "unit_system": sp["unit_system"],
                "file_count": len(found),
                "size_bytes": total_bytes,
                "available": True,
                "_paths": found,
                "_base_dir": sp.get("base_dir"),
            })
    return catalog


@app.get("/api/v1/datasets")
def list_public_datasets() -> dict[str, Any]:
    items = [{k: v for k, v in d.items() if not k.startswith("_")} for d in _load_public_datasets()]
    return {"datasets": items}


# ---------------------------------------------------------------------------
# Studies CRUD & Upload
# ---------------------------------------------------------------------------
@app.get("/api/v1/studies")
def list_studies(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    owner = None if user["role"] == "admin" else user["id"]
    return {"studies": store.list_studies(owner)}


@app.post("/api/v1/studies")
def create_study(req: CreateStudyReq, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    study = store.create_study(user["id"], req.name, req.field_name, req.asset_type, req.unit_system)
    store.log_audit(user["email"], "create_study", study["id"], {"name": req.name})
    return {"study": study}


@app.post("/api/v1/studies/from-dataset")
def create_study_from_dataset(req: FromDatasetReq, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    catalog = {d["id"]: d for d in _load_public_datasets()}
    ds = catalog.get(req.dataset_id)
    if not ds:
        raise HTTPException(status_code=404, detail=f"Public dataset '{req.dataset_id}' not found on disk")

    study = store.create_study(
        user["id"],
        name=req.name or ds["name"],
        field_name=ds["field_name"],
        asset_type="waterflood",
        unit_system=ds["unit_system"],
    )
    study_dir = settings.studies_dir / study["id"]
    _copy_dataset_files_to_study(study["id"], ds, study_dir)

    audit = audit_study_workspace(study_dir)
    study = store.update_study(
        study["id"],
        qc=audit["qc"],
        assumptions=audit["assumptions"],
        data_kind=audit["data_kind"],
        status=audit["status"],
        unit_system=audit["qc"]["unit_system"],
    )

    run = None
    if req.auto_run and audit["qc"]["is_complete"]:
        run = launch_workflow(study["id"], "full_fdp")
        study = store.get_study(study["id"])

    store.log_audit(user["email"], "load_public_dataset", study["id"], {"dataset_id": req.dataset_id})
    return {"study": study, "run": run}


def _strip_heavy_study_arrays(study: dict[str, Any]) -> dict[str, Any]:
    out = dict(study)
    out["assumptions"] = ensure_full_assumptions(out)
    if out.get("results"):
        res = json.loads(json.dumps(out["results"]))
        for k in ("simulation",):
            if res.get(k):
                res[k].pop("snapshots", None)
                if res[k].get("grid_meta"):
                    res[k]["grid_meta"].pop("poro", None)
                    res[k]["grid_meta"].pop("permx_md", None)
                    res[k]["grid_meta"].pop("top_surface_m", None)
        if res.get("optimization", {}).get("optimal_sim"):
            osim = res["optimization"]["optimal_sim"]
            osim.pop("snapshots", None)
            if osim.get("grid_meta"):
                osim["grid_meta"].pop("poro", None)
                osim["grid_meta"].pop("permx_md", None)
                osim["grid_meta"].pop("top_surface_m", None)
        out["results"] = res
    return out


@app.get("/api/v1/studies/{study_id}")
def get_study(study_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    study = _require_study(study_id, user)
    return {"study": _strip_heavy_study_arrays(study), "runs": store.list_runs(study_id), "approvals": store.list_approvals(study_id)}


@app.delete("/api/v1/studies/{study_id}")
def delete_study(study_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, str]:
    _require_study(study_id, user)
    store.delete_study(study_id)
    shutil.rmtree(settings.studies_dir / study_id, ignore_errors=True)
    store.log_audit(user["email"], "delete_study", study_id)
    return {"status": "deleted"}


@app.post("/api/v1/studies/{study_id}/files")
async def upload_study_files(
    study_id: str,
    files: list[UploadFile] = File(...),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    study = _require_study(study_id, user)
    if not files or len(files) > settings.MAX_FILES_PER_UPLOAD:
        raise HTTPException(status_code=400, detail=f"Upload between 1 and {settings.MAX_FILES_PER_UPLOAD} files")

    study_dir = settings.studies_dir / study_id
    files_dir = study_dir / "files"
    files_dir.mkdir(parents=True, exist_ok=True)

    uploaded_meta: list[dict[str, Any]] = []
    for uf in files:
        if not uf.filename:
            continue
        safe_name = sanitize_filename(uf.filename)
        try:
            ext = validate_upload_extension(safe_name)
        except PetroFlowError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        dest = confine_path(files_dir, safe_name)
        total = 0
        try:
            with dest.open("wb") as fh:
                while True:
                    chunk = await uf.read(UPLOAD_CHUNK)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > settings.MAX_UPLOAD_BYTES:
                        fh.close()
                        dest.unlink(missing_ok=True)
                        raise HTTPException(status_code=413, detail="Upload exceeds maximum size limit")
                    fh.write(chunk)
        finally:
            await uf.close()

        if ext == ".zip":
            try:
                extracted = await asyncio.to_thread(safe_extract_zip, dest, files_dir)
                dest.unlink(missing_ok=True)
                for ex_path in extracted:
                    rel = str(ex_path.relative_to(files_dir)).replace("\\", "/")
                    uploaded_meta.append(
                        store.add_file(
                            study_id, rel, ex_path, ex_path.suffix.lower().lstrip("."), ex_path.stat().st_size, sha256_file(ex_path)
                        )
                    )
            except PetroFlowError as exc:
                dest.unlink(missing_ok=True)
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            except Exception as exc:
                dest.unlink(missing_ok=True)
                raise HTTPException(status_code=400, detail=f"Invalid or unreadable ZIP archive: {exc}") from exc
        else:
            uploaded_meta.append(
                store.add_file(study_id, safe_name, dest, ext.lstrip("."), total, sha256_file(dest))
            )

    try:
        audit = await asyncio.to_thread(
            audit_study_workspace, study_dir, study.get("assumptions") or None
        )
    finally:
        gc.collect()
    updated = store.update_study(
        study_id,
        qc=audit["qc"],
        assumptions=audit["assumptions"],
        data_kind=audit["data_kind"],
        status=audit["status"],
        unit_system=audit["qc"]["unit_system"],
    )
    store.log_audit(user["email"], "upload_files", study_id, {"count": len(uploaded_meta)})
    return {"uploaded": uploaded_meta, "qc": audit["qc"], "study": updated}


@app.put("/api/v1/studies/{study_id}/assumptions")
def update_assumptions(
    study_id: str,
    req: AssumptionsReq,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    study = _require_study(study_id, user)
    current = list(study.get("assumptions") or [])
    upd_map = {u.key: u for u in req.updates}
    for item in current:
        if item["key"] in upd_map:
            u = upd_map[item["key"]]
            item["value"] = float(u.value)
            item["approved"] = u.approved
            item["source"] = "user_input"
    updated = store.update_study(study_id, assumptions=current)
    store.log_audit(user["email"], "update_assumptions", study_id, {"keys": list(upd_map.keys())})
    return {"assumptions": updated["assumptions"] if updated else current}


class LiveTweakReq(BaseModel):
    updates: dict[str, float] = Field(default_factory=dict)


@app.post("/api/v1/studies/{study_id}/tweak")
def live_tweak_parameters(
    study_id: str,
    req: LiveTweakReq,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    _require_study(study_id, user)
    try:
        res = apply_live_parameter_tweak(study_id, updates=req.updates, reset_to_optimum=False)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    store.log_audit(user["email"], "live_tweak_parameters", study_id, {"keys": list(req.updates.keys())})
    return {
        "study": _strip_heavy_study_arrays(res["study"]),
        "grid": res["grid"],
        "live_kpis": res["live_kpis"],
        "agent_optimum": res["agent_optimum"],
        "is_at_optimum": res["is_at_optimum"],
    }


@app.post("/api/v1/studies/{study_id}/optimize-params")
def optimize_study_parameters(
    study_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    _require_study(study_id, user)
    try:
        res = find_agent_optimum(study_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    store.log_audit(user["email"], "optimize_parameters", study_id, {"label": res["agent_optimum"].get("label")})
    return {
        "study": _strip_heavy_study_arrays(res["study"]),
        "grid": res["grid"],
        "live_kpis": res["live_kpis"],
        "agent_optimum": res["agent_optimum"],
        "is_at_optimum": res["is_at_optimum"],
    }


@app.post("/api/v1/studies/{study_id}/reset-optimum")
def reset_to_agent_optimum(
    study_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    _require_study(study_id, user)
    try:
        res = apply_live_parameter_tweak(study_id, reset_to_optimum=True)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    store.log_audit(user["email"], "reset_to_agent_optimum", study_id)
    return {
        "study": _strip_heavy_study_arrays(res["study"]),
        "grid": res["grid"],
        "live_kpis": res["live_kpis"],
        "agent_optimum": res["agent_optimum"],
        "is_at_optimum": res["is_at_optimum"],
    }


# ---------------------------------------------------------------------------
# Runs & Live SSE Telemetry
# ---------------------------------------------------------------------------
@app.post("/api/v1/studies/{study_id}/runs")
def start_run(study_id: str, req: RunReq, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    study = _require_study(study_id, user)
    qc = study.get("qc") or {}
    if not qc.get("is_complete"):
        raise HTTPException(
            status_code=400,
            detail="Study QC has blocking errors or missing files. Resolve gaps before running simulation.",
        )
    run = launch_workflow(study_id, req.workflow)
    store.log_audit(user["email"], "start_run", study_id, {"run_id": run["id"], "workflow": req.workflow})
    return {"run": run}


@app.get("/api/v1/studies/{study_id}/runs")
def list_runs(study_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    _require_study(study_id, user)
    return {"runs": store.list_runs(study_id)}


@app.get("/api/v1/studies/{study_id}/events")
async def study_events(study_id: str, request: Request, user: dict[str, Any] = Depends(get_current_user)):
    _require_study(study_id, user)
    loop = asyncio.get_running_loop()
    q = subscribe_study_events(study_id, loop)

    async def gen():
        try:
            # Emit initial snapshot immediately
            runs = store.list_runs(study_id)
            if runs:
                yield {"event": "snapshot", "data": json.dumps({"type": "snapshot", "run": runs[0]})}
            while True:
                if await request.is_disconnected():
                    break
                try:
                    evt = await asyncio.wait_for(q.get(), timeout=15.0)
                    yield {"event": evt.get("type", "update"), "data": json.dumps(evt)}
                except asyncio.TimeoutError:
                    yield {"event": "heartbeat", "data": json.dumps({"ts": time.time(), "nim": nim_quota_status()})}
        finally:
            unsubscribe_study_events(study_id, q)

    return EventSourceResponse(gen())


# ---------------------------------------------------------------------------
# 3D Reservoir Grid Endpoint
# ---------------------------------------------------------------------------
@app.get("/api/v1/studies/{study_id}/grid")
def get_study_grid(study_id: str, variant: str = "optimal", user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    study = _require_study(study_id, user)
    results = study.get("results") or {}
    if variant == "base":
        sim = results.get("simulation")
    else:
        sim = (results.get("optimization") or {}).get("optimal_sim") or results.get("simulation")
    if not sim:
        raise HTTPException(status_code=404, detail="No 3D simulation grid available yet. Run the workflow first.")
    return {
        "study_id": study_id,
        "variant": variant,
        "solver_tier": sim["solver_tier"],
        "grid_meta": sim["grid_meta"],
        "wells": sim["wells"],
        "snapshots": sim["snapshots"],
    }


# ---------------------------------------------------------------------------
# Advanced Workstation Screens (Correlation, Nodal, Rig Schedule, Scenarios)
# ---------------------------------------------------------------------------
@app.get("/api/v1/studies/{study_id}/correlation")
def get_study_correlation(
    study_id: str,
    unit_system: str | None = None,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    study = _require_study(study_id, user)
    u = unit_system if unit_system in ("FIELD", "METRIC") else study.get("unit_system", "FIELD")
    return compute_well_log_correlation(study, settings.studies_dir / study_id, unit_system=u)


@app.get("/api/v1/studies/{study_id}/nodal")
def get_study_nodal(
    study_id: str,
    well_name: str | None = None,
    unit_system: str | None = None,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    study = _require_study(study_id, user)
    u = unit_system if unit_system in ("FIELD", "METRIC") else study.get("unit_system", "FIELD")
    params = {"well_name": well_name} if well_name else None
    return compute_interactive_nodal(study, params=params, unit_system=u)


@app.post("/api/v1/studies/{study_id}/nodal/calc")
def calc_study_nodal(
    study_id: str,
    req: NodalCalcReq,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    study = _require_study(study_id, user)
    params = {k: v for k, v in req.model_dump().items() if v is not None and k != "unit_system"}
    return compute_interactive_nodal(study, params=params, unit_system=req.unit_system)


@app.get("/api/v1/studies/{study_id}/rig-schedule")
def get_study_rig_schedule(
    study_id: str,
    unit_system: str | None = None,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    study = _require_study(study_id, user)
    u = unit_system if unit_system in ("FIELD", "METRIC") else study.get("unit_system", "FIELD")
    return compute_rig_schedule(study, unit_system=u)


@app.get("/api/v1/studies/{study_id}/scenarios")
def get_study_scenarios(
    study_id: str,
    unit_system: str | None = None,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    study = _require_study(study_id, user)
    u = unit_system if unit_system in ("FIELD", "METRIC") else study.get("unit_system", "FIELD")
    return compute_multi_scenario_fdp(study, unit_system=u)


# ---------------------------------------------------------------------------
# Approvals, Copilot & Exports
# ---------------------------------------------------------------------------
@app.get("/api/v1/studies/{study_id}/approvals")
def list_approvals(study_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    _require_study(study_id, user)
    return {"approvals": store.list_approvals(study_id)}


@app.post("/api/v1/approvals/{approval_id}")
def decide_approval(
    approval_id: str,
    req: ApprovalDecisionReq,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    apr = store.get_approval(approval_id)
    if not apr:
        raise HTTPException(status_code=404, detail="Approval not found")
    _require_study(apr["study_id"], user)
    decided = store.decide_approval(approval_id, req.status, user["email"], req.comment)
    store.log_audit(user["email"], f"approval_{req.status.lower()}", apr["study_id"], {"approval_id": approval_id})
    return {"approval": decided}


@app.get("/api/v1/ai/config")
def get_ai_config(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    cfg = get_llm_runtime_config()
    return {
        "provider": cfg["provider"],
        "base_url": cfg["base_url"],
        "model": cfg["model"],
        "has_key": bool(cfg["api_key"]),
        "quota": nim_quota_status(),
        "recommended_models": NVIDIA_RECOMMENDED_MODELS,
    }


@app.put("/api/v1/ai/config")
def update_ai_config(req: AIConfigReq, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    saved = save_llm_runtime_config(req.base_url, req.model, req.api_key, req.provider)
    store.log_audit(user["email"], "update_ai_config", None, {"provider": saved["provider"], "model": saved["model"]})
    return saved


@app.post("/api/v1/ai/test")
async def ai_test_connection(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return await test_llm_connection()


@app.get("/api/v1/ai/evals")
async def get_ai_evals(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    latest = store.get_latest_eval_run()
    if not latest:
        latest = await run_agent_eval_suite(persist=True)
    return {"eval_run": latest}


@app.post("/api/v1/ai/evals/run")
async def run_ai_evals(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    res = await run_agent_eval_suite(persist=True)
    store.log_audit(user["email"], "run_agent_evals", None, {"score_pct": res["score_pct"], "passed": res["passed_cases"]})
    return {"eval_run": res}


@app.get("/api/v1/studies/{study_id}/agent/messages")
def get_agent_messages(study_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    _require_study(study_id, user)
    return {"messages": store.list_agent_messages(study_id)}


@app.delete("/api/v1/studies/{study_id}/agent/messages")
def reset_agent_messages(study_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, str]:
    _require_study(study_id, user)
    store.clear_agent_messages(study_id)
    return {"status": "cleared"}


@app.post("/api/v1/studies/{study_id}/agent/autostart")
async def agent_autostart(
    study_id: str,
    req: AutostartReq,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    study = _require_study(study_id, user)
    existing = store.list_agent_messages(study_id, limit=5)
    if existing and req.trigger == "open":
        return {"already_started": True, "messages": store.list_agent_messages(study_id)}
    res = await run_agent_autostart(study, trigger=req.trigger)
    store.log_audit(user["email"], "agent_autostart", study_id, {"trigger": req.trigger, "tools": [s["tool"] for s in res.get("tool_steps", [])]})
    return {"already_started": False, "reply": res, "messages": store.list_agent_messages(study_id)}


@app.post("/api/v1/studies/{study_id}/copilot")
async def copilot_ask(
    study_id: str,
    req: CopilotReq,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    study = _require_study(study_id, user)
    res = await run_agent_turn(
        study,
        req.question,
        history=req.history or None,
        persist=True,
        view_context=req.view_context,
        enable_web=req.enable_web,
    )
    store.log_audit(user["email"], "agent_turn", study_id, {"q": req.question[:120], "tools": [s["tool"] for s in res.get("tool_steps", [])]})
    return res


@app.post("/api/v1/studies/{study_id}/copilot/start")
async def copilot_ask_start(
    study_id: str,
    req: CopilotReq,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Launch an autonomous agent turn asynchronously so long NVIDIA NIM reasoning never hits 100s proxy timeouts."""
    study = _require_study(study_id, user)
    _prune_agent_jobs()
    job_id = f"job_{uuid.uuid4().hex[:12]}"
    now = time.time()
    job: dict[str, Any] = {
        "job_id": job_id,
        "study_id": study_id,
        "status": "RUNNING",
        "stage": "Thinking deeply with NVIDIA NIM...",
        "created_at": now,
        "result": None,
        "error": None,
    }
    _agent_jobs[job_id] = job

    def _on_stage(stage_text: str) -> None:
        job["stage"] = stage_text

    async def _runner() -> None:
        try:
            res = await run_agent_turn(
                study,
                req.question,
                history=req.history or None,
                persist=True,
                view_context=req.view_context,
                enable_web=req.enable_web,
                progress_cb=_on_stage,
            )
            job["result"] = res
            job["stage"] = "Completed"
            job["status"] = "COMPLETED"
            store.log_audit(
                user["email"],
                "agent_turn",
                study_id,
                {"q": req.question[:120], "tools": [s["tool"] for s in res.get("tool_steps", [])]},
            )
        except Exception as exc:
            job["error"] = f"{type(exc).__name__}: {exc}"
            job["status"] = "FAILED"

    asyncio.create_task(_runner())
    return {"job_id": job_id, "status": "RUNNING", "stage": job["stage"]}


@app.get("/api/v1/studies/{study_id}/copilot/jobs/{job_id}")
def copilot_job_status(
    study_id: str,
    job_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Lightweight in-memory poll for async agent job status (0 LLM calls, <5ms)."""
    _require_study(study_id, user)
    job = _agent_jobs.get(job_id)
    if not job or job.get("study_id") != study_id:
        raise HTTPException(status_code=404, detail="Agent job not found or expired")
    return {
        "job_id": job["job_id"],
        "status": job["status"],
        "stage": job["stage"],
        "elapsed_s": round(time.time() - float(job["created_at"]), 1),
        "result": job["result"] if job["status"] == "COMPLETED" else None,
        "error": job["error"],
    }


@app.get("/api/v1/studies/{study_id}/exports/{kind}")
def export_deliverable(
    study_id: str,
    kind: str,
    user: dict[str, Any] = Depends(get_current_user),
):
    study = _require_study(study_id, user)
    if not study.get("results"):
        raise HTTPException(status_code=400, detail="Run simulation before exporting deliverables")

    if kind == "schedule_patch":
        text = generate_schedule_patch(study)
        return PlainTextResponse(
            text,
            media_type="text/plain",
            headers={"Content-Disposition": f'attachment; filename="{study_id}_infill_schedule.inc"'},
        )
    if kind == "csv":
        text = generate_timeseries_csv(study)
        return PlainTextResponse(
            text,
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{study_id}_production_timeseries.csv"'},
        )
    if kind == "manifest":
        data = generate_manifest(study)
        return Response(
            content=json.dumps(data, indent=2),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{study_id}_manifest.json"'},
        )
    if kind == "pdf_brief":
        pdf_bytes = generate_pdf_brief(study)
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{study_id}_fdp_brief.pdf"'},
        )
    raise HTTPException(status_code=404, detail=f"Unknown export kind '{kind}'")
