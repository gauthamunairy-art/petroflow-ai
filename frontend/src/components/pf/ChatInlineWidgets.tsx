'use client';

import React, { useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { Box, LineChart, Layers, BarChart3, SlidersHorizontal } from 'lucide-react';
import { ChatWidgetSpec, fmtCurrencyMM, fmtRate } from '@/lib/v2api';
import { usePFStore } from '@/lib/pfStore';
import { GridProperty, Reservoir3DCanvas } from './Reservoir3DCanvas';
import { EChartBox, useChartPalette } from './EChartBox';

function Inline3DWidget({ spec, expanded }: { spec: ChatWidgetSpec; expanded: boolean }) {
  const activeGrid = usePFStore((s) => s.activeGrid);
  const activeStudy = usePFStore((s) => s.activeStudy);
  const openTweakDrawer = usePFStore((s) => s.openTweakDrawer);
  const [prop, setProp] = useState<GridProperty>(spec.property || 'sw');

  return (
    <div className="rounded-[12px] border border-line bg-panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
        <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink">
          <Box className="h-3.5 w-3.5 text-flow-soft" />
          <span>{spec.title || `Interactive 3D Model — ${activeStudy?.name || 'Reservoir'}`}</span>
        </span>
        <div className="flex items-center gap-1">
          {(['sw', 'porosity', 'permeability', 'pressure'] as GridProperty[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setProp(p)}
              className={`rounded-full px-2 py-0.5 font-mono text-[10px] transition-colors ${
                prop === p ? 'bg-flow text-on-flow font-semibold' : 'bg-raised text-slate hover:text-ink'
              }`}
            >
              {p === 'sw' ? 'Sw' : p === 'porosity' ? 'Poro' : p === 'permeability' ? 'Perm' : 'Press'}
            </button>
          ))}
          <button
            type="button"
            onClick={() => openTweakDrawer(spec.title || '3D Reservoir Model', 'rock')}
            className="inline-flex items-center gap-1 rounded-full border border-line bg-raised px-2 py-0.5 text-[10px] text-slate hover:border-flow hover:text-flow-soft transition-colors"
            title="View source values & tweak 3D reservoir parameters live"
          >
            <SlidersHorizontal className="h-2.5 w-2.5" />
            <span>Tune</span>
          </button>
        </div>
      </div>
      <div style={{ height: expanded ? 'min(340px, 42dvh)' : 210 }} className="w-full">
        <Reservoir3DCanvas liveGrid={activeGrid} property={prop} compact={!expanded} stageMode="always-dark" />
      </div>
    </div>
  );
}

