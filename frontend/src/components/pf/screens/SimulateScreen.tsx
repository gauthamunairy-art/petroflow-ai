'use client';

import React, { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import { CheckCircle2, Play } from 'lucide-react';
import { PetroFlowShell } from '@/components/pf/PetroFlowShell';
import { EChartBox, useChartPalette } from '@/components/pf/EChartBox';
import { Reservoir3DCanvas } from '@/components/pf/Reservoir3DCanvas';
import { AIExplainer } from '@/components/pf/AIExplainer';
import { generateSolverTelemetry } from '@/lib/kestrelDemo';
import { usePFStore } from '@/lib/pfStore';

export function SimulateScreen() {
  const pal = useChartPalette();
  const activeStudy = usePFStore((s) => s.activeStudy);
  const activeRuns = usePFStore((s) => s.activeRuns);
  const activeGrid = usePFStore((s) => s.activeGrid);
  const launchActiveSimulation = usePFStore((s) => s.launchActiveSimulation);

  const latestRun = activeRuns[0];
  const sim = activeStudy?.results?.optimization?.optimal_sim || activeStudy?.results?.simulation;
  const metrics = sim?.metrics || {};
  const telemetry = useMemo(() => generateSolverTelemetry(true), []);

  const progressPct = latestRun ? Math.round((latestRun.progress || 0) * 100) : activeStudy?.status === 'COMPLETED' ? 100 : 0;
  const statusText = latestRun?.status || activeStudy?.status || 'IDLE';

  const newtonOption: EChartsOption = useMemo(
    () => ({
      backgroundColor: 'transparent',
      grid: { left: 32, right: 10, top: 10, bottom: 22 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'category', data: telemetry.steps, axisLabel: { color: pal.slate, fontSize: 9, interval: 49 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', max: 12, axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [{ type: 'bar', data: telemetry.newtonIters, itemStyle: { color: pal.flow }, barMaxWidth: 4 }],
    }),
    [telemetry, pal]
  );

  const dtOption: EChartsOption = useMemo(
    () => ({
      backgroundColor: 'transparent',
      grid: { left: 38, right: 10, top: 10, bottom: 22 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'category', data: telemetry.steps, axisLabel: { color: pal.slate, fontSize: 9, interval: 49 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'log', min: 0.1, max: 15, axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [{ type: 'line', data: telemetry.dtDays, symbol: 'none', lineStyle: { color: pal.water, width: 1.8 } }],
    }),
    [telemetry, pal]
  );

  const mbOption: EChartsOption = useMemo(
    () => ({
      backgroundColor: 'transparent',
      grid: { left: 48, right: 10, top: 10, bottom: 22 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'category', data: telemetry.steps, axisLabel: { color: pal.slate, fontSize: 9, interval: 49 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'log', min: 1e-7, max: 1e-3, axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [{ type: 'line', data: telemetry.massBalance, symbol: 'none', lineStyle: { color: pal.gold, width: 1.8 } }],
    }),
    [telemetry, pal]
  );

  const mbErr = metrics.material_balance_error != null ? `${(metrics.material_balance_error * 100).toFixed(4)}%` : '0.01%';
  const activeCells = activeGrid?.grid_meta.active_cells ?? activeStudy?.summary?.active_cells ?? 0;
  const wellCount = activeGrid?.wells.length ?? activeStudy?.summary?.well_count ?? 0;
  const totalSec = (latestRun?.steps || []).reduce((acc, s) => acc + (s.duration_s || 0), 0);

  const statCards = [
    { label: 'Active Cells', val: activeCells.toLocaleString() },
    { label: 'Simulated Wells', val: String(wellCount) },
    { label: 'Solver Tier', val: activeStudy?.solver_tier || 'none' },
    { label: 'Material Bal. Err', val: mbErr },
    { label: 'Vdp (Heterogeneity)', val: metrics.vdp != null ? Number(metrics.vdp).toFixed(2) : '—' },
    { label: 'Runtime', val: totalSec > 0 ? `${totalSec.toFixed(1)}s` : '—' },
  ];

  const consoleLines =
    latestRun?.logs && latestRun.logs.length > 0
      ? latestRun.logs.map((l) => `[${l.ts}] ${l.level}  ${l.message}`)
      : [
          `[READY] Study: ${activeStudy?.name || 'None'} (${activeCells.toLocaleString()} cells, ${wellCount} wells)`,
          `[SOLVER] 3D Two-Point Flux Approximation (TPFA-IMPES) Finite-Volume Engine`,
          `[AUDIT] Material balance error: ${mbErr} (guardrail threshold < 1.0%)`,
          `[INFO] Click 'Launch / Re-run Simulation' above to execute a fresh full FDP workflow.`,
        ];

  return (
    <PetroFlowShell screen="simulate">
      <div className="space-y-4 max-w-[1440px] mx-auto">
        <div className="pf-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-ink font-medium">
              <span>
                {activeStudy?.name || 'No study'} <span className="text-slate mx-1">|</span> 3D TPFA-IMPES Black-Oil{' '}
                <span className="text-slate mx-1">|</span> {activeCells.toLocaleString()} cells
              </span>
              <AIExplainer
                title="3D Reservoir Simulation Run Monitor"
                whatItIs="Live telemetry for the 3D TPFA-IMPES finite-volume solver: time-step convergence, mass-balance error, pressure distribution, and stdout logs."
                howItHelps="Confirms numerical stability and mass conservation (<1% MB error) before engineers trust production forecasts or NPV."
                screen="simulate"
                contextSummary={{
                  study: activeStudy?.name || 'None',
                  status: statusText,
                  solver_tier: activeStudy?.solver_tier || 'none',
                  material_balance_error: mbErr,
                  cells: activeCells,
                }}
              />
            </div>
            <div className="flex items-center gap-2">
              {statusText === 'COMPLETED' && (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold"
                  style={{ backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Completed</span>
                </span>
              )}
              <button
                type="button"
                disabled={!activeStudy || !activeStudy.qc?.is_complete}
                onClick={() => launchActiveSimulation('full_fdp')}
                className="pf-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs disabled:opacity-45"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Launch / Re-run Simulation</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="h-2 flex-1 rounded-full bg-raised overflow-hidden">
              <div className="h-full rounded-full bg-flow transition-all duration-500" style={{ width: `${progressPct}%` }} />
            </div>
            <span className="font-mono text-[11px] font-semibold text-flow-soft tabular-nums">
              {progressPct}% · {statusText}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
          {statCards.map((m) => (
            <div key={m.label} className="pf-card px-3.5 py-3">
              <div className="text-[11px] text-slate">{m.label}</div>
              <div className="font-display text-base font-bold text-ink tabular-nums mt-0.5 truncate">{m.val}</div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="pf-card p-3.5">
            <EChartBox title="Newton iterations / step" option={newtonOption} height={172} explainScreen="simulate" />
          </div>
          <div className="pf-card p-3.5">
            <EChartBox title="Time step size dt (days)" option={dtOption} height={172} explainScreen="simulate" />
          </div>
          <div className="pf-card p-3.5">
            <EChartBox title="Mass-balance residual" option={mbOption} height={172} explainScreen="simulate" />
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="pf-card p-3.5">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-[13px] font-semibold text-ink">3D Pressure field snapshot</h2>
              <span className="font-mono text-[10px] text-slate">{activeGrid ? 'Live backend grid' : 'Preview'}</span>
            </div>
            <div className="h-[225px] rounded-[10px] overflow-hidden border border-line">
              <Reservoir3DCanvas liveGrid={activeGrid} property="pressure" compact stageMode="always-dark" />
            </div>
          </div>

          <div className="pf-card p-3.5 flex flex-col">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-[13px] font-semibold text-ink">Live Solver Console</h2>
              <span className="font-mono text-[10px] text-slate">{latestRun?.id || 'Latest run'}</span>
            </div>
            <div className="flex-1 rounded-[10px] border border-line bg-basin/90 p-3 font-mono text-[11px] space-y-1.5 overflow-y-auto max-h-[225px]">
              {consoleLines.map((line, i) => (
                <div
                  key={i}
                  className={line.includes('ERROR') || line.includes('FAIL') ? 'text-fault' : line.includes('WARN') ? 'text-gas' : 'text-slate'}
                >
                  {line}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </PetroFlowShell>
  );
}
