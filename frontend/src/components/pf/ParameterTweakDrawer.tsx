'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  SlidersHorizontal,
  Sparkles,
  RotateCcw,
  RefreshCw,
  Send,
  CheckCircle2,
} from 'lucide-react';
import { AgentOptimumRecord, AssumptionItem, fmtCompactNum, fmtCurrencyMM, fmtRate } from '@/lib/v2api';
import { usePFStore } from '@/lib/pfStore';

type ParamGroup = 'all' | 'pressure' | 'fluid' | 'rock' | 'economics';

const GROUP_META: { id: ParamGroup; label: string }[] = [
  { id: 'all', label: 'All Source Values' },
  { id: 'pressure', label: 'Pressure & BHP' },
  { id: 'fluid', label: 'Oil / Gas / Condensate' },
  { id: 'rock', label: 'Rock & 3D Grid' },
  { id: 'economics', label: 'Economics' },
];

const KEY_TO_GROUP: Record<string, Exclude<ParamGroup, 'all'>> = {
  init_pressure_bar: 'pressure',
  min_bhp_bar: 'pressure',
  max_inj_bhp_bar: 'pressure',
  gor_sm3_sm3: 'fluid',
  cgr_bbl_mmscf: 'fluid',
  oil_visc_cp: 'fluid',
  water_visc_cp: 'fluid',
  bo_init: 'fluid',
  porosity: 'rock',
  permeability_md: 'rock',
  thickness_m: 'rock',
  swi: 'rock',
  sor: 'rock',
  oil_price_usd_bbl: 'economics',
  gas_price_usd_mscf: 'economics',
  discount_rate: 'economics',
  royalty_rate: 'economics',
  tax_rate: 'economics',
  well_capex_mmusd: 'economics',
  fixed_opex_mmusd_yr: 'economics',
  var_oil_opex_usd_bbl: 'economics',
  var_water_opex_usd_bbl: 'economics',
  water_inj_opex_usd_bbl: 'economics',
};

const STEP_MAP: Record<string, number> = {
  porosity: 0.005,
  swi: 0.01,
  sor: 0.01,
  discount_rate: 0.005,
  royalty_rate: 0.005,
  tax_rate: 0.01,
  oil_visc_cp: 0.1,
  water_visc_cp: 0.05,
  bo_init: 0.02,
  init_pressure_bar: 5,
  min_bhp_bar: 5,
  max_inj_bhp_bar: 5,
  permeability_md: 10,
  thickness_m: 1,
  gor_sm3_sm3: 10,
  cgr_bbl_mmscf: 5,
  oil_price_usd_bbl: 1,
  gas_price_usd_mscf: 0.25,
  well_capex_mmusd: 0.5,
  fixed_opex_mmusd_yr: 0.5,
};

function defaultRange(item: AssumptionItem): [number, number] {
  const lo = item.min ?? 0;
  const hi = item.max ?? Math.max(100, item.value * 2.5);
  // Keep slider ergonomically zoomed for permeability & oil viscosity while respecting exact numeric input
  if (item.key === 'permeability_md') return [1, Math.max(3000, Math.ceil(item.value * 2.5))];
  if (item.key === 'oil_visc_cp') return [0.2, Math.max(25, Math.ceil(item.value * 4))];
  return [lo, hi];
}

