'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { CheckCircle2, AlertTriangle, RefreshCw, ShieldCheck } from 'lucide-react';
import { PetroFlowShell } from '@/components/pf/PetroFlowShell';
import { EChartBox, useChartPalette } from '@/components/pf/EChartBox';
import { AIExplainer } from '@/components/pf/AIExplainer';
import { MathSym, MetricFormulaPopover } from '@/components/pf/MetricFormulaPopover';
import { usePFStore } from '@/lib/pfStore';
import { api, fmtCurrencyMM, fmtExactCurrencyMM, fmtRate } from '@/lib/v2api';

export function HistoryMatchScreen() {
  const pal = useChartPalette();
  const activeStudy = usePFStore((s) => s.activeStudy);
  const activeStudyId = usePFStore((s) => s.activeStudyId);
  const unitMode = usePFStore((s) => s.unitMode);
  const sendMessage = usePFStore((s) => s.sendMessage);
  const selectStudy = usePFStore((s) => s.selectStudy);

  const [hmBusy, setHmBusy] = useState(false);
  const [hmError, setHmError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'match' | 'uncertainty' | 'validation'>('match');
  const [validation, setValidation] = useState<{
    status: string;
    passed_count: number;
    total_checks: number;
    engine_tier: string;
    note: string;
    checks: { id: string; name: string; passed: boolean; measured: string; reference: string; error_pct: number; tolerance: string; source: string }[];
  } | null>(null);

  useEffect(() => {
    api
      .getValidation()
      .then((r) => setValidation(r.validation))
      .catch(() => null);
  }, []);

  const hm = activeStudy?.results?.history_match;
  const unc = activeStudy?.results?.optimization?.uncertainty;
  const tornadoDrivers: any[] = activeStudy?.results?.optimization?.tornado || [];
  const initQc = activeStudy?.results?.init_qc;

  const p90 = unc?.npv_p90_mmusd ?? activeStudy?.summary?.p90_npv_mmusd ?? 0;
  const p50 = unc?.npv_p50_mmusd ?? activeStudy?.summary?.p50_npv_mmusd ?? 0;
  const p10 = unc?.npv_p10_mmusd ?? activeStudy?.summary?.p10_npv_mmusd ?? 0;
  const realizations = unc?.n_realizations ?? 500;
  const resMembers = unc?.n_reservoir_members ?? 1;
  const resVarPct = unc?.reservoir_variance_pct ?? 50;
  const econVarPct = unc?.economic_variance_pct ?? 50;

  const handleRunEsmda = async () => {
    if (!activeStudyId) return;
    setHmBusy(true);
    setHmError(null);
    try {
      await api.runHistoryMatch(activeStudyId, { n_ensemble: 14, n_assim: 4, seed: 42 });
      await selectStudy(activeStudyId);
    } catch (e) {
      setHmError(e instanceof Error ? e.message : 'ES-MDA History Match failed');
    } finally {
      setHmBusy(false);
    }
  };

  // 1. Observed Points vs Posterior P10-P50-P90 Ensemble Band Chart
  const hmSeriesOpt: EChartsOption = useMemo(() => {
    const ser = hm?.series;
    const rateUnit = unitMode === 'FIELD' ? 'stb/d' : 'Sm³/d';
    if (!ser || !ser.days?.length) {
      return {
        backgroundColor: 'transparent',
        title: { text: 'No observed production history uploaded for this study', left: 'center', top: 'middle', textStyle: { color: pal.slate, fontSize: 12 } },
      };
    }
    const xLabels = ser.days.map((d: number) => `${(d / 365.25).toFixed(1)}y`);
    const obs = ser.obs_oil_sm3d.map((v: number) => fmtRate(v, unitMode).val);
    const p90Line = ser.post_p90_sm3d.map((v: number) => fmtRate(v, unitMode).val);
    const p50Line = ser.post_p50_sm3d.map((v: number) => fmtRate(v, unitMode).val);
    const p10Line = ser.post_p10_sm3d.map((v: number) => fmtRate(v, unitMode).val);
    const holdIdx =
      ser.holdout_start_day != null
        ? ser.days.findIndex((d: number) => d >= ser.holdout_start_day)
        : -1;

    return {
      backgroundColor: 'transparent',
      grid: { left: 54, right: 16, top: 38, bottom: 26 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      legend: { top: 2, left: 48, itemGap: 14, textStyle: { color: pal.slate, fontSize: 10 } },
      xAxis: { type: 'category', data: xLabels, axisLabel: { color: pal.slate, fontSize: 9 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', name: rateUnit, nameTextStyle: { color: pal.slate, fontSize: 9, padding: [0, 0, 4, 0] }, axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [
        { name: 'P10', type: 'line', data: p10Line, smooth: true, symbol: 'none', lineStyle: { color: pal.water, width: 1, type: 'dashed', opacity: 0.7 } },
        { name: 'P90', type: 'line', data: p90Line, smooth: true, symbol: 'none', lineStyle: { color: pal.water, width: 1, type: 'dashed', opacity: 0.7 } },
        {
          name: 'P50 Match',
          type: 'line',
          data: p50Line,
          smooth: true,
          symbol: 'none',
          lineStyle: { color: pal.flow, width: 2.4 },
          markLine:
            holdIdx >= 0
              ? {
                  silent: true,
                  symbol: 'none',
                  label: {
                    formatter: 'Hold-out →',
                    position: 'insideStartTop',
                    distance: 8,
                    color: pal.gold,
                    fontSize: 9.5,
                    fontWeight: 600,
                  },
                  lineStyle: { color: pal.gold, type: 'dashed', width: 1.5 },
                  data: [{ xAxis: holdIdx }],
                }
              : undefined,
        },
        { name: 'Observed', type: 'scatter', data: obs, symbolSize: 6.5, itemStyle: { color: pal.ink, borderColor: pal.gold, borderWidth: 1 } },
      ],
    };
  }, [hm, unitMode, pal]);

  // 2. ES-MDA Assimilation Convergence Chart
  const convOpt: EChartsOption = useMemo(() => {
    const conv: any[] = hm?.convergence || [];
    if (!conv.length) {
      return {
        backgroundColor: 'transparent',
        title: { text: 'Upload production history to track ES-MDA misfit reduction', left: 'center', top: 'middle', textStyle: { color: pal.slate, fontSize: 11 } },
      };
    }
    return {
      backgroundColor: 'transparent',
      grid: { left: 46, right: 16, top: 28, bottom: 26 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'category', data: conv.map((c) => c.label), axisLabel: { color: pal.slate, fontSize: 9 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', name: 'Misfit (σ)', nameTextStyle: { color: pal.slate, fontSize: 9 }, axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [
        {
          name: 'Normalized RMS Misfit',
          type: 'line',
          data: conv.map((c) => c.nrms_misfit),
          smooth: true,
          symbolSize: 7,
          lineStyle: { color: pal.flow, width: 2.2 },
          itemStyle: { color: pal.gold },
          markLine: {
            silent: true,
            symbol: 'none',
            label: {
              formatter: 'Gate ≤ 1.5σ',
              position: 'insideEndTop',
              distance: 4,
              color: '#4ade80',
              fontSize: 9.5,
              fontWeight: 600,
            },
            lineStyle: { color: '#4ade80', type: 'dashed', width: 1.2 },
            data: [{ yAxis: 1.5 }],
          },
        },
      ],
    };
  }, [hm, pal]);

  // 2b. Observed vs Simulated 45-degree Parity Plot (§6.4)
  const parityOpt: EChartsOption = useMemo(() => {
    const ser = hm?.series;
    const rateUnit = unitMode === 'FIELD' ? 'stb/d' : 'Sm³/d';
    if (!ser || !ser.obs_oil_sm3d?.length || !ser.post_p50_sm3d?.length) {
      return {
        backgroundColor: 'transparent',
        title: { text: 'Upload production history for 45° Parity Plot', left: 'center', top: 'middle', textStyle: { color: pal.slate, fontSize: 11 } },
      };
    }
    const pts = ser.obs_oil_sm3d.map((o: number, i: number) => [
      fmtRate(o, unitMode).val,
      fmtRate(ser.post_p50_sm3d[i] ?? 0, unitMode).val,
    ]);
    const maxV = Math.max(10, ...pts.flatMap((p: number[]) => p));
    return {
      backgroundColor: 'transparent',
      grid: { left: 52, right: 16, top: 24, bottom: 32 },
      tooltip: {
        trigger: 'item',
        backgroundColor: pal.tooltipBg,
        borderColor: pal.tooltipBorder,
        textStyle: { color: '#F2F4F8', fontSize: 10 },
        formatter: (p: any) => `Obs: ${p.value[0]} ${rateUnit}<br/>Sim P50: ${p.value[1]} ${rateUnit}`,
      },
      xAxis: { type: 'value', name: `Observed (${rateUnit})`, nameLocation: 'middle', nameGap: 20, min: 0, max: Math.ceil(maxV * 1.05), nameTextStyle: { color: pal.slate, fontSize: 9 }, axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', name: `Simulated`, min: 0, max: Math.ceil(maxV * 1.05), nameTextStyle: { color: pal.slate, fontSize: 9 }, axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [
        { name: '45° Perfect Fit', type: 'line', data: [[0, 0], [maxV, maxV]], symbol: 'none', lineStyle: { color: '#4ade80', type: 'dashed', width: 1.4 } },
        { name: 'Obs vs P50', type: 'scatter', data: pts, symbolSize: 6.5, itemStyle: { color: pal.flow, borderColor: pal.gold, borderWidth: 1 } },
      ],
    };
  }, [hm, unitMode, pal]);

  // 2c. Normalized Residual Histogram (sim - obs)/sigma (§6.4)
  const residHistOpt: EChartsOption = useMemo(() => {
    const res: number[] = hm?.series?.residuals_sigma || [];
    if (!res.length) {
      return {
        backgroundColor: 'transparent',
        title: { text: 'Upload production history for residual distribution', left: 'center', top: 'middle', textStyle: { color: pal.slate, fontSize: 11 } },
      };
    }
    const edges = [-3, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 3];
    const labels: string[] = [];
    const counts: number[] = [];
    for (let i = 0; i < edges.length - 1; i++) {
      const lo = edges[i] ?? -3;
      const hi = edges[i + 1] ?? 3;
      labels.push(`${lo}..${hi}σ`);
      counts.push(res.filter((v) => (i === 0 ? v <= hi : i === edges.length - 2 ? v > lo : v > lo && v <= hi)).length);
    }
    return {
      backgroundColor: 'transparent',
      grid: { left: 42, right: 14, top: 22, bottom: 32 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'category', data: labels, axisLabel: { color: pal.slate, fontSize: 8.5, rotate: 24 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', name: 'Count', nameTextStyle: { color: pal.slate, fontSize: 9 }, axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [
        {
          name: 'Residuals (sim-obs)/σ',
          type: 'bar',
          data: counts.map((c, idx) => ({
            value: c,
            itemStyle: { color: idx >= 2 && idx <= 7 ? pal.flow : pal.gold, borderRadius: [4, 4, 0, 0] },
          })),
        },
      ],
    };
  }, [hm, pal]);

  // 3. Re-Simulated Scenario NPV Distribution
  const speBarOpt: EChartsOption = useMemo(
    () => ({
      backgroundColor: 'transparent',
      grid: { left: 60, right: 18, top: 18, bottom: 26 },
      tooltip: { trigger: 'axis', valueFormatter: (v) => fmtCurrencyMM(Number(v)), backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'category', data: ['P90 (Low)', 'P50 (Best)', 'P10 (High)'], axisLabel: { color: pal.ink, fontSize: 10 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: {
        type: 'value',
        name: 'After-Tax NPV',
        nameTextStyle: { color: pal.slate, fontSize: 9 },
        axisLabel: { color: pal.slate, fontSize: 9, formatter: (v: number) => fmtCurrencyMM(v) },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      series: [
        {
          type: 'bar',
          barWidth: 38,
          data: [
            { value: Number(p90.toFixed(1)), itemStyle: { color: pal.water, borderRadius: [6, 6, 0, 0] } },
            { value: Number(p50.toFixed(1)), itemStyle: { color: pal.flow, borderRadius: [6, 6, 0, 0] } },
            { value: Number(p10.toFixed(1)), itemStyle: { color: pal.gold, borderRadius: [6, 6, 0, 0] } },
          ],
        },
      ],
    }),
    [p90, p50, p10, pal]
  );

  // 4. Real Re-Simulated Reservoir + Economic Tornado Chart
  const tornadoOpt: EChartsOption = useMemo(() => {
    const items =
      tornadoDrivers.length > 0
        ? tornadoDrivers.slice(0, 6).map((d) => ({
            label: String(d.driver).replace(', Re-Simulated', ' ★'),
            low: Number(d.low_delta_mmusd),
            high: Number(d.high_delta_mmusd),
          }))
        : [
            { label: 'Oil Price (±20%)', low: -100, high: 100 },
            { label: 'Permeability ★', low: -70, high: 65 },
          ];
    return {
      backgroundColor: 'transparent',
      grid: { left: 132, right: 18, top: 10, bottom: 26 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v) => fmtCurrencyMM(Number(v), true), backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'value', axisLabel: { color: pal.slate, fontSize: 9, formatter: (v: number) => fmtCurrencyMM(v, true) }, splitLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'category', inverse: true, data: items.map((t) => t.label), axisLabel: { color: pal.ink, fontSize: 9.5 }, axisLine: { lineStyle: { color: pal.grid } } },
      series: [
        { name: 'Downside', type: 'bar', stack: 't', data: items.map((t) => t.low), itemStyle: { color: pal.water, borderRadius: [4, 0, 0, 4] } },
        { name: 'Upside', type: 'bar', stack: 't', data: items.map((t) => t.high), itemStyle: { color: pal.flow, borderRadius: [0, 4, 4, 0] } },
      ],
    };
  }, [tornadoDrivers, pal]);

  const hmStatus = hm?.status || 'NO_HISTORY_DATA';
  const hmGates: any[] = hm?.gates?.gates || [];
  const hmParams: any[] = hm?.parameters || [];
  const streamMisfits: Record<string, number> = hm?.stream_misfits || {};
  const perWellMatch: any[] = hm?.per_well_match || [];
  const sensitivityRes = (activeStudy?.results as Record<string, any> | undefined)?.sensitivity;
  const sensRanking: any[] = sensitivityRes?.ranking || [];

  // Compact clutter-free gate card presentation
  const cleanGateCards = useMemo(() => {
    const gMap: Record<string, { title: string; value: string; target: string }> = {
      misfit: {
        title: 'Field Misfit',
        value: hm?.gates?.nrms_misfit != null ? `${hm.gates.nrms_misfit}σ` : '—',
        target: '≤ 1.5σ',
      },
      bias: {
        title: 'Residual Bias',
        value: hm?.gates?.bias_sigma != null ? `${hm.gates.bias_sigma}σ` : '—',
        target: '|b| < 0.5σ',
      },
      pinning: {
        title: 'Bound Pinning',
        value: hm?.gates?.pinning_frac != null ? `${Math.round(hm.gates.pinning_frac * 100)}%` : '—',
        target: '≤ 30%',
      },
      spread: {
        title: 'Ensemble Spread',
        value: hm?.gates?.spread_ratio != null ? `${Math.round(hm.gates.spread_ratio * 100)}%` : '—',
        target: '≥ 15%',
      },
      holdout: {
        title: 'Blind Hold-Out',
        value: hm?.gates?.holdout_nrmse != null ? `${hm.gates.holdout_nrmse}` : '—',
        target: 'NRMSE ≤ 0.35',
      },
    };
    return hmGates.map((g) => {
      const m = gMap[g.id];
      return {
        id: g.id,
        passed: Boolean(g.passed),
        title: m?.title || g.name,
        value: m?.value || g.detail,
        target: m?.target || g.threshold,
        tooltip: `${g.name}: ${g.detail} (Gate: ${g.threshold})`,
      };
    });
  }, [hm, hmGates]);

  return (
    <PetroFlowShell screen="history-match">
      <div className="space-y-4 max-w-[1460px] mx-auto">
        {/* Top Header: Clean & Concise */}
        <div className="pf-card px-4 py-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-[17px] font-bold text-ink">
                  History Match &amp; Uncertainty
                </h1>
                <span
                  className="rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold"
                  style={
                    hmStatus === 'PASSED'
                      ? { backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }
                      : hmStatus === 'PARTIAL'
                      ? { backgroundColor: 'var(--c-chip-warn-bg)', color: 'var(--c-chip-warn-fg)' }
                      : { backgroundColor: 'rgba(138,144,160,0.16)', color: 'var(--c-slate)' }
                  }
                >
                  {hmStatus === 'NO_HISTORY_DATA' ? 'NO HISTORY' : `HM ${hmStatus}`}
                </span>
                <MetricFormulaPopover
                  title="ES-MDA Ensemble History Match & Scenario P90/P50/P10"
                  meaning="Emerick & Reynolds (2012/2013) Ensemble Smoother with Multiple Data Assimilation calibrates log10 permeability, porosity, Swi, and Sor against observed production history, then propagates the re-simulated posterior ensemble into scenario NPV quantiles."
                  formulaNode={
                    <span className="inline-flex items-center gap-1.5">
                      <MathSym base="m" sub="k+1" />
                      <span>=</span>
                      <MathSym base="m" sub="k" />
                      <span>+</span>
                      <MathSym base="C" sub="md" />
                      <span>(</span>
                      <MathSym base="C" sub="dd" />
                      <span>+ α</span>
                      <MathSym base="C" sub="d" />
                      <span>)<sup>−1</sup></span>
                      <span>(</span>
                      <MathSym base="d" sub="obs" />
                      <span>−</span>
                      <MathSym base="d" sub="sim" />
                      <span>)</span>
                    </span>
                  }
                  pluggedIn={`P90 ${fmtCurrencyMM(p90)} ≤ P50 ${fmtCurrencyMM(p50)} ≤ P10 ${fmtCurrencyMM(p10)} (${resMembers} re-simulated models × ${realizations} draws)`}
                  exactValue={`P90 ${fmtExactCurrencyMM(p90)} | P50 ${fmtExactCurrencyMM(p50)} | P10 ${fmtExactCurrencyMM(p10)}`}
                  unitNote="Exceedance convention: P90 = conservative 10th percentile, P50 = median, P10 = upside 90th percentile. Software scenario bounds are not certified SEC/PRMS booked reserves."
                  variables={[
                    { symbol: <MathSym base="N" sub="e" />, name: 'ES-MDA ensemble', value: `${hm?.n_ensemble ?? 12} members × ${hm?.n_assim ?? 0} passes` },
                    { symbol: <MathSym base="J" />, name: 'Field misfit', value: hm?.gates?.nrms_misfit != null ? `${hm.gates.nrms_misfit}σ (≤ 1.5σ)` : 'No history' },
                    { symbol: <MathSym base="N" sub="res" />, name: 'Re-simulated models', value: `${resMembers} distinct 3D runs` },
                    { symbol: <MathSym base="σ" sup="2" />, name: 'Variance split', value: `${resVarPct}% Res · ${econVarPct}% Econ` },
                  ]}
                  source="Emerick & Reynolds (2012/2013) ES-MDA + Real 3D Ensemble Propagation."
                  screen="history-match"
                />
              </div>
              <p className="text-[11px] text-slate">
                {hm?.has_observed_history
                  ? `ES-MDA (${hm.n_assim ?? 3} × ${hm.n_ensemble ?? 12}) · ${hm.gates.passed_count}/${hm.gates.total_gates} gates passed · Hold-out ${hm.gates.holdout_nrmse ?? 'N/A'}`
                  : 'No production history uploaded — showing prior ensemble uncertainty & analytical validation.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={hmBusy || !activeStudyId}
                onClick={handleRunEsmda}
                className="pf-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${hmBusy ? 'animate-spin' : ''}`} />
                <span>{hmBusy ? 'Running...' : 'Re-Run ES-MDA'}</span>
              </button>
              <button
                type="button"
                onClick={() => sendMessage('history-match', 'Audit the ES-MDA history match gates, blind hold-out error, and Reservoir vs Economic NPV variance decomposition.')}
                className="pf-btn-primary px-3.5 py-1.5 text-xs"
              >
                Audit with Agent
              </button>
            </div>
          </div>

          {/* Clean Section Switcher — Keeps Screen Focused & Clutter-Free */}
          <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5">
            {(
              [
                { id: 'match', label: 'Match & Diagnostics' },
                { id: 'uncertainty', label: `Uncertainty & Tornado (${resMembers} Models)` },
                {
                  id: 'validation',
                  label: `Calibration & Validation${validation ? ` (${validation.passed_count}/${validation.total_checks})` : ''}`,
                },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
                  activeTab === t.id
                    ? 'bg-flow text-on-flow font-semibold'
                    : 'bg-raised/70 text-slate border border-line hover:text-ink'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {hmError && (
          <div className="rounded-[10px] border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs text-red-300">
            {hmError}
          </div>
        )}

        {/* TAB 1: Match & Diagnostics */}
        {activeTab === 'match' && (
          <div className="space-y-4">
            {/* 5 Crisp 1-Metric Gate KPI Cards */}
            {cleanGateCards.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {cleanGateCards.map((g) => (
                  <div key={g.id} title={g.tooltip} className="pf-card px-3.5 py-3 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-medium text-slate truncate">{g.title}</span>
                      {g.passed ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                      )}
                    </div>
                    <div className="font-mono text-[19px] font-bold text-ink tracking-tight tabular-nums">
                      {g.value}
                    </div>
                    <div className="text-[10px] font-mono text-slate/85">Target {g.target}</div>
                  </div>
                ))}
              </div>
            )}

            {/* Observed vs Posterior Match Plot + ES-MDA Convergence */}
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
              <div className="pf-card p-3.5 xl:col-span-2">
                <EChartBox
                  title="Observed vs Posterior Ensemble"
                  option={hmSeriesOpt}
                  height={270}
                  toolbar
                  explainScreen="history-match"
                  explainer={{
                    whatItIs: 'Observed field production points vs the ES-MDA posterior 3D reservoir ensemble (P10–P90 band and P50 median), with the final 20% held out blind.',
                    howItHelps: 'Shows whether the calibrated model genuinely reproduces historical decline and generalizes out-of-sample.',
                    contextSummary: { hm_status: hmStatus, nrms_misfit: hm?.gates?.nrms_misfit ?? null, holdout_nrmse: hm?.gates?.holdout_nrmse ?? null },
                  }}
                />
              </div>
              <div className="pf-card p-3.5">
                <EChartBox
                  title="Misfit Convergence (σ)"
                  option={convOpt}
                  height={270}
                  explainScreen="history-match"
                />
              </div>
            </div>

            {/* 45-deg Parity Plot + Normalized Residual Histogram */}
            {hm?.has_observed_history && (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                <div className="pf-card p-3.5">
                  <EChartBox
                    title="Parity Plot (Obs vs Sim)"
                    option={parityOpt}
                    height={240}
                    explainScreen="history-match"
                  />
                </div>
                <div className="pf-card p-3.5">
                  <EChartBox
                    title="Residual Distribution (σ)"
                    option={residHistOpt}
                    height={240}
                    explainScreen="history-match"
                  />
                </div>
              </div>
            )}

            {/* Phase 3 & 7 P0: Per-Stream Misfit Breakdown & Per-Well History-Match Small Multiples */}
            {(Object.keys(streamMisfits).length > 0 || perWellMatch.length > 0) && (
              <div className="pf-card p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-[13px] font-semibold text-ink">Per-Stream &amp; Per-Well Misfit Breakdown</h2>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {Object.entries(streamMisfits).map(([sname, val]) => (
                      <span
                        key={sname}
                        className="rounded-full border border-line bg-raised px-2.5 py-0.5 font-mono text-[10px] text-ink"
                      >
                        {sname.replace('field_', '')}: <strong className={val <= 1.5 ? 'text-emerald-400' : 'text-amber-300'}>{val}σ</strong>
                      </span>
                    ))}
                  </div>
                </div>
                {perWellMatch.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2.5">
                    {perWellMatch.slice(0, 12).map((w) => {
                      const highErr = Number(w.nrms_misfit) > 2.0;
                      const maxObs = Math.max(1, ...((w.obs_oil_sm3d || []) as number[]));
                      const maxSim = Math.max(1, ...((w.sim_oil_sm3d || []) as number[]));
                      const peak = Math.max(maxObs, maxSim);
                      const pts = (w.sim_oil_sm3d || []).map((v: number, i: number, arr: number[]) => {
                        const x = (i / Math.max(arr.length - 1, 1)) * 100;
                        const y = 32 - (v / peak) * 28;
                        return `${x.toFixed(1)},${y.toFixed(1)}`;
                      });
                      const obsPts = (w.obs_oil_sm3d || []).map((v: number, i: number, arr: number[]) => ({
                        x: (i / Math.max(arr.length - 1, 1)) * 100,
                        y: 32 - (v / peak) * 28,
                      }));
                      return (
                        <div
                          key={w.well}
                          className={`rounded-[10px] border p-2.5 space-y-1.5 ${
                            highErr ? 'border-amber-500/40 bg-amber-500/5' : 'border-line bg-basin/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 text-[11px] font-mono">
                            <span className="font-semibold text-ink truncate">{w.well}</span>
                            <span className={highErr ? 'text-amber-300 font-semibold' : 'text-emerald-400'}>{w.nrms_misfit}σ</span>
                          </div>
                          <svg viewBox="0 0 100 34" className="w-full h-9 overflow-visible">
                            <polyline fill="none" stroke="var(--c-flow)" strokeWidth="1.8" points={pts.join(' ')} />
                            {obsPts.map((pt: { x: number; y: number }, i: number) => (
                              <circle key={i} cx={pt.x} cy={pt.y} r="1.7" fill="var(--c-gold)" />
                            ))}
                          </svg>
                          <div className="text-[9.5px] font-mono text-slate">Share: {w.oil_share_pct}%</div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: Re-Simulated Ensemble Uncertainty & Tornado */}
        {activeTab === 'uncertainty' && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="pf-card p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <span className="text-[11px] font-mono text-slate">
                  <strong className="text-ink">{resMembers} Re-Simulated Models</strong> × {realizations} Draws
                </span>
                <span className="text-[11px] font-mono text-flow-soft">
                  {resVarPct}% Reservoir · {econVarPct}% Economic
                </span>
              </div>
              <div className="h-2 w-full rounded-full overflow-hidden bg-raised flex">
                <div style={{ width: `${resVarPct}%` }} className="bg-flow h-full" title={`Reservoir Uncertainty: ${resVarPct}%`} />
                <div style={{ width: `${econVarPct}%` }} className="bg-gold h-full" title={`Economic Uncertainty: ${econVarPct}%`} />
              </div>
              <EChartBox
                title="NPV Uncertainty (P90 / P50 / P10)"
                option={speBarOpt}
                height={255}
                toolbar
                explainScreen="history-match"
                explainer={{
                  whatItIs: `Scenario P90/P50/P10 after-tax NPV quantiles propagated from ${resMembers} re-simulated posterior 3D reservoir models paired with ${realizations} economic realizations.`,
                  howItHelps: 'Separates subsurface reservoir risk from oil price/CAPEX risk.',
                  contextSummary: { p90, p50, p10, reservoir_variance_pct: resVarPct, economic_variance_pct: econVarPct },
                }}
              />
            </div>

            <div className="pf-card p-3.5">
              <EChartBox
                title="Sensitivity Tornado (★ Re-Simulated)"
                option={tornadoOpt}
                height={295}
                toolbar
                explainScreen="history-match"
                explainer={{
                  whatItIs: 'Tornado sensitivity chart where ★ drivers (Permeability, Porosity, Sor) were re-simulated through the 3D TPFA-IMPES solver.',
                  howItHelps: 'Shows which real subsurface properties vs commercial assumptions dominate NPV.',
                  contextSummary: { p50_npv: p50, spread_p10_p90: Number((p10 - p90).toFixed(1)) },
                }}
              />
            </div>
          </div>
        )}

        {/* TAB 3: Calibration Table + Sensitivity Screening + Analytical Validation Scorecard */}
        {activeTab === 'validation' && (
          <div className="space-y-4">
            {sensRanking.length > 0 && (
              <div className="pf-card p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-[13px] font-semibold text-ink">Pre-HM Sensitivity Screening (LHS + SRC)</h2>
                  <span className="text-[10.5px] font-mono text-slate">
                    {sensitivityRes?.n_samples ?? 8} runs · Target: {sensitivityRes?.target}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {sensRanking.map((r) => (
                    <div key={r.key} className="rounded-[10px] border border-line bg-basin/60 px-3 py-2 space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-ink truncate">{r.label}</span>
                        <span className="font-mono font-semibold text-flow-soft">{r.importance_pct}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-raised overflow-hidden">
                        <div className="h-full bg-flow" style={{ width: `${Math.min(100, r.importance_pct)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {hmParams.length > 0 && (
              <div className="pf-card p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-[13px] font-semibold text-ink">Prior vs Posterior Calibration</h2>
                  <span className="text-[10.5px] font-mono text-slate">{hm?.n_ensemble ?? 12} LHS members</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-line text-[11px] text-slate">
                        <th className="py-1.5 pr-3 font-medium">Parameter</th>
                        <th className="py-1.5 px-3 font-medium">Bounds</th>
                        <th className="py-1.5 px-3 font-medium">Prior</th>
                        <th className="py-1.5 px-3 font-medium">Posterior</th>
                        <th className="py-1.5 pl-3 font-medium">Spread</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line font-mono">
                      {hmParams.map((p) => {
                        const ret = p.prior_std > 1e-6 ? Math.round((p.post_std / p.prior_std) * 100) : 100;
                        return (
                          <tr key={p.key} className="hover:bg-raised/50">
                            <td className="py-2 pr-3 font-sans font-medium text-ink">{p.label}</td>
                            <td className="py-2 px-3 text-slate">[{p.bounds[0]}, {p.bounds[1]}]</td>
                            <td className="py-2 px-3 text-slate">{p.prior_mean} ± {p.prior_std}</td>
                            <td className="py-2 px-3 text-flow-soft font-semibold">{p.post_mean} ± {p.post_std}</td>
                            <td className="py-2 pl-3 text-ink">{ret}%</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="pf-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-flow-soft" />
                  <h2 className="text-[13px] font-semibold text-ink">Solver Validation &amp; Init QC</h2>
                  <AIExplainer
                    title="Analytical Validation & Initialization QC"
                    whatItIs="Live deterministic checks comparing PetroFlow's 3D screening proxy against 6 textbook closed-form analytical solutions plus this study's t=0 Initialization QC."
                    howItHelps="Provides transparent, measured error bounds so engineers know exactly what the screening proxy verifies."
                    screen="history-match"
                  />
                </div>
                {validation && (
                  <span
                    className="rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold"
                    style={{ backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }}
                  >
                    {validation.passed_count}/{validation.total_checks} {validation.status}
                  </span>
                )}
              </div>

              {initQc && (
                <div className="rounded-[10px] border border-line bg-raised/45 px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-ink font-medium">{initQc.detail}</span>
                  <span className="font-mono text-[10px] text-slate">RelPerm: {initQc.relperm_source}</span>
                </div>
              )}

              {validation && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-line text-[11px] text-slate">
                        <th className="py-1.5 pr-3 font-medium">Benchmark</th>
                        <th className="py-1.5 px-3 font-medium">Measured</th>
                        <th className="py-1.5 px-3 font-medium">Reference</th>
                        <th className="py-1.5 px-3 font-medium">Error</th>
                        <th className="py-1.5 pl-3 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {validation.checks.map((c) => (
                        <tr key={c.id} className="hover:bg-raised/40">
                          <td className="py-2 pr-3 font-medium text-ink">
                            <div>{c.name}</div>
                            <div className="text-[10px] text-slate">{c.source}</div>
                          </td>
                          <td className="py-2 px-3 font-mono text-ink">{c.measured}</td>
                          <td className="py-2 px-3 font-mono text-slate">{c.reference}</td>
                          <td className="py-2 px-3 font-mono text-slate">{c.error_pct}% ({c.tolerance})</td>
                          <td className="py-2 pl-3">
                            <span
                              className="rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold"
                              style={
                                c.passed
                                  ? { backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }
                                  : { backgroundColor: 'var(--c-chip-warn-bg)', color: 'var(--c-chip-warn-fg)' }
                              }
                            >
                              {c.passed ? 'PASS' : 'WARN'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </PetroFlowShell>
  );
}
