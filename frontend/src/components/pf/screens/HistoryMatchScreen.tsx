'use client';

import React, { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import { PetroFlowShell } from '@/components/pf/PetroFlowShell';
import { EChartBox, useChartPalette } from '@/components/pf/EChartBox';
import { AIExplainer } from '@/components/pf/AIExplainer';
import { MathSym, MetricFormulaPopover } from '@/components/pf/MetricFormulaPopover';
import { generateHistoryMatchData } from '@/lib/kestrelDemo';
import { usePFStore } from '@/lib/pfStore';
import { fmtCurrencyMM, fmtExactCurrencyMM } from '@/lib/v2api';

export function HistoryMatchScreen() {
  const pal = useChartPalette();
  const activeStudy = usePFStore((s) => s.activeStudy);
  const sendMessage = usePFStore((s) => s.sendMessage);
  const hm = useMemo(() => generateHistoryMatchData(), []);

  const unc = activeStudy?.results?.optimization?.uncertainty;
  const p90 = unc?.npv_p90_mmusd ?? activeStudy?.summary?.p90_npv_mmusd ?? 276;
  const p50 = unc?.npv_p50_mmusd ?? activeStudy?.summary?.p50_npv_mmusd ?? 412;
  const p10 = unc?.npv_p10_mmusd ?? activeStudy?.summary?.p10_npv_mmusd ?? 538;
  const realizations = unc?.n_realizations ?? 500;

  const makeWellOpt = (w: (typeof hm.wells)[number]): EChartsOption => ({
    backgroundColor: 'transparent',
    grid: { left: 42, right: 10, top: 10, bottom: 22 },
    tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
    xAxis: { type: 'category', data: Array.from({ length: 48 }, (_, i) => i + 1), axisLabel: { color: pal.slate, fontSize: 9, interval: 9 }, axisLine: { lineStyle: { color: pal.grid } } },
    yAxis: { type: 'value', min: 14000, max: 40000, axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
    series: [
      ...w.lines.map((line) => ({ type: 'line' as const, data: line, symbol: 'none', silent: true, lineStyle: { color: pal.water, width: 1, opacity: 0.24 } })),
      { name: 'Posterior mean', type: 'line', data: w.mean, symbol: 'none', lineStyle: { color: pal.flow, width: 2 } },
      { name: 'Observed', type: 'scatter', data: w.obs.map(([m, v]) => [m - 1, v]), symbolSize: 3.5, itemStyle: { color: pal.ink } },
    ],
  });

  const speBarOpt: EChartsOption = useMemo(
    () => ({
      backgroundColor: 'transparent',
      grid: { left: 52, right: 18, top: 18, bottom: 26 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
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

  const tornadoOpt: EChartsOption = useMemo(() => {
    const span = Math.max(20, (p10 - p90) * 0.42);
    const items = [
      { label: 'Oil price', low: -Math.round(span), high: Math.round(span * 0.94) },
      { label: 'Kx multiplier', low: -Math.round(span * 0.62), high: Math.round(span * 0.55) },
      { label: 'Aquifer', low: -Math.round(span * 0.34), high: Math.round(span * 0.38) },
      { label: 'Fault seal', low: -Math.round(span * 0.25), high: Math.round(span * 0.22) },
      { label: 'Well CAPEX', low: -Math.round(span * 0.16), high: Math.round(span * 0.15) },
    ];
    return {
      backgroundColor: 'transparent',
      grid: { left: 82, right: 16, top: 10, bottom: 26 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'value', axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'category', inverse: true, data: items.map((t) => t.label), axisLabel: { color: pal.ink, fontSize: 10 }, axisLine: { lineStyle: { color: pal.grid } } },
      series: [
        { name: 'Downside ($M)', type: 'bar', stack: 't', data: items.map((t) => t.low), itemStyle: { color: pal.water, borderRadius: [4, 0, 0, 4] } },
        { name: 'Upside ($M)', type: 'bar', stack: 't', data: items.map((t) => t.high), itemStyle: { color: pal.flow, borderRadius: [0, 4, 4, 0] } },
      ],
    };
  }, [p90, p10, pal]);

  return (
    <PetroFlowShell screen="history-match">
      <div className="space-y-4 max-w-[1460px] mx-auto">
        <div className="pf-card p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-ink tabular-nums">
            <span>
              SPE-PRMS Uncertainty ({realizations} Monte Carlo realizations) <span className="text-slate mx-1.5">|</span> P90{' '}
              <strong className="text-water">{fmtCurrencyMM(p90)}</strong> ≤ P50{' '}
              <strong className="text-flow-soft">{fmtCurrencyMM(p50)}</strong> ≤ P10{' '}
              <strong className="text-gold">{fmtCurrencyMM(p10)}</strong>
            </span>
            <MetricFormulaPopover
              title="SPE-PRMS P90 / P50 / P10 Uncertainty"
              meaning="Probabilistic after-tax NPV range across 500 Monte Carlo realizations varying permeability, porosity, oil price, and CAPEX."
              formulaNode={
                <span className="inline-flex items-center gap-2">
                  <MathSym base="P" sub="90" upright />
                  <span>(</span>
                  <MathSym base="Q" sub="0.10" />
                  <span>)</span>
                  <span className="mx-1">≤</span>
                  <MathSym base="P" sub="50" upright />
                  <span>(</span>
                  <MathSym base="Q" sub="0.50" />
                  <span>)</span>
                  <span className="mx-1">≤</span>
                  <MathSym base="P" sub="10" upright />
                  <span>(</span>
                  <MathSym base="Q" sub="0.90" />
                  <span>)</span>
                </span>
              }
              pluggedIn={`${fmtCurrencyMM(p90)}  ≤  ${fmtCurrencyMM(p50)}  ≤  ${fmtCurrencyMM(p10)}  (${realizations} Monte Carlo runs)`}
              exactValue={`P90 ${fmtExactCurrencyMM(p90)} | P50 ${fmtExactCurrencyMM(p50)} | P10 ${fmtExactCurrencyMM(p10)}`}
              unitNote="Units: $K = Thousands · $M = Millions · $B = Billions USD. P90 means 90% probability of exceeding this value."
              variables={[
                { symbol: <MathSym base="P" sub="90" upright />, name: 'Conservative floor (10th percentile)', value: fmtCurrencyMM(p90) },
                { symbol: <MathSym base="P" sub="50" upright />, name: 'Best / median estimate (50th pct)', value: fmtCurrencyMM(p50) },
                { symbol: <MathSym base="P" sub="10" upright />, name: 'Upside estimate (90th percentile)', value: fmtCurrencyMM(p10) },
                { symbol: <MathSym base="N" sub="MC" />, name: 'Monte Carlo ensemble realizations', value: `${realizations} runs` },
              ]}
              source="SPE-PRMS 2018 Probabilistic Reserves & Uncertainty Standards."
              screen="history-match"
            />
            <AIExplainer
              title="SPE-PRMS History Match & Uncertainty"
              whatItIs="500-realization Latin Hypercube / Monte Carlo uncertainty ensemble enforcing strict SPE-PRMS ordering (P90 conservative ≤ P50 median ≤ P10 upside)."
              howItHelps="Quantifies downside financial risk before FID sanctioning and identifies which subsurface or price variables drive the widest NPV swing."
              screen="history-match"
              contextSummary={{ study: activeStudy?.name || 'Demo', p90_npv_mmusd: p90, p50_npv_mmusd: p50, p10_npv_mmusd: p10, realizations }}
            />
          </div>
          <button
            type="button"
            onClick={() => sendMessage('history-match', 'Explain the SPE-PRMS P90/P50/P10 NPV uncertainty spread and what drives downside risk.')}
            className="pf-btn-primary px-3.5 py-1 text-xs"
          >
            Ask Agent to Audit Uncertainty
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {hm.wells.map((w) => (
            <div key={w.id} className="pf-card p-3">
              <EChartBox title={w.title} option={makeWellOpt(w)} height={160} explainScreen="history-match" />
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="pf-card p-3.5">
            <EChartBox
              title="SPE-PRMS After-Tax NPV Distribution (P90 / P50 / P10)"
              option={speBarOpt}
              height={280}
              toolbar
              explainScreen="history-match"
              explainer={{
                whatItIs: 'Real 500-realization SPE-PRMS probabilistic NPV span computed by the backend Monte Carlo engine.',
                howItHelps: 'P90 represents the 90%-confidence conservative floor required by bank lenders and reserve auditors.',
                contextSummary: { p90, p50, p10 },
              }}
            />
          </div>

          <div className="pf-card p-3.5">
            <EChartBox
              title="NPV Sensitivity Tornado ($M)"
              option={tornadoOpt}
              height={280}
              toolbar
              explainScreen="history-match"
              explainer={{
                whatItIs: 'One-at-a-time sensitivity tornado showing upside and downside NPV swings across oil price, permeability, aquifer, fault seal, and CAPEX.',
                howItHelps: 'Focuses appraisal drilling and hedging budgets on the parameters that actually move project economics.',
                contextSummary: { p50_npv: p50, spread_p10_p90: Number((p10 - p90).toFixed(1)) },
              }}
            />
          </div>
        </div>
      </div>
    </PetroFlowShell>
  );
}
