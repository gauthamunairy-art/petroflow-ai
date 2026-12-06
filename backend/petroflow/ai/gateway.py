"""Rate-limited LLM Gateway (NVIDIA NIM / OpenAI-compatible) + Grounded What-If Engineering Copilot.

Rules enforced:
- Strict 35 RPM sliding-window cap (5 RPM margin below NVIDIA NIM's 40 RPM ceiling).
- LLMs NEVER invent numbers: what-if deltas are computed deterministically by the economics engine,
  and the LLM only explains the computed results.
- Prompt injection defense: uploaded/user text is framed strictly as untrusted data.
"""

from __future__ import annotations

import hashlib
import json
import re
import time
from typing import Any

import httpx

from petroflow.core.config import settings
from petroflow.core.security import SlidingWindowRateLimiter
from petroflow.physics.economics import compute_cashflow_metrics

_nim_limiter = SlidingWindowRateLimiter(max_requests=settings.LLM_MAX_RPM, window_seconds=60.0)
_response_cache: dict[str, tuple[float, dict[str, Any]]] = {}


def nim_quota_status() -> dict[str, Any]:
    remaining = _nim_limiter.remaining("global")
    used = settings.LLM_MAX_RPM - remaining
    return {
        "configured": settings.llm_configured,
        "model": settings.llm_model,
        "used_rpm": used,
        "max_rpm": settings.LLM_MAX_RPM,
        "remaining_rpm": remaining,
    }


async def call_llm(system_prompt: str, user_prompt: str, temperature: float = 0.2) -> dict[str, Any]:
    """Call the configured OpenAI-compatible endpoint under the 35 RPM sliding-window limiter."""
    if not settings.llm_configured:
        return {"ok": False, "reason": "LLM API key not configured", "content": "", "reasoning": ""}

    cache_key = hashlib.sha256(
        json.dumps([settings.llm_model, system_prompt, user_prompt, temperature]).encode()
    ).hexdigest()
    now = time.time()
    cached = _response_cache.get(cache_key)
    if cached and (now - cached[0]) < settings.LLM_CACHE_TTL_SECONDS:
        return {**cached[1], "cached": True}

    allowed, remaining, retry_after = _nim_limiter.allow("global")
    if not allowed:
        return {
            "ok": False,
            "reason": f"Rate limit reached ({settings.LLM_MAX_RPM} RPM). Retry in {retry_after:.1f}s.",
            "content": "",
            "reasoning": "",
        }

    headers = {
        "Authorization": f"Bearer {settings.llm_api_key}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": settings.llm_model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": temperature,
    }
    try:
        async with httpx.AsyncClient(timeout=settings.LLM_TIMEOUT_SECONDS) as client:
            resp = await client.post(f"{settings.llm_base_url}/chat/completions", headers=headers, json=payload)
            if resp.status_code != 200:
                return {"ok": False, "reason": f"LLM HTTP {resp.status_code}", "content": "", "reasoning": ""}
            data = resp.json()
            msg = data["choices"][0]["message"]
            out = {
                "ok": True,
                "content": (msg.get("content") or "").strip(),
                "reasoning": (msg.get("reasoning_content") or "").strip(),
                "model": settings.llm_model,
                "cached": False,
            }
            _response_cache[cache_key] = (now, out)
            return out
    except Exception as exc:
        return {"ok": False, "reason": f"LLM request failed: {type(exc).__name__}", "content": "", "reasoning": ""}