export function ParameterTweakDrawer() {
  const open = usePFStore((s) => s.tweakDrawerOpen);
  const title = usePFStore((s) => s.tweakDrawerTitle);
  const focusGroup = usePFStore((s) => s.tweakDrawerFocusGroup);
  const closeDrawer = usePFStore((s) => s.closeTweakDrawer);
  const activeStudy = usePFStore((s) => s.activeStudy);
  const unitMode = usePFStore((s) => s.unitMode);
  const tweakBusy = usePFStore((s) => s.tweakBusy);
  const tweakParameters = usePFStore((s) => s.tweakParameters);
  const optimizeParameters = usePFStore((s) => s.optimizeParameters);
  const resetToOptimum = usePFStore((s) => s.resetToOptimum);
  const sendMessage = usePFStore((s) => s.sendMessage);

  const [tab, setTab] = useState<ParamGroup>('all');
  const [liveSync, setLiveSync] = useState(true);
  const [draft, setDraft] = useState<Record<string, number>>({});
  const [agentPrompt, setAgentPrompt] = useState('');
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const assumptions = useMemo(() => activeStudy?.assumptions ?? [], [activeStudy]);
  const agentOpt: AgentOptimumRecord | null = (activeStudy?.results?.agent_optimum as AgentOptimumRecord | undefined) ?? null;

  useEffect(() => {
    if (open) setTab(focusGroup);
  }, [open, focusGroup]);

  useEffect(() => {
    const next: Record<string, number> = {};
    for (const a of assumptions) next[a.key] = Number(a.value);
    setDraft(next);
  }, [assumptions]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeDrawer();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, closeDrawer]);

  if (!open) return null;

  const optMap = agentOpt?.assumptions ?? {};
  const modifiedCount = assumptions.filter((a) => {
    const ov = optMap[a.key];
    if (ov === undefined) return false;
    const cur = draft[a.key] ?? a.value;
    return Math.abs(cur - ov) > Math.max(1e-3, Math.abs(ov) * 0.002);
  }).length;

  const sim = activeStudy?.results?.optimization?.optimal_sim ?? activeStudy?.results?.simulation;
  const ts = sim?.timeseries;
  const econ = activeStudy?.results?.optimization?.economics;
  const metrics = sim?.metrics;

  const peakOil = ts?.oil_rate_sm3d?.length ? Math.max(...ts.oil_rate_sm3d) : 0;
  const peakGas = ts?.gas_rate_sm3d?.length ? Math.max(...ts.gas_rate_sm3d) : 0;
  const peakWat = ts?.water_rate_sm3d?.length ? Math.max(...ts.water_rate_sm3d) : 0;
  const condArr = (ts as Record<string, number[] | undefined> | undefined)?.condensate_rate_sm3d;
  const peakCond = condArr?.length ? Math.max(...condArr) : 0;
  const finalPressBar = ts?.avg_pressure_bar?.length ? ts.avg_pressure_bar[ts.avg_pressure_bar.length - 1] ?? 0 : 0;
  const rfPct = ((metrics?.recovery_factor ?? 0) * 100).toFixed(1);
  const npvM = Number(econ?.npv_mmusd ?? 0);

  const oilDisp = fmtRate(peakOil, unitMode);
  const watDisp = fmtRate(peakWat, unitMode);
  const condDisp = fmtRate(peakCond, unitMode);
  const gasVal = unitMode === 'FIELD' ? Math.round((peakGas * 35.3147) / 1000) : Math.round(peakGas);
  const gasUnit = unitMode === 'FIELD' ? 'Mscf/d' : 'Sm³/d';
  const pressVal = unitMode === 'FIELD' ? Math.round(finalPressBar * 14.5038) : Math.round(finalPressBar);
  const pressUnit = unitMode === 'FIELD' ? 'psia' : 'bar';

  const optNpv = agentOpt?.kpis?.npv_mmusd;
  const npvDelta = optNpv !== undefined ? npvM - optNpv : null;

  const filtered = assumptions.filter((a) => tab === 'all' || KEY_TO_GROUP[a.key] === tab);

  const handleParamChange = (key: string, val: number) => {
    if (!Number.isFinite(val)) return;
    const next = { ...draft, [key]: val };
    setDraft(next);
    if (liveSync) {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        tweakParameters({ [key]: val });
      }, 380);
    }
  };

  const handleApplyAll = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    tweakParameters(draft);
  };

  const handleAskAgentTune = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agentPrompt.trim()) return;
    const q = agentPrompt.trim();
    setAgentPrompt('');
    closeDrawer();
    await sendMessage('simulate', q);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      style={{ backgroundColor: 'var(--c-scrim)', backdropFilter: 'blur(4px)' }}
      onClick={closeDrawer}
      role="dialog"
      aria-modal="true"
      aria-label="Source Values and Live Parameter Tweak Drawer"
    >
      <div
        className="flex h-[100dvh] w-full max-w-[540px] flex-col border-l border-line-strong bg-panel text-ink"
        style={{ boxShadow: 'var(--shadow-modal)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-flow text-on-flow">
              <SlidersHorizontal className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-[15px] font-bold text-ink truncate">
                Source Values &amp; Live Tweak
              </h2>
              <p className="text-[11px] text-slate truncate">
                {title} · {activeStudy?.name ?? 'Active Study'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeDrawer}
            aria-label="Close parameter drawer"
            className="flex h-7 w-7 items-center justify-center rounded-[8px] text-slate hover:bg-raised hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Live Outcome Strip (Oil / Gas / Water / Condensate / Pressure / RF / NPV) */}
        <div className="border-b border-line bg-basin/65 px-5 py-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate">
              Live Simulated Outcomes
            </span>
            <div className="flex items-center gap-2">
              {tweakBusy ? (
                <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-gold">
                  <RefreshCw className="h-3 w-3 animate-spin" />
                  Rebuilding 3D &amp; graphs...
                </span>
              ) : modifiedCount === 0 ? (
                <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-flow-soft">
                  <CheckCircle2 className="h-3 w-3" />
                  At Agent Optimum
                </span>
              ) : (
                <span className="font-mono text-[10.5px] text-gas">
                  {modifiedCount} param{modifiedCount === 1 ? '' : 's'} tweaked
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 font-mono">
            <div className="rounded-[9px] border border-line bg-panel px-2 py-1.5" title={`${oilDisp.val.toLocaleString()} ${oilDisp.unit}`}>
              <div className="text-[9px] text-slate">Oil</div>
              <div className="text-[11px] font-bold text-ink tabular-nums whitespace-nowrap">{fmtCompactNum(oilDisp.val)}</div>
              <div className="text-[8.5px] text-muted">{oilDisp.unit}</div>
            </div>
            <div className="rounded-[9px] border border-line bg-panel px-2 py-1.5" title={`${gasVal.toLocaleString()} ${gasUnit}`}>
              <div className="text-[9px] text-slate">Gas</div>
              <div className="text-[11px] font-bold text-gas tabular-nums whitespace-nowrap">{fmtCompactNum(gasVal)}</div>
              <div className="text-[8.5px] text-muted">{gasUnit}</div>
            </div>
            <div className="rounded-[9px] border border-line bg-panel px-2 py-1.5" title={`${condDisp.val.toLocaleString()} ${condDisp.unit}`}>
              <div className="text-[9px] text-slate">Condensate</div>
              <div className="text-[11px] font-bold text-gold tabular-nums whitespace-nowrap">{fmtCompactNum(condDisp.val)}</div>
              <div className="text-[8.5px] text-muted">{condDisp.unit}</div>
            </div>
            <div className="rounded-[9px] border border-line bg-panel px-2 py-1.5" title={`${watDisp.val.toLocaleString()} ${watDisp.unit}`}>
              <div className="text-[9px] text-slate">Water</div>
              <div className="text-[11px] font-bold text-water tabular-nums whitespace-nowrap">{fmtCompactNum(watDisp.val)}</div>
              <div className="text-[8.5px] text-muted">{watDisp.unit}</div>
            </div>
            <div className="rounded-[9px] border border-line bg-panel px-2 py-1.5" title={`${pressVal.toLocaleString()} ${pressUnit}`}>
              <div className="text-[9px] text-slate">Pressure</div>
              <div className="text-[11px] font-bold text-ink tabular-nums whitespace-nowrap">{pressVal.toLocaleString()}</div>
              <div className="text-[8.5px] text-muted">{pressUnit}</div>
            </div>
            <div className="rounded-[9px] border border-line bg-panel px-2 py-1.5" title={`NPV ${fmtCurrencyMM(npvM)} · RF ${rfPct}%`}>
              <div className="text-[9px] text-slate">NPV / RF</div>
              <div className="text-[11px] font-bold text-flow-soft tabular-nums whitespace-nowrap">{fmtCurrencyMM(npvM)}</div>
              <div className="text-[8.5px] text-muted whitespace-nowrap">
                {rfPct}% {npvDelta !== null && Math.abs(npvDelta) >= 0.5 ? `(${fmtCurrencyMM(npvDelta, true)})` : ''}
              </div>
            </div>
          </div>

          {/* Primary Action Bar: Find Optimum + Reset to Optimum + Live Sync */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={tweakBusy}
                onClick={optimizeParameters}
                className="pf-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] disabled:opacity-50"
              >
                <Sparkles className="h-3 w-3" />
                <span>Find Agent Optimum</span>
              </button>
              <button
                type="button"
                disabled={tweakBusy || !agentOpt}
                onClick={resetToOptimum}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-45 ${
                  modifiedCount > 0
                    ? 'border-gold bg-raised text-gold hover:bg-flow hover:text-on-flow'
                    : 'border-line bg-panel text-slate hover:text-ink'
                }`}
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset to Agent Optimum</span>
              </button>
            </div>

            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate cursor-pointer select-none">
              <input
                type="checkbox"
                checked={liveSync}
                onChange={(e) => setLiveSync(e.target.checked)}
                className="accent-[var(--c-flow)]"
              />
              <span>Live update</span>
            </label>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-line px-5 py-2">
          {GROUP_META.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => setTab(g.id)}
              className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                tab === g.id
                  ? 'bg-flow text-on-flow'
                  : 'text-slate hover:bg-raised hover:text-ink'
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>

        {/* Parameter Sliders & Source Table */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {agentOpt?.rationale && (
            <div className="rounded-[12px] border border-line bg-basin/60 px-3.5 py-2.5 text-[11px] leading-relaxed text-slate">
              <span className="font-semibold text-flow-soft">Agent Optimum: </span>
              {agentOpt.rationale}
            </div>
          )}

          {filtered.map((item) => {
            const val = draft[item.key] ?? item.value;
            const optVal = optMap[item.key];
            const isModified = optVal !== undefined && Math.abs(val - optVal) > Math.max(1e-3, Math.abs(optVal) * 0.002);
            const [lo, hi] = defaultRange(item);
            const step = STEP_MAP[item.key] ?? 1;

            return (
              <div
                key={item.key}
                className={`rounded-[12px] border p-3 transition-colors ${
                  isModified ? 'border-gold/50 bg-raised/50' : 'border-line bg-basin/45'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-ink truncate">{item.label}</div>
                    <div className="flex items-center gap-2 text-[10px] font-mono text-slate">
                      <span>{item.key}</span>
                      {optVal !== undefined && (
                        <span className="text-flow-soft">· Opt: {optVal} {item.unit}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {isModified && optVal !== undefined && (
                      <button
                        type="button"
                        onClick={() => handleParamChange(item.key, optVal)}
                        title={`Reset ${item.label} to Agent Optimum (${optVal})`}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-gold hover:bg-raised"
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                    )}
                    <input
                      type="number"
                      step={step}
                      min={item.min ?? undefined}
                      max={item.max ?? undefined}
                      value={val}
                      onChange={(e) => handleParamChange(item.key, parseFloat(e.target.value))}
                      aria-label={item.label}
                      className="w-20 rounded-[8px] border border-line bg-panel px-2 py-1 text-right font-mono text-[11px] text-ink focus:border-flow focus:outline-none"
                    />
                    <span className="w-16 text-[10px] font-mono text-slate truncate">{item.unit}</span>
                  </div>
                </div>

                <input
                  type="range"
                  min={lo}
                  max={hi}
                  step={step}
                  value={Math.min(hi, Math.max(lo, val))}
                  onChange={(e) => handleParamChange(item.key, parseFloat(e.target.value))}
                  aria-label={`${item.label} slider`}
                  className="w-full accent-[var(--c-flow)] cursor-pointer"
                />
              </div>
            );
          })}
        </div>

        {/* Footer: Manual Apply + Direct Agent Tweak Prompt */}
        <div className="border-t border-line bg-panel px-5 py-3 space-y-2.5">
          {!liveSync && (
            <button
              type="button"
              disabled={tweakBusy}
              onClick={handleApplyAll}
              className="pf-btn-primary w-full py-2 text-xs"
            >
              {tweakBusy ? 'Rebuilding 3D Model & Charts...' : 'Apply Tweaks & Rebuild Live'}
            </button>
          )}
          <form onSubmit={handleAskAgentTune} className="flex items-center gap-2">
            <input
              value={agentPrompt}
              onChange={(e) => setAgentPrompt(e.target.value)}
              placeholder="Or prompt Agent: e.g. 'Set reservoir pressure 340 bar, CGR 60 and rebuild'"
              className="flex-1 rounded-[10px] border border-line bg-basin px-3 py-2 text-[11.5px] text-ink placeholder:text-slate focus:border-flow focus:outline-none"
            />
            <button
              type="submit"
              disabled={!agentPrompt.trim()}
              aria-label="Ask Agent to tweak parameters"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-flow text-on-flow disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