function InlineProductionWidget({ spec, expanded }: { spec: ChatWidgetSpec; expanded: boolean }) {
  const pal = useChartPalette();
  const activeStudy = usePFStore((s) => s.activeStudy);
  const unitMode = usePFStore((s) => s.unitMode);
  const openTweakDrawer = usePFStore((s) => s.openTweakDrawer);
  const ts = (activeStudy?.results?.optimization?.optimal_sim || activeStudy?.results?.simulation)?.timeseries;
  const rateUnit = unitMode === 'FIELD' ? 'stb/d' : 'Sm³/d';

  const option: EChartsOption = useMemo(() => {
    const days: number[] = ts?.days || [30, 180, 365, 730, 1095, 1460, 1825, 2555, 3285];
    const oil = ts?.oil_rate_sm3d
      ? ts.oil_rate_sm3d.map((v: number) => fmtRate(v, unitMode).val)
      : [14000, 12500, 10800, 8600, 6900, 5800, 4900, 3800, 3100];
    const water = ts?.water_rate_sm3d
      ? ts.water_rate_sm3d.map((v: number) => fmtRate(v, unitMode).val)
      : [500, 1400, 2900, 5200, 7400, 8800, 9600, 10800, 11500];
    const condRaw = (ts as Record<string, number[] | undefined> | undefined)?.condensate_rate_sm3d;
    const cond = condRaw ? condRaw.map((v: number) => fmtRate(v, unitMode).val) : null;
    const series: any[] = [
      { name: `Oil (${rateUnit})`, type: 'line', data: oil, smooth: true, symbol: 'none', lineStyle: { color: pal.flow, width: 2.2 }, areaStyle: { color: pal.bandFill } },
      { name: `Water (${rateUnit})`, type: 'line', data: water, smooth: true, symbol: 'none', lineStyle: { color: pal.water, width: 1.8 } },
    ];
    if (cond && cond.some((v) => v > 0)) {
      series.push({ name: `Condensate (${rateUnit})`, type: 'line', data: cond, smooth: true, symbol: 'none', lineStyle: { color: pal.gas, width: 1.6, type: 'dashed' } });
    }
    return {
      backgroundColor: 'transparent',
      grid: { left: 50, right: 14, top: 28, bottom: 24 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      legend: { top: 0, left: 50, textStyle: { color: pal.slate, fontSize: 10 } },
      xAxis: { type: 'category', data: days.map((d) => `${Math.round(d / 30.4)}m`), axisLabel: { color: pal.slate, fontSize: 9 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      series,
    };
  }, [ts, unitMode, rateUnit, pal]);

  return (
    <div className="rounded-[12px] border border-line bg-panel p-3">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink">
          <LineChart className="h-3.5 w-3.5 text-flow-soft" />
          <span>{spec.title || 'Simulated Oil, Water & Condensate Production'}</span>
        </div>
        <button
          type="button"
          onClick={() => openTweakDrawer(spec.title || 'Production Profiles', 'fluid')}
          className="inline-flex items-center gap-1 rounded-full border border-line bg-raised px-2 py-0.5 text-[10px] text-slate hover:border-flow hover:text-flow-soft transition-colors"
        >
          <SlidersHorizontal className="h-2.5 w-2.5" />
          <span>Tune</span>
        </button>
      </div>
      <EChartBox option={option} height={expanded ? 240 : 175} />
    </div>
  );
}

function InlineScenariosWidget({ spec, expanded }: { spec: ChatWidgetSpec; expanded: boolean }) {
  const pal = useChartPalette();
  const activeScenarios = usePFStore((s) => s.activeScenarios);
  const openTweakDrawer = usePFStore((s) => s.openTweakDrawer);
  const scenarios = activeScenarios?.scenarios || [];

  const shortName = (name: string) => {
    const low = name.toLowerCase();
    if (low.includes('do-nothing') || low.includes('base')) return 'Base';
    if (low.includes('esp')) return 'ESP Lift';
    if (low.includes('infill')) return 'Infill';
    if (low.includes('co2') || low.includes('eor')) return 'CO2-EOR';
    return name.slice(0, 12);
  };

  const option: EChartsOption = useMemo(
    () => ({
      backgroundColor: 'transparent',
      grid: { left: 52, right: 12, top: 24, bottom: 28 },
      legend: { top: 0, right: 6, textStyle: { color: pal.slate, fontSize: 10 } },
      tooltip: { trigger: 'axis', valueFormatter: (v) => fmtCurrencyMM(Number(v)), backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'category', data: scenarios.map((s) => shortName(s.name)), axisLabel: { color: pal.ink, fontSize: 9.5, interval: 0 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', axisLabel: { color: pal.slate, fontSize: 9, formatter: (v: number) => fmtCurrencyMM(v) }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [
        { name: 'P50 NPV', type: 'bar', data: scenarios.map((s) => s.p50_npv_mmusd), barMaxWidth: 26, itemStyle: { color: pal.flow, borderRadius: [4, 4, 0, 0] } },
        { name: 'CAPEX', type: 'bar', data: scenarios.map((s) => s.capex_mmusd), barMaxWidth: 22, itemStyle: { color: pal.gas, borderRadius: [4, 4, 0, 0] } },
      ],
    }),
    [scenarios, pal]
  );

  if (scenarios.length === 0) return null;

  return (
    <div className="rounded-[12px] border border-line bg-panel p-3">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink">
          <BarChart3 className="h-3.5 w-3.5 text-flow-soft" />
          <span>{spec.title || 'FDP Scenarios — NPV vs CAPEX'}</span>
        </div>
        <button
          type="button"
          onClick={() => openTweakDrawer(spec.title || 'FDP Economics', 'economics')}
          className="inline-flex items-center gap-1 rounded-full border border-line bg-raised px-2 py-0.5 text-[10px] text-slate hover:border-flow hover:text-flow-soft transition-colors"
        >
          <SlidersHorizontal className="h-2.5 w-2.5" />
          <span>Tune</span>
        </button>
      </div>
      <EChartBox option={option} height={expanded ? 230 : 175} />
    </div>
  );
}

function InlineWellLogsWidget({ spec, expanded }: { spec: ChatWidgetSpec; expanded: boolean }) {
  const pal = useChartPalette();
  const activeCorrelation = usePFStore((s) => s.activeCorrelation);
  const w = activeCorrelation?.wells?.[0];

  const option: EChartsOption = useMemo(() => {
    const depths = (w?.md || [2000, 2050, 2100, 2150, 2200]).map((d) => Math.round(d));
    return {
      backgroundColor: 'transparent',
      grid: [
        { left: 42, right: '52%', top: 24, bottom: 18 },
        { left: '54%', right: 12, top: 24, bottom: 18 },
      ],
      xAxis: [
        { gridIndex: 0, position: 'top', type: 'value', min: 0, max: 160, name: 'GR (API)', nameLocation: 'middle', nameGap: 10, nameTextStyle: { color: pal.ink, fontSize: 10 }, axisLabel: { show: false } },
        { gridIndex: 1, position: 'top', type: 'log', min: 0.2, max: 200, name: 'Rt (ohm-m)', nameLocation: 'middle', nameGap: 10, nameTextStyle: { color: pal.ink, fontSize: 10 }, axisLabel: { show: false } },
      ],
      yAxis: [
        { gridIndex: 0, type: 'category', inverse: true, data: depths, axisLabel: { color: pal.slate, fontSize: 9 } },
        { gridIndex: 1, type: 'category', inverse: true, data: depths, axisLabel: { show: false } },
      ],
      series: [
        { type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: w?.gr_api || [40, 95, 38, 110, 42], symbol: 'none', lineStyle: { color: pal.flow, width: 1.6 } },
        { type: 'line', xAxisIndex: 1, yAxisIndex: 1, data: w?.res_deep_ohmm || [45, 4, 62, 3, 30], symbol: 'none', lineStyle: { color: pal.gas, width: 1.6 } },
      ],
    };
  }, [w, pal]);

  return (
    <div className="rounded-[12px] border border-line-strong bg-panel p-3">
      <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-flow-soft mb-1.5">
        <Layers className="h-3.5 w-3.5" />
        <span>{spec.title || `Well Logs — ${w?.well_name || 'Active Well'}`}</span>
      </div>
      <EChartBox option={option} height={expanded ? 220 : 170} />
    </div>
  );
}

export function ChatInlineWidgets({ widgets, expanded }: { widgets?: ChatWidgetSpec[]; expanded: boolean }) {
  if (!widgets || widgets.length === 0) return null;
  return (
    <div className={`grid gap-3 pt-1 ${expanded && widgets.length > 1 ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
      {widgets.map((w, idx) => {
        if (w.type === '3d_model') return <Inline3DWidget key={idx} spec={w} expanded={expanded} />;
        if (w.type === 'production_chart') return <InlineProductionWidget key={idx} spec={w} expanded={expanded} />;
        if (w.type === 'scenarios_table') return <InlineScenariosWidget key={idx} spec={w} expanded={expanded} />;
        if (w.type === 'well_logs') return <InlineWellLogsWidget key={idx} spec={w} expanded={expanded} />;
        return <InlineProductionWidget key={idx} spec={w} expanded={expanded} />;
      })}
    </div>
  );
}