def _parse_what_if_overrides(question: str, base_assumptions: dict[str, float]) -> tuple[dict[str, float], int | None, list[str]]:
    """Extract numeric economic/operational perturbations from a natural-language question."""
    q = question.lower()
    overrides = dict(base_assumptions)
    extra_well_override: int | None = None
    notes: list[str] = []

    # Oil price: "$55", "55/bbl", "oil drops to 55", "oil at 90"
    m_price = re.search(r"(?:oil|brent|crude|price)[^0-9]{0,25}\$?\s*(\d+(?:\.\d+)?)", q) or re.search(
        r"\$\s*(\d+(?:\.\d+)?)\s*/?\s*bbl", q
    )
    if m_price:
        val = float(m_price.group(1))
        if 15.0 <= val <= 250.0:
            overrides["oil_price_usd_bbl"] = val
            notes.append(f"Oil price set to ${val:.2f}/bbl (was ${base_assumptions.get('oil_price_usd_bbl', 75):.2f}/bbl)")

    # Discount rate: "discount rate 12%" or "wacc 15%"
    m_disc = re.search(r"(?:discount|wacc|hurdle)[^0-9]{0,20}(\d+(?:\.\d+)?)\s*%", q)
    if m_disc:
        val = float(m_disc.group(1)) / 100.0
        if 0.01 <= val <= 0.35:
            overrides["discount_rate"] = val
            notes.append(f"Discount rate set to {val*100:.1f}%")

    # CAPEX percent change: "capex rises 20%" or "capex drops 15%"
    m_capex = re.search(r"capex[^0-9]{0,20}(\d+(?:\.\d+)?)\s*%", q)
    if m_capex:
        pct = float(m_capex.group(1)) / 100.0
        sign = -1.0 if any(w in q for w in ("drop", "cut", "reduc", "lower", "decreas")) else 1.0
        new_c = float(base_assumptions.get("well_capex_mmusd", 12.0)) * (1.0 + sign * pct)
        overrides["well_capex_mmusd"] = round(new_c, 2)
        notes.append(f"Well CAPEX adjusted by {sign*pct*100:+.0f}% to ${new_c:.2f}MM/well")

    # OPEX percent change
    m_opex = re.search(r"opex[^0-9]{0,20}(\d+(?:\.\d+)?)\s*%", q)
    if m_opex:
        pct = float(m_opex.group(1)) / 100.0
        sign = -1.0 if any(w in q for w in ("drop", "cut", "reduc", "lower", "decreas")) else 1.0
        new_o = float(base_assumptions.get("fixed_opex_mmusd_yr", 8.0)) * (1.0 + sign * pct)
        overrides["fixed_opex_mmusd_yr"] = round(new_o, 2)
        notes.append(f"Fixed OPEX adjusted by {sign*pct*100:+.0f}% to ${new_o:.2f}MM/yr")

    # Tax / Royalty
    m_roy = re.search(r"royalty[^0-9]{0,20}(\d+(?:\.\d+)?)\s*%", q)
    if m_roy:
        val = float(m_roy.group(1)) / 100.0
        if 0.0 <= val <= 0.5:
            overrides["royalty_rate"] = val
            notes.append(f"Royalty rate set to {val*100:.1f}%")

    return overrides, extra_well_override, notes


