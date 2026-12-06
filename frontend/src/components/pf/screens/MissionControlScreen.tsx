'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import type { EChartsOption } from 'echarts';
import { ArrowUpRight, Plus, Play, Database, Trash2 } from 'lucide-react';
import { PetroFlowShell } from '@/components/pf/PetroFlowShell';
import { EChartBox, useChartPalette } from '@/components/pf/EChartBox';
import { Reservoir3DCanvas } from '@/components/pf/Reservoir3DCanvas';
import { AIExplainer } from '@/components/pf/AIExplainer';
import { generateForecastSeries } from '@/lib/kestrelDemo';
import { usePFStore } from '@/lib/pfStore';
import { fmtRate, fmtVolumeMM } from '@/lib/v2api';

function MiniSparkline({ points, color }: { points: number[]; color: string }) {
  const safe = points.length >= 2 ? points : [1, 2];
  const max = Math.max(...safe);
  const min = Math.min(...safe);
  const coords = safe
    .map((v, i) => {
      const x = (i / (safe.length - 1)) * 74;
      const y = 24 - ((v - min) / (max - min || 1)) * 20;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const fillPath = `M0,26 L${coords.replace(/ /g, ' L')} L74,26 Z`;
  return (
    <svg width="76" height="26" viewBox="0 0 76 26" className="shrink-0 overflow-visible" aria-hidden="true">
      <path d={fillPath} fill={color} fillOpacity="0.16" />
      <polyline points={coords} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function MissionControlScreen() {
  const pal = useChartPalette();
  const unitMode = usePFStore((s) => s.unitMode);
  const liveStudies = usePFStore((s) => s.liveStudies);
  const publicDatasets = usePFStore((s) => s.publicDatasets);
  const activeStudy = usePFStore((s) => s.activeStudy);
  const activeStudyId = usePFStore((s) => s.activeStudyId);
  const activeGrid = usePFStore((s) => s.activeGrid);
  const activeRuns = usePFStore((s) => s.activeRuns);
  const messages = usePFStore((s) => s.messages);
  const selectStudy = usePFStore((s) => s.selectStudy);
  const deleteStudyById = usePFStore((s) => s.deleteStudyById);
  const setNewStudyModalOpen = usePFStore((s) => s.setNewStudyModalOpen);
  const launchActiveSimulation = usePFStore((s) => s.launchActiveSimulation);
  const backendOnline = usePFStore((s) => s.backendOnline);

  const summary = activeStudy?.summary;
  const optSim = activeStudy?.results?.optimization?.optimal_sim || activeStudy?.results?.simulation;
  const ts = optSim?.timeseries;
  const fallbackForecast = useMemo(() => generateForecastSeries('Base waterflood v3'), []);

  // Build real KPI cards from active backend study
  const ooipLabel = summary?.ooip_sm3 ? fmtVolumeMM(summary.ooip_sm3, unitMode) : '—';
  const rfPct = summary?.recovery_factor != null ? `${(summary.recovery_factor * 100).toFixed(1)}%` : '—';
  const wcPct = summary?.final_water_cut != null ? `${(summary.final_water_cut * 100).toFixed(1)}% final WC` : 'Run simulation';
  const npvVal = summary?.npv_mmusd != null ? `$${summary.npv_mmusd.toFixed(1)}M` : '—';
  const speSub =
    summary?.p90_npv_mmusd != null && summary?.p10_npv_mmusd != null
      ? `P90 $${summary.p90_npv_mmusd.toFixed(0)}M / P10 $${summary.p10_npv_mmusd.toFixed(0)}M`
      : 'SPE-PRMS pending';
  const completedCount = liveStudies.filter((s) => s.status === 'COMPLETED').length;

  const oilSpark: number[] = useMemo(() => {
    const arr: number[] = ts?.oil_rate_sm3d || [];
    if (arr.length < 4) return [4, 5, 6, 7, 6, 8];
    const step = Math.max(1, Math.floor(arr.length / 8));
    return arr.filter((_, i) => i % step === 0).slice(0, 8);
  }, [ts]);

  const kpis = [
    {
      label: 'Portfolio studies',
      value: String(liveStudies.length),
      sub: `${completedCount} simulated · ${publicDatasets.length} benchmarks`,
      spark: [1, 2, 3, Math.max(3, completedCount), Math.max(4, liveStudies.length)],
    },
    {
      label: 'Original oil in place',
      value: ooipLabel,
      sub: `${summary?.active_cells?.toLocaleString() ?? activeGrid?.grid_meta.active_cells?.toLocaleString() ?? '0'} cells · ${summary?.well_count ?? activeGrid?.wells.length ?? 0} wells`,
      spark: [20, 28, 35, 42, 48, 52],
    },
    {
      label: 'Recovery factor',
      value: rfPct,
      sub: wcPct,
      spark: oilSpark,
    },
    {
      label: 'After-tax NPV (P50)',
      value: npvVal,
      sub: speSub,
      spark: [summary?.p90_npv_mmusd ?? 100, summary?.p50_npv_mmusd ?? 180, summary?.npv_mmusd ?? 200, summary?.p10_npv_mmusd ?? 260],
    },
  ];

  // Production Snapshot chart: REAL backend timeseries when available!
  const prodOption: EChartsOption = useMemo(() => {
    if (ts && Array.isArray(ts.days) && ts.days.length > 0) {
      const labels = ts.days.map((d: number) => `${Math.round(d / 30.4)}m`);
      const oilSeries = (ts.oil_rate_sm3d || []).map((v: number) => fmtRate(v, unitMode).val);
      const waterSeries = (ts.water_rate_sm3d || []).map((v: number) => fmtRate(v, unitMode).val);
      const rateUnit = unitMode === 'FIELD' ? 'stb/d' : 'Sm³/d';
      return {
        backgroundColor: 'transparent',
        grid: { left: 54, right: 16, top: 28, bottom: 28 },
        tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 11 } },
        legend: { left: 54, top: 0, textStyle: { color: pal.slate, fontSize: 10 } },
        xAxis: {
          type: 'category',
          data: labels,
          axisLine: { lineStyle: { color: pal.grid } },
          axisLabel: { color: pal.slate, fontSize: 10 },
        },
        yAxis: {
          type: 'value',
          name: rateUnit,
          nameTextStyle: { color: pal.slate, fontSize: 10 },
          axisLabel: { color: pal.slate, fontSize: 10 },
          splitLine: { lineStyle: { color: pal.grid } },
        },
        dataZoom: [{ type: 'inside' }],
        series: [
          {
            name: `Oil rate (${rateUnit})`,
            type: 'line',
            data: oilSeries,
            smooth: true,
            symbol: 'none',
            lineStyle: { color: pal.flow, width: 2.4 },
            areaStyle: { color: pal.bandFill },
          },
          {
            name: `Water rate (${rateUnit})`,
            type: 'line',
            data: waterSeries,
            smooth: true,
            symbol: 'none',
            lineStyle: { color: pal.water, width: 1.8 },
          },
        ],
      };
    }

    // Offline synthetic fallback
    return {
      backgroundColor: 'transparent',
      grid: { left: 48, right: 16, top: 28, bottom: 28 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 11 } },
      legend: { left: 48, top: 0, textStyle: { color: pal.slate, fontSize: 10 } },
      xAxis: { type: 'category', data: fallbackForecast.months, axisLabel: { color: pal.slate, fontSize: 10, interval: 19 } },
      yAxis: { type: 'value', axisLabel: { color: pal.slate, fontSize: 10 }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [
        { name: 'P50 forecast', type: 'line', data: fallbackForecast.p50, smooth: true, symbol: 'none', lineStyle: { color: pal.flow, width: 2.2 } },
      ],
    };
  }, [ts, unitMode, pal, fallbackForecast]);

  const latestRun = activeRuns[0];
  const activityItems = useMemo(() => {
    const runEvents = (latestRun?.steps || []).map((st) => ({
      time: `${st.duration_s.toFixed(1)}s`,
      text: `${st.label} — ${st.detail || st.status}`,
      tone: st.status === 'DONE' ? ('done' as const) : st.status === 'FAILED' ? ('warn' as const) : ('run' as const),
    }));
    const agentEvents = messages
      .filter((m) => m.role === 'agent')
      .slice(-4)
      .map((m) => ({
        time: m.source ? m.source.split(' ')[0] : 'Agent',
        text: (m.text || '').replace(/[#*`]/g, '').slice(0, 110),
        tone: 'done' as const,
      }));
    return [...runEvents, ...agentEvents].slice(0, 7);
  }, [latestRun, messages]);

  return (
    <PetroFlowShell screen="mission">
      <div className="space-y-4 max-w-[1440px] mx-auto">
        {/* Clean Real Engineering Header (Zero hardcoded persona name) */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-[24px] font-bold tracking-[-0.02em] text-ink leading-tight">
              {activeStudy ? activeStudy.name : 'Mission Control'}
            </h1>
            <p className="text-[12.5px] text-slate mt-0.5">
              {activeStudy
                ? `Field: ${activeStudy.field_name || 'Unassigned'} · Status: ${activeStudy.status} · Solver: ${activeStudy.solver_tier || 'pending'} · Units: ${unitMode}`
                : backendOnline
                ? 'Select a study below or click + New Study to upload field data or load an Equinor Volve / SPE9 / SPE1 / Norne benchmark.'
                : 'Offline preview mode — start FastAPI backend to load live studies and run 3D simulations.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setNewStudyModalOpen(true)}
              className="pf-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Study / Upload Data</span>
            </button>
            {activeStudy && activeStudy.qc?.is_complete && (
              <button
                type="button"
                onClick={() => launchActiveSimulation('full_fdp')}
                className="pf-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Run 3D Simulation</span>
              </button>
            )}
          </div>
        </div>

        {/* 4 Live Study KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {kpis.map((kpi) => (
            <div key={kpi.label} className="pf-card px-4 py-3.5 flex items-end justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-slate">{kpi.label}</div>
                <div className="font-display text-[24px] font-bold tracking-[-0.02em] text-flow-soft tabular-nums leading-tight mt-1 truncate">
                  {kpi.value}
                </div>
                <div className="text-[11px] text-slate mt-1 truncate">{kpi.sub}</div>
              </div>
              <MiniSparkline points={kpi.spark} color={pal.gold} />
            </div>
          ))}
        </div>

        {/* Row 1: Real 3D Reservoir Overview + Real Production Snapshot */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="pf-card p-3.5 flex flex-col">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-[13px] font-semibold text-ink truncate">
                  {activeStudy ? `${activeStudy.field_name || activeStudy.name} — 3D reservoir model` : '3D reservoir overview'}
                </h2>
                <AIExplainer
                  title="3D Reservoir Model Overview"
                  whatItIs="Live 3D finite-volume corner-point grid showing structural elevation, porosity distribution, fault offsets, and active producer/injector trajectories."
                  howItHelps="Helps subsurface teams visually identify un-swept oil pockets, fault compartmentalization, and injector-to-producer spacing before committing infill CAPEX."
                  screen="mission"
                  contextSummary={{
                    study: activeStudy?.name || 'Demo',
                    grid: activeGrid ? `${activeGrid.grid_meta.nx}x${activeGrid.grid_meta.ny}x${activeGrid.grid_meta.nz}` : 'Preview',
                    wells: activeGrid?.wells.length ?? summary?.well_count ?? 0,
                    ooip: ooipLabel,
                  }}
                />
                <Link
                  href="/workspace/model-3d"
                  className="inline-flex items-center gap-0.5 text-[11px] text-slate hover:text-flow-soft shrink-0"
                >
                  <span>Full 3D</span>
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>
              <span
                className="rounded-full px-2.5 py-0.5 text-[10px] font-mono font-medium shrink-0"
                style={{ backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }}
              >
                {activeGrid ? `${activeGrid.grid_meta.nx}×${activeGrid.grid_meta.ny}×${activeGrid.grid_meta.nz}` : 'Porosity'}
              </span>
            </div>
            <div className="h-[268px] w-full rounded-[10px] overflow-hidden border border-line">
              <Reservoir3DCanvas liveGrid={activeGrid} property="porosity" compact autoRotate stageMode="theme-adaptive" />
            </div>
          </div>

          <div className="pf-card p-3.5">
            <EChartBox
              title={ts ? 'Simulated field oil & water rates' : 'Production snapshot'}
              option={prodOption}
              height={268}
              toolbar
              explainScreen="mission"
              explainer={{
                whatItIs: 'Simulated field oil production and water breakthrough rates generated by the 3D TPFA-IMPES black-oil reservoir engine.',
                howItHelps: 'Reveals peak rate sustainability, decline steepness, and waterflood breakthrough timing so engineers can optimize injection balance and infill timing.',
                contextSummary: {
                  study: activeStudy?.name || 'Demo',
                  recovery_factor: rfPct,
                  final_water_cut: wcPct,
                  npv_p50: npvVal,
                },
              }}
              explainPrompt={`Explain the simulated oil and water production profile for "${activeStudy?.name || 'this study'}" and recommend actions to improve recovery.`}
            />
          </div>
        </div>

        {/* Row 2: Live Portfolio Studies Table + Real Run & Agent Activity Feed */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="pf-card p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <h2 className="text-[13px] font-semibold text-ink">Active studies (SQLite store)</h2>
                <AIExplainer
                  title="Study Portfolio Table"
                  whatItIs="All live reservoir & field development studies persisted in the PetroFlow SQLite backend, including real benchmarks (Volve, SPE9, SPE1, Norne) and uploaded decks."
                  howItHelps="Click any study row to switch the entire workstation (3D grid, charts, well logs, economics, and persistent Agent memory) to that asset."
                  screen="mission"
                  contextSummary={{ total_studies: liveStudies.length, completed: completedCount }}
                />
              </div>
              <button
                type="button"
                onClick={() => setNewStudyModalOpen(true)}
                className="text-[11px] font-semibold text-flow-soft hover:underline"
              >
                + New / Benchmark
              </button>
            </div>

            {liveStudies.length === 0 ? (
              <div className="rounded-[10px] border border-dashed border-line-strong p-5 text-center space-y-2">
                <Database className="mx-auto h-5 w-5 text-slate" />
                <div className="text-xs text-ink font-medium">No studies in workspace yet</div>
                <button
                  type="button"
                  onClick={() => setNewStudyModalOpen(true)}
                  className="pf-btn-primary px-4 py-1.5 text-xs"
                >
                  Upload Files or Load Equinor Volve / SPE9
                </button>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
                {liveStudies.map((st) => {
                  const selected = st.id === activeStudyId;
                  return (
                    <div
                      key={st.id}
                      className={`flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 transition-colors ${
                        selected ? 'bg-raised border border-flow/40' : 'hover:bg-raised/70 border border-transparent'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectStudy(st.id)}
                        className="flex-1 min-w-0 text-left"
                      >
                        <div className="text-xs font-semibold text-ink truncate">{st.name}</div>
                        <div className="text-[10px] text-slate truncate font-mono">
                          {st.field_name || st.data_kind} · {st.summary?.well_count ?? 0} wells ·{' '}
                          {st.summary?.npv_mmusd != null ? `NPV $${st.summary.npv_mmusd.toFixed(1)}M` : 'Not simulated'}
                        </div>
                      </button>

                      <span
                        className="rounded-full px-2 py-0.5 text-[9px] font-mono font-semibold shrink-0"
                        style={
                          st.status === 'COMPLETED'
                            ? { backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }
                            : st.status === 'BLOCKED'
                            ? { backgroundColor: 'var(--c-chip-err-bg)', color: 'var(--c-chip-err-fg)' }
                            : { backgroundColor: 'var(--c-chip-warn-bg)', color: 'var(--c-chip-warn-fg)' }
                        }
                      >
                        {st.status}
                      </span>

                      <button
                        type="button"
                        onClick={() => deleteStudyById(st.id)}
                        aria-label={`Delete study ${st.name}`}
                        title="Delete study"
                        className="p-1 text-slate hover:text-fault transition-colors shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Live Run & Agent Activity Feed */}
          <div className="pf-card p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <h2 className="text-[13px] font-semibold text-ink">Execution &amp; Agent Audit Trail</h2>
                <AIExplainer
                  title="Execution & Agent Audit Trail"
                  whatItIs="Live chronological trace of workflow stages (Ingest, QC, Physics, 3D Solver, Optimization) and verified Agent tool actions for the active study."
                  howItHelps="Provides full SPE-PRMS auditability so every simulation run and AI decision can be traced to its exact inputs."
                  screen="mission"
                  contextSummary={{ active_study: activeStudy?.name || 'None', run_status: latestRun?.status || 'NONE' }}
                />
              </div>
              <Link href="/workspace/agent-plan" className="text-[11px] text-flow-soft hover:underline">
                View full plan
              </Link>
            </div>
            <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
              {activityItems.length === 0 ? (
                <div className="text-xs text-slate py-4">
                  No workflow executions recorded for this study yet. Click <strong>Run 3D Simulation</strong> or ask PetroFlow Agent to take charge.
                </div>
              ) : (
                activityItems.map((item, idx) => (
                  <div key={idx} className="flex items-start gap-2.5">
                    <span
                      className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                      style={{
                        backgroundColor:
                          item.tone === 'warn' ? 'var(--c-fault)' : item.tone === 'run' ? 'var(--c-gold)' : 'var(--c-flow)',
                      }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="font-mono text-[10px] text-slate">{item.time}</div>
                      <div className="text-[12px] text-ink leading-snug">{item.text}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </PetroFlowShell>
  );
}
