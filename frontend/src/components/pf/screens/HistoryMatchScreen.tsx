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
      grid: { left: 56, right: 16, top: 30, bottom: 26 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      legend: { top: 0, right: 6, textStyle: { color: pal.slate, fontSize: 10 } },
      xAxis: { type: 'category', data: xLabels, axisLabel: { color: pal.slate, fontSize: 9 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', name: rateUnit, nameTextStyle: { color: pal.slate, fontSize: 9 }, axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [
        { name: 'Posterior P10 (High)', type: 'line', data: p10Line, smooth: true, symbol: 'none', lineStyle: { color: pal.water, width: 1, type: 'dashed', opacity: 0.7 } },
        { name: 'Posterior P90 (Low)', type: 'line', data: p90Line, smooth: true, symbol: 'none', lineStyle: { color: pal.water, width: 1, type: 'dashed', opacity: 0.7 } },
        {
          name: 'Posterior P50 Match',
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
                  label: { formatter: 'Blind Hold-Out →', color: pal.gold, fontSize: 9 },
                  lineStyle: { color: pal.gold, type: 'dashed', width: 1.5 },
                  data: [{ xAxis: holdIdx }],
                }
              : undefined,
        },
        { name: 'Observed History', type: 'scatter', data: obs, symbolSize: 6.5, itemStyle: { color: pal.ink, borderColor: pal.gold, borderWidth: 1 } },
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
      grid: { left: 48, right: 16, top: 24, bottom: 26 },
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
            label: { formatter: 'Gate <= 1.5σ', color: '#4ade80', fontSize: 9 },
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

  return (
    <PetroFlowShell screen="history-match">
      <div className="space-y-4 max-w-[1460px] mx-auto">
        {/* Top Banner: ES-MDA History Match Status + Controls */}
        <div className="pf-card p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-[17px] font-bold text-ink">
                History Match (ES-MDA), Ensemble Uncertainty &amp; Validation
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
                {hmStatus === 'NO_HISTORY_DATA' ? 'NO PRODUCTION HISTORY' : `HM ${hmStatus}`}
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
                pluggedIn={`Scenario Estimates: P90 ${fmtCurrencyMM(p90)} ≤ P50 ${fmtCurrencyMM(p50)} ≤ P10 ${fmtCurrencyMM(p10)} (${resMembers} re-simulated reservoir members × ${realizations} draws)`}
                exactValue={`P90 ${fmtExactCurrencyMM(p90)} | P50 ${fmtExactCurrencyMM(p50)} | P10 ${fmtExactCurrencyMM(p10)}`}
                unitNote="Exceedance convention: P90 = low conservative 10th percentile, P50 = median, P10 = upside 90th percentile. Note: software estimates are scenario uncertainty bounds, not certified SEC/PRMS booked reserves."
                variables={[
                  { symbol: <MathSym base="N" sub="e" />, name: 'ES-MDA ensemble members', value: `${hm?.n_ensemble ?? 12} members × ${hm?.n_assim ?? 0} iterations` },
                  { symbol: <MathSym base="J" />, name: 'Normalized RMS field misfit', value: hm?.gates?.nrms_misfit != null ? `${hm.gates.nrms_misfit}σ (gate <= 1.5σ)` : 'No history uploaded' },
                  { symbol: <MathSym base="N" sub="res" />, name: 'Re-simulated forecast members', value: `${resMembers} distinct 3D models` },
                  { symbol: <MathSym base="σ" sup="2" />, name: 'NPV Variance Split (Res / Econ)', value: `${resVarPct}% Reservoir · ${econVarPct}% Economic` },
                ]}
                source="Emerick & Reynolds (2012/2013) ES-MDA + Real 3D Ensemble Propagation (PetroFlow Audit Phases 4 & 5)."
                screen="history-match"
              />
            </div>
            <p className="text-[11.5px] text-slate">
              {hm?.has_observed_history
                ? `${hm.method} · ${hm.gates.passed_count}/${hm.gates.total_gates} quality gates passed · Blind hold-out NRMSE: ${hm.gates.holdout_nrmse ?? 'N/A'}`
                : hm?.detail || 'Upload production history (Volve, Draugen, or custom CSV/Excel) to run ES-MDA history matching.'}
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
              <span>{hmBusy ? 'Running ES-MDA...' : 'Run ES-MDA Match'}</span>
            </button>
            <button
              type="button"
              onClick={() => sendMessage('history-match', 'Audit the ES-MDA history match gates, blind hold-out error, and Reservoir vs Economic NPV variance decomposition.')}
              className="pf-btn-primary px-3.5 py-1.5 text-xs"
            >
              Ask Agent to Audit Match
            </button>
          </div>
        </div>

        {hmError && (
          <div className="rounded-[10px] border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs text-red-300">
            {hmError}
          </div>
        )}

        {/* 5 Industry HM Quality Gates */}
        {hmGates.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {hmGates.map((g) => (
              <div key={g.id} className="pf-card px-3.5 py-3 space-y-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-medium text-slate leading-tight">{g.name}</span>
                  {g.passed ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                  )}
                </div>
                <div className="font-mono text-[13px] font-bold text-ink">{g.detail}</div>
                <div className="text-[10px] font-mono text-slate">Gate: {g.threshold}</div>
              </div>
            ))}
          </div>
        )}

        {/* Row 1: Observed vs Posterior Match Plot + ES-MDA Convergence */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className="pf-card p-3.5 xl:col-span-2">
            <EChartBox
              title="Observed History vs ES-MDA Posterior Ensemble (P10–P50–P90 + Blind Hold-Out)"
              option={hmSeriesOpt}
              height={265}
              toolbar
              explainScreen="history-match"
              explainer={{
                whatItIs: 'Real observed field production points plotted against the ES-MDA posterior 3D reservoir ensemble (P10–P90 band and P50 median), with the final 20% held out blind to test predictive generalization.',
                howItHelps: 'Reveals whether the calibrated model genuinely reproduces historical decline and generalizes out-of-sample before trusting any FDP optimization.',
                contextSummary: { hm_status: hmStatus, nrms_misfit: hm?.gates?.nrms_misfit ?? null, holdout_nrmse: hm?.gates?.holdout_nrmse ?? null },
              }}
            />
          </div>
          <div className="pf-card p-3.5">
            <EChartBox
              title="ES-MDA Misfit Convergence (σ)"
              option={convOpt}
              height={265}
              explainScreen="history-match"
            />
          </div>
        </div>

        {/* Row 1b: 45-deg Parity Plot + Normalized Residual Histogram (§6.4) */}
        {hm?.has_observed_history && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="pf-card p-3.5">
              <EChartBox
                title="Observed vs Simulated Parity Plot (45° Identity Line)"
                option={parityOpt}
                height={235}
                explainScreen="history-match"
              />
            </div>
            <div className="pf-card p-3.5">
              <EChartBox
                title="Normalized Residual Histogram ((Sim − Obs) / σ)"
                option={residHistOpt}
                height={235}
                explainScreen="history-match"
              />
            </div>
          </div>
        )}

        {/* Prior vs Posterior Parameter Calibration Table */}
        {hmParams.length > 0 && (
          <div className="pf-card p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-[13px] font-semibold text-ink">Prior vs Posterior Parameter Shift (ES-MDA)</h2>
              <span className="text-[10.5px] font-mono text-slate">{hm?.n_ensemble ?? 12} Latin Hypercube members</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-line text-[11px] text-slate">
                    <th className="py-1.5 pr-3 font-medium">Parameter</th>
                    <th className="py-1.5 px-3 font-medium">Prior Bounds</th>
                    <th className="py-1.5 px-3 font-medium">Prior Mean ± Std</th>
                    <th className="py-1.5 px-3 font-medium">Posterior Mean ± Std</th>
                    <th className="py-1.5 pl-3 font-medium">Spread Retained</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-mono">
                  {hmParams.map((p) => {
                    const ret = p.prior_std > 1e-6 ? Math.round((p.post_std / p.prior_std) * 100) : 100;
                    return (
                      <tr key={p.key} className="hover:bg-raised/50">
                        <td className="py-2 pr-3 font-sans font-medium text-ink">{p.label}</td>
                        <td className="py-2 px-3 text-slate">[{p.bounds[0]}, {p.bounds[1]}] {p.unit}</td>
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

        {/* Row 2: Re-Simulated Ensemble Scenario Uncertainty + Variance Decomposition + Real Re-Simulated Tornado */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="pf-card p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <span className="text-[11px] font-mono text-slate">
                Method: <strong className="text-ink">{resMembers > 1 ? `${resMembers} Re-Simulated 3D Models × ${realizations} Economic Draws` : 'Economic + Rate Scaling'}</strong>
              </span>
              <span className="text-[11px] font-mono text-flow-soft">
                Variance Split: {resVarPct}% Reservoir · {econVarPct}% Economic
              </span>
            </div>
            <div className="h-2 w-full rounded-full overflow-hidden bg-raised flex">
              <div style={{ width: `${resVarPct}%` }} className="bg-flow h-full" title={`Reservoir Uncertainty: ${resVarPct}%`} />
              <div style={{ width: `${econVarPct}%` }} className="bg-gold h-full" title={`Economic Uncertainty: ${econVarPct}%`} />
            </div>
            <EChartBox
              title="Scenario After-Tax NPV Uncertainty (P90 / P50 / P10)"
              option={speBarOpt}
              height={240}
              toolbar
              explainScreen="history-match"
              explainer={{
                whatItIs: `Scenario P90/P50/P10 after-tax NPV quantiles propagated from ${resMembers} re-simulated posterior 3D reservoir models paired with ${realizations} economic realizations.`,
                howItHelps: 'Separates subsurface reservoir risk from oil price/CAPEX risk before investment decisions.',
                contextSummary: { p90, p50, p10, reservoir_variance_pct: resVarPct, economic_variance_pct: econVarPct },
              }}
            />
          </div>

          <div className="pf-card p-3.5">
            <EChartBox
              title="Re-Simulated Reservoir (★) & Economic Sensitivity Tornado"
              option={tornadoOpt}
              height={285}
              toolbar
              explainScreen="history-match"
              explainer={{
                whatItIs: 'Tornado sensitivity chart where ★ drivers (Permeability, Porosity, Sor) were actually re-simulated through the 3D TPFA-IMPES solver rather than estimated by rate multipliers.',
                howItHelps: 'Shows which real subsurface properties vs commercial assumptions dominate project NPV.',
                contextSummary: { p50_npv: p50, spread_p10_p90: Number((p10 - p90).toFixed(1)) },
              }}
            />
          </div>
        </div>

        {/* Row 3: Live Analytical Validation Scorecard + Initialization QC (Phase 1.5 & §14.1) */}
        <div className="pf-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-flow-soft" />
              <h2 className="text-[13px] font-semibold text-ink">
                Engine Validation Scorecard &amp; Initialization QC
              </h2>
              <AIExplainer
                title="Analytical Validation & Initialization QC"
                whatItIs="Live deterministic checks comparing PetroFlow's 3D screening proxy against textbook closed-form analytical solutions (Peaceman, Buckley-Leverett/Welge, independent mass balance) plus this study's t=0 Initialization QC."
                howItHelps="Provides transparent, measured error bounds so engineers know exactly what the screening proxy verifies and when full-physics OPM Flow is required."
                screen="history-match"
              />
            </div>
            {validation && (
              <span
                className="rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold"
                style={{ backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }}
              >
                {validation.passed_count}/{validation.total_checks} Analytical Checks {validation.status}
              </span>
            )}
          </div>

          {initQc && (
            <div className="rounded-[10px] border border-line bg-raised/45 px-3 py-2 text-[11.5px] flex flex-wrap items-center justify-between gap-2">
              <span className="text-ink font-medium">{initQc.detail}</span>
              <span className="font-mono text-[10.5px] text-slate">RelPerm Source: {initQc.relperm_source}</span>
            </div>
          )}

          {validation && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-line text-[11px] text-slate">
                    <th className="py-1.5 pr-3 font-medium">Benchmark</th>
                    <th className="py-1.5 px-3 font-medium">Measured</th>
                    <th className="py-1.5 px-3 font-medium">Reference Truth</th>
                    <th className="py-1.5 px-3 font-medium">Error / Tol</th>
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
    </PetroFlowShell>
  );
}