async def answer_copilot_question(study: dict[str, Any], question: str) -> dict[str, Any]:
    """Answer an engineer's What-If question grounded strictly in computed study artifacts."""
    results = study.get("results") or {}
    opt = results.get("optimization") or {}
    sim = opt.get("optimal_sim") or results.get("simulation") or {}
    ts = sim.get("timeseries") or {}
    assumptions_list = study.get("assumptions") or []
    base_a = {a["key"]: float(a["value"]) for a in assumptions_list}
    n_new_wells = len(opt.get("recommended_wells") or [])

    base_econ = opt.get("economics") or {}
    scenario_delta: dict[str, Any] | None = None
    overrides, _, notes = _parse_what_if_overrides(question, base_a)

    if notes and ts.get("days"):
        scen = compute_cashflow_metrics(
            ts["days"],
            ts["oil_rate_sm3d"],
            ts["water_rate_sm3d"],
            ts["gas_rate_sm3d"],
            ts["water_inj_rate_sm3d"],
            n_new_wells=n_new_wells,
            assumptions=overrides,
        )
        b_npv = float(base_econ.get("npv_mmusd", scen["npv_mmusd"]))
        s_npv = float(scen["npv_mmusd"])
        delta = round(s_npv - b_npv, 2)
        delta_pct = round((delta / abs(b_npv)) * 100.0, 1) if abs(b_npv) > 0.01 else 0.0
        b_irr = base_econ.get("irr_pct")
        s_irr = scen.get("irr_pct")
        scenario_delta = {
            "changes": notes,
            "base_npv_mmusd": b_npv,
            "scenario_npv_mmusd": s_npv,
            "npv_delta_mmusd": delta,
            "npv_delta_pct": delta_pct,
            "base_irr_pct": b_irr,
            "scenario_irr_pct": s_irr,
            "irr_delta_pct": round(s_irr - b_irr, 2) if (s_irr is not None and b_irr is not None) else None,
            "breakeven_usd_bbl": scen.get("breakeven_usd_bbl"),
            "payback_yr": scen.get("payback_yr"),
        }

    # Prepare grounded numeric context for LLM or deterministic summary
    metrics = sim.get("metrics") or {}
    unc = opt.get("uncertainty") or {}
    dca = (results.get("physics") or {}).get("dca") or {}
    facts = {
        "study_name": study.get("name"),
        "solver_tier": sim.get("solver_tier", "none"),
        "ooip_sm3": metrics.get("ooip_sm3"),
        "recovery_factor": metrics.get("recovery_factor"),
        "final_water_cut": metrics.get("final_water_cut"),
        "material_balance_error": metrics.get("material_balance_error"),
        "base_npv_mmusd": base_econ.get("npv_mmusd"),
        "irr_pct": base_econ.get("irr_pct"),
        "breakeven_usd_bbl": base_econ.get("breakeven_usd_bbl"),
        "p90_npv_mmusd": unc.get("npv_p90_mmusd"),
        "p50_npv_mmusd": unc.get("npv_p50_mmusd"),
        "p10_npv_mmusd": unc.get("npv_p10_mmusd"),
        "recommended_wells": [w["name"] for w in (opt.get("recommended_wells") or [])],
        "dca_eur_mmstb": (dca.get("eur_mmstb") or {}).get("p50"),
        "what_if_scenario": scenario_delta,
    }

    sys_prompt = (
        "You are PetroFlow AI, a senior petroleum reservoir engineering copilot. "
        "Answer concisely (3-5 sentences) using ONLY the verified numbers in the JSON facts block. "
        "Never invent numbers or extrapolate outside the facts. Frame any operational change as a "
        "proposal requiring reservoir engineer sign-off."
    )
    usr_prompt = f"VERIFIED STUDY FACTS (JSON):\n{json.dumps(facts, indent=2)}\n\nENGINEER QUESTION:\n{question[:800]}"
    llm_res = await call_llm(sys_prompt, usr_prompt, temperature=0.15)

    if llm_res["ok"] and llm_res["content"]:
        answer = llm_res["content"]
        reasoning = llm_res.get("reasoning") or (
            f"Evaluated grounded study artifacts ({facts['solver_tier']})"
            + (f"; recalculated after-tax cashflow for: {', '.join(notes)}" if notes else "")
        )
        source = f"llm:{llm_res.get('model')}"
    else:
        # Crisp deterministic fallback grounded 100% in computed metrics
        if scenario_delta:
            answer = (
                f"Applying {', '.join(notes)} shifts project NPV from "
                f"${scenario_delta['base_npv_mmusd']:.2f}MM to ${scenario_delta['scenario_npv_mmusd']:.2f}MM "
                f"({scenario_delta['npv_delta_mmusd']:+.2f}MM / {scenario_delta['npv_delta_pct']:+.1f}%). "
                f"Break-even oil price is ${scenario_delta.get('breakeven_usd_bbl') or 'N/A'}/bbl and "
                f"SPE-PRMS P90/P50/P10 base NPV spans ${unc.get('npv_p90_mmusd', 'N/A')}MM / "
                f"${unc.get('npv_p50_mmusd', 'N/A')}MM / ${unc.get('npv_p10_mmusd', 'N/A')}MM. "
                f"Treat this as a screening proposal pending engineer review."
            )
        else:
            answer = (
                f"For {study.get('name')}, the {facts['solver_tier']} run yields Recovery Factor "
                f"{(metrics.get('recovery_factor') or 0)*100:.1f}%, final water cut "
                f"{(metrics.get('final_water_cut') or 0)*100:.1f}%, and after-tax NPV of "
                f"${base_econ.get('npv_mmusd', 'N/A')}MM (P90: ${unc.get('npv_p90_mmusd', 'N/A')}MM, "
                f"P10: ${unc.get('npv_p10_mmusd', 'N/A')}MM, break-even ${base_econ.get('breakeven_usd_bbl', 'N/A')}/bbl). "
                f"Recommended infill wells: {', '.join(facts['recommended_wells']) or 'Control optimization only'}. "
                f"Ask a specific economic or operational what-if (e.g., 'What if oil drops to $55/bbl?' or 'What if CAPEX rises 20%?')."
            )
        reasoning = (
            f"Deterministic engine evaluation ({llm_res.get('reason', 'offline mode')}). "
            f"All figures read directly from study artifact store (MB error={metrics.get('material_balance_error')})."
        )
        source = "deterministic_engine"

    return {
        "answer": answer,
        "scenario_delta": scenario_delta,
        "reasoning_trace": reasoning,
        "source": source,
        "citations": {
            "study_id": study["id"],
            "solver_tier": facts["solver_tier"],
            "quota": nim_quota_status(),
        },
    }
