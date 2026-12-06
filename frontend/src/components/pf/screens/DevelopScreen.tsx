'use client';

import React, { useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { Download, FileText } from 'lucide-react';
import { PetroFlowShell } from '@/components/pf/PetroFlowShell';
import { EChartBox, useChartPalette } from '@/components/pf/EChartBox';
import { AIExplainer } from '@/components/pf/AIExplainer';
import { MathFrac, MathSum, MathSym, MetricFormulaPopover } from '@/components/pf/MetricFormulaPopover';
import { usePFStore } from '@/lib/pfStore';
import { api, fmtCurrencyMM } from '@/lib/v2api';

export function DevelopScreen() {
  const [pdfBusy, setPdfBusy] = useState(false);
  const pal = useChartPalette();
  const activeStudy = usePFStore((s) => s.activeStudy);
  const activeStudyId = usePFStore((s) => s.activeStudyId);
  const activeScenarios = usePFStore((s) => s.activeScenarios);
  const activeRigSchedule = usePFStore((s) => s.activeRigSchedule);
  const sendMessage = usePFStore((s) => s.sendMessage);

  const scenarios = activeScenarios?.scenarios || [
    { id: 'base', name: 'Do-Nothing Base', p50_npv_mmusd: 412, p90_npv_mmusd: 290, p10_npv_mmusd: 510, irr_pct: 22, capex_mmusd: 0, recovery_factor_pct: 31, carbon_intensity_kgco2_boe: 14.2, recommended: false },
    { id: 'wf', name: 'Waterflood Infill', p50_npv_mmusd: 533, p90_npv_mmusd: 390, p10_npv_mmusd: 660, irr_pct: 28, capex_mmusd: 145, recovery_factor_pct: 39, carbon_intensity_kgco2_boe: 12.6, recommended: true },
  ];

  const recWells: any[] = activeStudy?.results?.optimization?.recommended_wells || [];
  const benchAudit = activeStudy?.results?.optimization?.benchmark_audit;
  const optEcon = activeStudy?.results?.optimization?.economics;
  const baseEcon = activeStudy?.results?.optimization?.base_economics;

  const scenarioOpt: EChartsOption = useMemo(
    () => ({
      backgroundColor: 'transparent',
      grid: { left: 46, right: 14, top: 24, bottom: 32 },
      legend: { top: 0, right: 8, textStyle: { color: pal.slate, fontSize: 10 } },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'category', data: scenarios.map((s) => s.name), axisLabel: { color: pal.ink, fontSize: 9, interval: 0 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [
        { name: 'P50 NPV ($M)', type: 'bar', data: scenarios.map((s) => s.p50_npv_mmusd), barMaxWidth: 28, itemStyle: { color: pal.flow, borderRadius: [4, 4, 0, 0] } },
        { name: 'CAPEX ($M)', type: 'bar', data: scenarios.map((s) => s.capex_mmusd), barMaxWidth: 24, itemStyle: { color: pal.gas, borderRadius: [4, 4, 0, 0] } },
      ],
    }),
    [scenarios, pal]
  );

  const cashflowOpt: EChartsOption = useMemo(() => {
    const cf = activeRigSchedule?.cashflow;
    const months = cf?.months?.map((m: number) => `M${m}`) || ['M1', 'M6', 'M12', 'M18', 'M24', 'M36'];
    const cum = cf?.cum_discounted_cashflow_mmusd || [-40, -95, -60, 15, 110, 260];
    return {
      backgroundColor: 'transparent',
      grid: { left: 44, right: 12, top: 18, bottom: 26 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'category', data: months, axisLabel: { color: pal.slate, fontSize: 9 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [
        { name: 'Cumulative Cashflow ($M)', type: 'line', data: cum, smooth: true, symbol: 'none', lineStyle: { color: pal.flow, width: 2.2 }, areaStyle: { color: pal.bandFill } },
      ],
    };
  }, [activeRigSchedule, pal]);

  return (
    <PetroFlowShell screen="develop">
      <div className="space-y-4 max-w-[1460px] mx-auto">
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="pf-card p-4">
            <EChartBox
              title="Multi-Scenario FDP Comparison (NPV vs CAPEX)"
              option={scenarioOpt}
              height={240}
              toolbar
              explainScreen="develop"
              explainer={{
                whatItIs: 'Real 4-strategy Field Development Plan comparison (Do-Nothing Base, Waterflood Infill, Waterflood + ESP Lift, CO2-EOR Hybrid) computed from the active study.',
                howItHelps: 'Enables capital allocation teams to compare after-tax P50 NPV, CAPEX exposure, recovery factor, and carbon intensity side by side.',
                contextSummary: {
                  study: activeStudy?.name || 'Preview',
                  recommended: activeScenarios?.recommended_scenario_id || 'wf',
                },
              }}
            />
          </div>

          <div className="pf-card p-4">
            <EChartBox
              title="2-Rig Drilling Schedule — Cumulative Cashflow ($M)"
              option={cashflowOpt}
              height={240}
              toolbar
              explainScreen="develop"
              explainer={{
                whatItIs: 'Multi-rig spud/drilling/completion cashflow curve showing peak capital exposure and discounted payback month.',
                howItHelps: 'Verifies funding trough and payback timing before contracting drilling rigs.',
                contextSummary: {
                  total_capex_mmusd: activeRigSchedule?.summary?.total_capex_mmusd ?? 0,
                  payback_years: activeRigSchedule?.summary?.payback_years ?? 0,
                },
              }}
            />
          </div>
        </div>

        {/* 4-Scenario Matrix Table */}
        <div className="pf-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-semibold text-ink">FDP Strategy Matrix &amp; Recommended Infill Wells</h2>
              <MetricFormulaPopover
                title="FDP Strategy Economics & Carbon Intensity"
                meaning="Compares each Field Development Plan option using SPE-PRMS after-tax discounted cashflow (P90/P50/P10), cumulative recovery factor, drilling/facilities CAPEX, and lifecycle CO₂ intensity."
                formulaNode={
                  <span className="inline-flex flex-wrap items-center justify-center gap-3">
                    <span className="inline-flex items-center">
                      <MathSym base="NPV" upright />
                      <span className="mx-1">= −</span>
                      <MathSym base="CAPEX" sub="0" upright />
                      <span className="mx-1">+</span>
                      <MathSum lower="t = 1" upper="T" />
                      <MathFrac num={<MathSym base="NCF" sub="t" upright />} den={<span>(1 + <MathSym base="r" />)<sup>t</sup></span>} />
                    </span>
                    <span className="text-slate text-xs">|</span>
                    <span className="inline-flex items-center">
                      <MathSym base="CI" upright />
                      <span className="mx-1">=</span>
                      <MathFrac num={<span>kg CO<sub>2</sub>e</span>} den={<span>boe</span>} />
                    </span>
                  </span>
                }
                unitNote="Units: $K = Thousands · $M = Millions · $B = Billions USD · % = Oil Recovery Factor · kg CO₂/boe = Carbon intensity per barrel of oil equivalent."
                variables={[
                  { symbol: <MathSym base="NCF" sub="t" upright />, name: 'Annual after-tax net cashflow', value: '(Net Rev − OPEX) × (1 − Tax)' },
                  { symbol: <MathSym base="r" />, name: 'Discount rate (WACC)', value: '10% / yr (editable in Tune)' },
                  { symbol: <MathSym base="CAPEX" sub="0" upright />, name: 'Scenario drilling & facility cost', value: scenarios.map((s) => `${s.name.split(' ')[0]}: ${fmtCurrencyMM(s.capex_mmusd)}`).slice(0, 2).join(' · ') },
                  { symbol: <MathSym base="CI" upright />, name: 'Scope 1+2 carbon intensity', value: `${scenarios[0]?.carbon_intensity_kgco2_boe ?? 14.2} kg CO₂/boe` },
                ]}
                source="SPE-PRMS 2018 Discounted Cashflow + PetroFlow 3D TPFA-IMPES Scenario Optimizer."
                screen="develop"
              />
              <AIExplainer
                title="FDP Strategy Matrix"
                whatItIs="SPE-PRMS compliant comparison across all evaluated field development alternatives plus recommended infill well coordinates."
                howItHelps="Directly feeds Final Investment Decision (FID) executive briefs and downloadable ECLIPSE/OPM schedule patches."
                screen="develop"
                contextSummary={{ scenarios_count: scenarios.length, recommended_wells: recWells.length }}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => sendMessage('develop', 'Stress test this Field Development Plan if Brent oil drops to $55/bbl.')}
                className="pf-btn-secondary px-3 py-1.5 text-xs"
              >
                Run $55/bbl What-If
              </button>
              {activeStudy?.results && (
                <>
                  <button
                    type="button"
                    disabled={pdfBusy}
                    onClick={async () => {
                      setPdfBusy(true);
                      try {
                        await api.downloadFullPdfReport(activeStudyId, activeStudy.name);
                      } finally {
                        setPdfBusy(false);
                      }
                    }}
                    className="pf-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border-gold/50 text-gold hover:bg-gold hover:text-on-flow disabled:opacity-50"
                  >
                    <FileText className={`h-3.5 w-3.5 ${pdfBusy ? 'pf-breathe' : ''}`} />
                    <span>{pdfBusy ? 'Generating PDF...' : 'Export Full PDF Report'}</span>
                  </button>
                  <a href={api.exportUrl(activeStudyId, 'schedule_patch')} className="pf-btn-primary inline-flex items-center gap-1 px-3.5 py-1.5 text-xs">
                    <Download className="h-3.5 w-3.5" />
                    <span>Export .INC Patch</span>
                  </a>
                </>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-line text-[11px] text-slate">
                  <th className="py-2 pr-3 font-medium">FDP Scenario</th>
                  <th className="py-2 px-3 font-medium">P90 NPV</th>
                  <th className="py-2 px-3 font-medium">P50 NPV</th>
                  <th className="py-2 px-3 font-medium">P10 NPV</th>
                  <th className="py-2 px-3 font-medium">Recovery (%)</th>
                  <th className="py-2 px-3 font-medium">CAPEX</th>
                  <th className="py-2 px-3 font-medium">Carbon (kg CO₂/boe)</th>
                  <th className="py-2 pl-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {scenarios.map((s) => (
                  <tr key={s.id} className="hover:bg-raised/60">
                    <td className="py-2.5 pr-3 font-semibold text-ink whitespace-nowrap">{s.name}</td>
                    <td className="py-2.5 px-3 font-mono text-slate tabular-nums whitespace-nowrap">{fmtCurrencyMM(s.p90_npv_mmusd)}</td>
                    <td className="py-2.5 px-3 font-mono font-semibold text-flow-soft tabular-nums whitespace-nowrap">{fmtCurrencyMM(s.p50_npv_mmusd)}</td>
                    <td className="py-2.5 px-3 font-mono text-slate tabular-nums whitespace-nowrap">{fmtCurrencyMM(s.p10_npv_mmusd)}</td>
                    <td className="py-2.5 px-3 font-mono text-ink tabular-nums whitespace-nowrap">{Number(s.recovery_factor_pct).toFixed(1)}%</td>
                    <td className="py-2.5 px-3 font-mono text-ink tabular-nums whitespace-nowrap">{fmtCurrencyMM(s.capex_mmusd)}</td>
                    <td className="py-2.5 px-3 font-mono text-slate tabular-nums whitespace-nowrap">{Number(s.carbon_intensity_kgco2_boe).toFixed(1)}</td>
                    <td className="py-2.5 pl-3">
                      {s.recommended ? (
                        <span className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold" style={{ backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }}>
                          Recommended
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate">Evaluated</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {recWells.length > 0 && (
            <div className="border-t border-line pt-3 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate font-medium">Recommended Infill Targets:</span>
              {recWells.map((w: any) => (
                <span key={w.name} className="rounded-full border border-flow/40 bg-raised px-2.5 py-0.5 font-mono text-[11px] text-flow-soft">
                  {w.name} ({w.type || 'INFILL'}, i={w.i}, j={w.j})
                </span>
              ))}
            </div>
          )}

          {/* Incremental Economics vs Base ("No Further Action") + Fair Equal-Budget Random Benchmark Audit */}
          {(benchAudit || optEcon) && (
            <div className="border-t border-line pt-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-[11.5px]">
              {benchAudit && (
                <div className="rounded-[10px] border border-line bg-basin/50 px-3.5 py-2.5 space-y-1">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-flow-soft">
                    Fair Benchmark Audit ({benchAudit.guided_evals} Guided vs {benchAudit.random_evals} Random · Same BHP Space)
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-ink">
                    <span>
                      Base (No Action): <strong>{baseEcon ? fmtCurrencyMM(baseEcon.npv_mmusd) : '—'}</strong>
                    </span>
                    <span>
                      ΔNPV vs Base:{' '}
                      <strong className={benchAudit.uplift_vs_base_mmusd >= 0 ? 'text-flow-soft' : 'text-amber-400'}>
                        {fmtCurrencyMM(benchAudit.uplift_vs_base_mmusd, true)}
                      </strong>
                    </span>
                    <span>
                      Random Mean ± Std: <strong>{fmtCurrencyMM(benchAudit.random_mean_npv_mmusd)} ± {fmtCurrencyMM(benchAudit.random_std_npv_mmusd)}</strong>
                    </span>
                    {benchAudit.risk_adjusted_objective_mmusd != null && (
                      <span>
                        Risk-Adj J (λ={benchAudit.risk_aversion_lambda ?? 0.5}): <strong className="text-flow-soft">{fmtCurrencyMM(benchAudit.risk_adjusted_objective_mmusd)}</strong>
                      </span>
                    )}
                    {Array.isArray(benchAudit.uplift_ci95_mmusd) && (
                      <span>
                        95% CI Uplift: <strong>[{fmtCurrencyMM(benchAudit.uplift_ci95_mmusd[0], true)}, {fmtCurrencyMM(benchAudit.uplift_ci95_mmusd[1], true)}]</strong>
                      </span>
                    )}
                  </div>
                </div>
              )}
              {optEcon && (
                <div className="rounded-[10px] border border-line bg-basin/50 px-3.5 py-2.5 space-y-1">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-gold">
                    Upgraded Fiscal &amp; Lifecycle Metrics (§15)
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-ink">
                    <span>CAPEX: <strong>{fmtCurrencyMM(optEcon.capex_mmusd)}</strong></span>
                    <span>ABEX: <strong>{fmtCurrencyMM(optEcon.abex_mmusd ?? 0)}</strong></span>
                    <span>PI: <strong>{optEcon.profitability_index != null ? `${optEcon.profitability_index}×` : '—'}</strong></span>
                    <span>UTC: <strong>{optEcon.unit_technical_cost_usd_boe != null ? `$${optEcon.unit_technical_cost_usd_boe}/boe` : '—'}</strong></span>
                  </div>
                  {optEcon.fiscal_notes && (
                    <div className="text-[10px] text-slate">{optEcon.fiscal_notes}</div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </PetroFlowShell>
  );
}
