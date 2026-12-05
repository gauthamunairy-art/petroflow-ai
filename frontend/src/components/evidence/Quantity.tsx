"use client";

import { QuantityDto, Tier } from "@/lib/api/types";
import { AlertTriangle, CheckCircle2, Cpu, User } from "lucide-react";

export function displayQuantity(q: QuantityDto, digits = 4) {
  const v = q.value;
  if (v === null || Array.isArray(v) || !Number.isFinite(v)) {
    return {
      text: "Not available",
      unit: q.unit,
      missing: true,
      reason: q.reason_missing ?? (Array.isArray(v) ? "series, not a scalar" : "no value from backend"),
    };
  }
  if (v === 0) return { text: "0", unit: q.unit, missing: false };
  const tiny = Math.abs(v) < 1e-3;
  const text = new Intl.NumberFormat("en-US", {
    maximumSignificantDigits: digits,
    notation: tiny ? "scientific" : "standard",
  }).format(v);
  return { text, unit: q.unit, missing: false };
}

const TIER_STYLES: Record<Tier, { label: string; cls: string }> = {
  simulator: { label: "Simulator", cls: "border-solid border-emerald/50 bg-emerald/10 text-emerald-300" },
  measured: { label: "Measured", cls: "border-solid border-sky-400/50 bg-sky-400/10 text-sky-300" },
  analytic_model: { label: "Analytic", cls: "border-solid border-slate-400/40 bg-slate-800 text-slate-200" },
  correlation: { label: "Correlation", cls: "border-dotted border-cyan-400/60 bg-cyan-950/40 text-cyan-300" },
  user_input: { label: "User input", cls: "border-solid border-indigo-400/50 bg-indigo-950/40 text-indigo-300" },
  surrogate: { label: "Surrogate", cls: "border-dashed border-amber/60 bg-amber/10 text-amber-300" },
  assumption: { label: "Assumption", cls: "border border-amber/50 tier-hatched text-amber-200" },
  llm_extracted: { label: "Unconfirmed LLM", cls: "border border-rose/60 tier-hatched text-rose-200" },
};

export function Quantity({
  data,
  onInspect,
}: {
  data: QuantityDto;
  onInspect?: (q: QuantityDto) => void;
}) {
  const shown = displayQuantity(data);
  const tier = TIER_STYLES[data.tier];
  const unconfirmed = data.tier === "llm_extracted" && !data.confirmed;

  return (
    <button
      type="button"
      onClick={() => onInspect?.(data)}
      className="inline-flex flex-wrap items-center gap-1.5 rounded-md border border-slate-700/60 bg-panel px-2 py-1 text-left transition hover:border-accent/60"
      aria-label={`${shown.text} ${shown.unit}, tier ${tier.label}${unconfirmed ? ", unconfirmed" : ""}`}
    >
      <span className="font-mono text-sm font-semibold tabular-nums text-slate-50">
        {shown.text}
      </span>
      {!shown.missing && <span className="font-mono text-xs text-slate-400">{shown.unit}</span>}
      <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium border ${tier.cls}`}>
        {data.tier === "simulator" && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
        {data.tier === "surrogate" && <Cpu className="h-3 w-3" aria-hidden="true" />}
        {data.tier === "user_input" && <User className="h-3 w-3" aria-hidden="true" />}
        {unconfirmed && <AlertTriangle className="h-3 w-3" aria-hidden="true" />}
        {unconfirmed ? "Unconfirmed" : tier.label}
      </span>
      {data.validity !== "inside" && (
        <span className="rounded border border-amber/50 bg-amber/15 px-1.5 py-0.5 text-[11px] text-amber-300">
          {data.validity}
        </span>
      )}
    </button>
  );
}
