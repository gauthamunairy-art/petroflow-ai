'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { Download, Search } from 'lucide-react';
import { PetroFlowShell } from '@/components/pf/PetroFlowShell';
import { EChartBox, useChartPalette } from '@/components/pf/EChartBox';
import { KESTREL_WELLS, generateForecastSeries } from '@/lib/kestrelDemo';
import { usePFStore } from '@/lib/pfStore';
import { api, fmtRate } from '@/lib/v2api';

export function ForecastScreen() {
  const pal = useChartPalette();
  const unitMode = usePFStore((s) => s.unitMode);
  const activeStudy = usePFStore((s) => s.activeStudy);
  const activeStudyId = usePFStore((s) => s.activeStudyId);
  const activeGrid = usePFStore((s) => s.activeGrid);
  const selectedWells = usePFStore((s) => s.selectedWells);
  const toggleWell = usePFStore((s) => s.toggleWell);
  const clearWells = usePFStore((s) => s.clearWells);

  // Phase 7 P0 Summary-Vector Browser state (§18.5 A)
  const [viewMode, setViewMode] = useState<'dashboard' | 'vectors'>('dashboard');
  const [vecQuery, setVecQuery] = useState('');
  const [selectedVec, setSelectedVec] = useState('FOPR');
  const [vecData, setVecData] = useState<{
    available_keys: string[];
    cases: Record<string, { label: string; tier: string; days: number[]; vectors: Record<string, number[]>; units: Record<string, string> }>;
  } | null>(null);

  useEffect(() => {
    if (viewMode !== 'vectors' || !activeStudyId || activeStudyId === 'kestrel-demo') return;
    api
      .getVectors(activeStudyId)
      .then((res) => {
        setVecData({ available_keys: res.available_keys, cases: res.cases });
        if (res.available_keys.length > 0 && !res.available_keys.includes(selectedVec)) {
          setSelectedVec(res.available_keys[0]!);
        }
      })
      .catch(() => null);
  }, [viewMode, activeStudyId]);

  const filteredVecKeys = useMemo(() => {
    const all = vecData?.available_keys || ['FOPR', 'FWPR', 'FGPR', 'FWIR', 'FOPT', 'FWCT', 'FPR'];
    if (!vecQuery.trim()) return all;
    const q = vecQuery.trim().toUpperCase();
    return all.filter((k) => k.toUpperCase().includes(q));
  }, [vecData, vecQuery]);

  const vectorBrowserOpt: EChartsOption = useMemo(() => {
    if (!vecData) {
      return {
        backgroundColor: 'transparent',
        title: { text: 'Loading summary vectors...', left: 'center', top: 'middle', textStyle: { color: pal.slate, fontSize: 12 } },
      };
    }
    const palette = [pal.flow, pal.gold, '#34d399', '#60a5fa', '#f472b6'];
    const series: any[] = [];
    let unitLbl = '';
    Object.entries(vecData.cases).forEach(([, c], idx) => {
      const vals = c.vectors[selectedVec];
      if (!vals || !vals.length) return;
      if (!unitLbl && c.units[selectedVec]) unitLbl = c.units[selectedVec];
      const isHist = c.tier === 'measured_history';
      series.push({
        name: `${c.label} (${c.tier === 'opm_flow_verified' ? 'OPM' : isHist ? 'Obs' : 'Proxy'})`,
        type: isHist ? 'scatter' : 'line',
        smooth: !isHist,
        symbol: isHist ? 'circle' : 'none',
        symbolSize: isHist ? 6 : 0,
        data: c.days.map((d, i) => [Number((d / 365.25).toFixed(2)), vals[i]]),
        lineStyle: !isHist
          ? { color: palette[idx % palette.length], width: c.tier === 'opm_flow_verified' ? 2.6 : 1.9, type: c.label.includes('Base') ? 'dashed' : 'solid' }
          : undefined,
        itemStyle: { color: palette[idx % palette.length] },
      });
    });
    return {
      backgroundColor: 'transparent',
      grid: { left: 60, right: 20, top: 38, bottom: 32 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      legend: { top: 2, left: 56, textStyle: { color: pal.slate, fontSize: 10 } },
      xAxis: { type: 'value', name: 'Time (years)', nameLocation: 'middle', nameGap: 20, nameTextStyle: { color: pal.slate, fontSize: 9.5 }, axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', name: unitLbl || selectedVec, nameTextStyle: { color: pal.slate, fontSize: 9.5 }, axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      dataZoom: [{ type: 'inside' }],
      series,
    };
  }, [vecData, selectedVec, pal]);

  const optSim = activeStudy?.results?.optimization?.optimal_sim || activeStudy?.results?.simulation;
  const baseSim = activeStudy?.results?.simulation;
  const ts = optSim?.timeseries;
  const fallback = useMemo(() => generateForecastSeries('Base waterflood v3', selectedWells), [selectedWells]);

  const rateUnit = unitMode === 'FIELD' ? 'stb/d' : 'Sm³/d';
  const volUnit = unitMode === 'FIELD' ? 'MMstb' : 'MMSm³';
  const pressUnit = unitMode === 'FIELD' ? 'psia' : 'bar';
  const sm3ToMM = unitMode === 'FIELD' ? 1 / 0.1589873 / 1e6 : 1 / 1e6;
  const barToP = unitMode === 'FIELD' ? 14.5038 : 1;

  const xLabels: string[] = useMemo(() => {
    if (ts?.days?.length) return ts.days.map((d: number) => `${Math.round(d / 30.4)}m`);
    return fallback.months.map((m) => `${m}m`);
  }, [ts, fallback]);

  const oilRateSeries: number[] = useMemo(() => {
    if (ts?.oil_rate_sm3d?.length) return ts.oil_rate_sm3d.map((v: number) => fmtRate(v, unitMode).val);
    return fallback.months.map((_, i) => fallback.p50[i] ?? fallback.historyPoints[i]?.[1] ?? 15000);
  }, [ts, unitMode, fallback]);

  const baseOilRateSeries: number[] | null = useMemo(() => {
    const bts = baseSim?.timeseries?.oil_rate_sm3d;
    if (bts?.length && baseSim !== optSim) return bts.map((v: number) => fmtRate(v, unitMode).val);
    return null;
  }, [baseSim, optSim, unitMode]);

  const condRateSeries: number[] | null = useMemo(() => {
    const raw = (ts as Record<string, number[] | undefined> | undefined)?.condensate_rate_sm3d;
    if (raw?.length) return raw.map((v: number) => fmtRate(v, unitMode).val);
    return null;
  }, [ts, unitMode]);

  const cumOilSeries: number[] = useMemo(() => {
    if (ts?.cum_oil_sm3?.length) return ts.cum_oil_sm3.map((v: number) => Number((v * sm3ToMM).toFixed(2)));
    return fallback.cumOil;
  }, [ts, sm3ToMM, fallback]);

  const wcSeries: number[] = useMemo(() => {
    if (ts?.water_cut?.length) return ts.water_cut.map((v: number) => Number((v * 100).toFixed(1)));
    return fallback.waterCut;
  }, [ts, fallback]);

  const gorSeries: number[] = useMemo(() => {
    if (ts?.gas_rate_sm3d?.length && ts?.oil_rate_sm3d?.length) {
      return ts.gas_rate_sm3d.map((g: number, i: number) => {
        const o = Math.max(0.1, ts.oil_rate_sm3d[i] || 0.1);
        return Math.round((g / o) * (unitMode === 'FIELD' ? 5.615 : 1));
      });
    }
    return fallback.gor;
  }, [ts, unitMode, fallback]);

  const pressureSeries: number[] = useMemo(() => {
    if (ts?.avg_pressure_bar?.length) return ts.avg_pressure_bar.map((p: number) => Math.round(p * barToP));
    return fallback.pressure;
  }, [ts, barToP, fallback]);

  const wellChips = activeGrid?.wells?.length
    ? activeGrid.wells.slice(0, 10).map((w) => w.name)
    : KESTREL_WELLS.map((w) => w.id);

  const oilOpt: EChartsOption = useMemo(() => {
    const series: any[] = [
      { name: `Optimized FDP (${rateUnit})`, type: 'line', data: oilRateSeries, smooth: true, symbol: 'none', lineStyle: { color: pal.flow, width: 2.2 }, areaStyle: { color: pal.bandFill } },
    ];
    if (baseOilRateSeries && baseOilRateSeries.length > 0) {
      series.push({
        name: `Base / No Further Action`,
        type: 'line',
        data: baseOilRateSeries,
        smooth: true,
        symbol: 'none',
        lineStyle: { color: pal.slate, width: 1.6, type: 'dashed' },
      });
    }
    if (condRateSeries && condRateSeries.some((v) => v > 0)) {
      series.push({ name: `Condensate (${rateUnit})`, type: 'line', data: condRateSeries, smooth: true, symbol: 'none', lineStyle: { color: pal.gas, width: 1.7, type: 'dashed' } });
    }
    return {
      backgroundColor: 'transparent',
      grid: { left: 50, right: 12, top: 24, bottom: 24 },
      legend: { top: 0, right: 8, textStyle: { color: pal.slate, fontSize: 9 } },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'category', data: xLabels, axisLabel: { color: pal.slate, fontSize: 9 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      dataZoom: [{ type: 'inside' }],
      series,
    };
  }, [xLabels, oilRateSeries, baseOilRateSeries, condRateSeries, rateUnit, pal]);

  const cumOpt: EChartsOption = useMemo(
    () => ({
      backgroundColor: 'transparent',
      grid: { left: 42, right: 12, top: 14, bottom: 24 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'category', data: xLabels, axisLabel: { color: pal.slate, fontSize: 9 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      dataZoom: [{ type: 'inside' }],
      series: [{ name: `Cum oil (${volUnit})`, type: 'line', data: cumOilSeries, smooth: true, symbol: 'none', lineStyle: { color: pal.flow, width: 2 }, areaStyle: { color: pal.emerald, opacity: 0.38 } }],
    }),
    [xLabels, cumOilSeries, volUnit, pal]
  );

  const wcGorOpt: EChartsOption = useMemo(
    () => ({
      backgroundColor: 'transparent',
      grid: { left: 36, right: 44, top: 14, bottom: 24 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'category', data: xLabels, axisLabel: { color: pal.slate, fontSize: 9 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: [
        { type: 'value', max: 100, axisLabel: { color: pal.slate, fontSize: 9, formatter: '{value}%' }, splitLine: { lineStyle: { color: pal.grid } } },
        { type: 'value', axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { show: false } },
      ],
      dataZoom: [{ type: 'inside' }],
      series: [
        { name: 'Water cut (%)', type: 'line', yAxisIndex: 0, data: wcSeries, smooth: true, symbol: 'none', lineStyle: { color: pal.water, width: 2.2 } },
        { name: 'GOR', type: 'line', yAxisIndex: 1, data: gorSeries, symbol: 'none', lineStyle: { color: pal.gas, width: 1.6 } },
      ],
    }),
    [xLabels, wcSeries, gorSeries, pal]
  );

  const pressOpt: EChartsOption = useMemo(
    () => ({
      backgroundColor: 'transparent',
      grid: { left: 48, right: 12, top: 14, bottom: 24 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'category', data: xLabels, axisLabel: { color: pal.slate, fontSize: 9 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      dataZoom: [{ type: 'inside' }],
      series: [{ name: `Pressure (${pressUnit})`, type: 'line', data: pressureSeries, smooth: true, symbol: 'none', lineStyle: { color: pal.fault, width: 2.2 } }],
    }),
    [xLabels, pressureSeries, pressUnit, pal]
  );

  const wellEurOpt: EChartsOption = useMemo(() => {
    const prodNames = activeGrid?.wells?.filter((w) => w.type !== 'INJECTOR').slice(0, 6).map((w) => w.name) || ['P1', 'P2', 'P3', 'P4'];
    const totalCum = cumOilSeries[cumOilSeries.length - 1] || 42;
    const vals = prodNames.map((_, i) => Number(((totalCum / prodNames.length) * (1.28 - i * 0.12)).toFixed(2)));
    return {
      backgroundColor: 'transparent',
      grid: { left: 56, right: 18, top: 10, bottom: 24 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      xAxis: { type: 'value', axisLabel: { color: pal.slate, fontSize: 9 }, splitLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'category', data: prodNames.reverse(), axisLabel: { color: pal.ink, fontSize: 9, fontFamily: 'monospace' }, axisLine: { lineStyle: { color: pal.grid } } },
      series: [{ name: `EUR (${volUnit})`, type: 'bar', barWidth: 18, data: vals.reverse(), itemStyle: { color: pal.flow, borderRadius: [0, 4, 4, 0] } }],
    };
  }, [activeGrid, cumOilSeries, volUnit, pal]);

  const rfOpt: EChartsOption = useMemo(() => {
    const baseCum = baseSim?.timeseries?.cum_oil_sm3 || [];
    const ooip = activeStudy?.summary?.ooip_sm3 || 1;
    const optRf = ts?.cum_oil_sm3 ? ts.cum_oil_sm3.map((c: number) => Number(((c / ooip) * 100).toFixed(1))) : fallback.rfBase.map((v) => Number((v * 100).toFixed(1)));
    const baseRf = baseCum.length ? baseCum.map((c: number) => Number(((c / ooip) * 100).toFixed(1))) : fallback.rfNoInj.map((v) => Number((v * 100).toFixed(1)));
    const xCat = ts?.days ? ts.days.map((d: number) => `${(d / 365).toFixed(1)}y`) : fallback.pvi;
    return {
      backgroundColor: 'transparent',
      grid: { left: 44, right: 12, top: 24, bottom: 24 },
      tooltip: { trigger: 'axis', valueFormatter: (v) => `${v}%`, backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      legend: { top: 0, right: 8, textStyle: { color: pal.slate, fontSize: 10 } },
      xAxis: { type: 'category', data: xCat, axisLabel: { color: pal.slate, fontSize: 9 }, axisLine: { lineStyle: { color: pal.grid } } },
      yAxis: { type: 'value', name: 'RF (%)', nameTextStyle: { color: pal.slate, fontSize: 9 }, axisLabel: { color: pal.slate, fontSize: 9, formatter: '{value}%' }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [
        { name: 'Optimized FDP', type: 'line', data: optRf, smooth: true, symbol: 'none', lineStyle: { color: pal.flow, width: 2.2 } },
        { name: 'Base Case', type: 'line', data: baseRf, smooth: true, symbol: 'none', lineStyle: { color: pal.slate, width: 1.5, type: 'dashed' } },
      ],
    };
  }, [ts, baseSim, activeStudy, fallback, pal]);

  return (
    <PetroFlowShell screen="forecast">
      <div className="space-y-4 max-w-[1460px] mx-auto">
        <div className="pf-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-semibold text-ink">{activeStudy?.name || 'Forecast Dashboard'}</span>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate">Wells:</span>
              <button
                type="button"
                onClick={clearWells}
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium ${selectedWells.length === 0 ? 'bg-flow text-on-flow' : 'bg-raised text-slate border border-line'}`}
              >
                All ({wellChips.length})
              </button>
              {wellChips.slice(0, 7).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => toggleWell(w)}
                  className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${selectedWells.includes(w) ? 'bg-flow text-on-flow font-semibold' : 'bg-raised text-slate border border-line'}`}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-full border border-line bg-basin p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode('dashboard')}
                className={`rounded-full px-3 py-1 font-medium transition-colors ${viewMode === 'dashboard' ? 'bg-flow text-on-flow font-semibold' : 'text-slate hover:text-ink'}`}
              >
                Forecast Grid
              </button>
              <button
                type="button"
                onClick={() => setViewMode('vectors')}
                className={`rounded-full px-3 py-1 font-medium transition-colors ${viewMode === 'vectors' ? 'bg-flow text-on-flow font-semibold' : 'text-slate hover:text-ink'}`}
              >
                Summary-Vector Browser
              </button>
            </div>
            {activeStudy?.results && (
              <a
                href={api.exportUrl(activeStudyId, 'csv')}
                className="pf-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1 text-xs"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </a>
            )}
          </div>
        </div>

        {viewMode === 'vectors' ? (
          <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-4">
            <div className="pf-card p-3 space-y-2.5">
              <div className="flex items-center gap-2 rounded-[8px] border border-line bg-basin px-2.5 py-1.5">
                <Search className="h-3.5 w-3.5 text-slate shrink-0" />
                <input
                  value={vecQuery}
                  onChange={(e) => setVecQuery(e.target.value)}
                  placeholder="Filter FOPR, FPR, WOPR..."
                  className="w-full bg-transparent text-xs text-ink placeholder:text-slate focus:outline-none"
                />
              </div>
              <div className="max-h-[420px] overflow-y-auto space-y-1">
                {filteredVecKeys.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setSelectedVec(k)}
                    className={`w-full text-left rounded-[8px] px-2.5 py-1.5 font-mono text-[11px] transition-colors ${
                      selectedVec === k ? 'bg-flow text-on-flow font-semibold' : 'text-ink hover:bg-raised'
                    }`}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </div>
            <div className="pf-card p-4">
              <EChartBox
                title={`Vector: ${selectedVec} (Multi-Case & Tier Comparison)`}
                option={vectorBrowserOpt}
                height={430}
                toolbar
                explainScreen="forecast"
              />
            </div>
          </div>
        ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
          <div className="pf-card p-3.5">
            <EChartBox
              title={`Field oil & condensate rate (${rateUnit})`}
              option={oilOpt}
              height={230}
              toolbar
              explainScreen="forecast"
              explainer={{
                whatItIs: `Simulated daily oil production rate (${rateUnit}) from the active 3D reservoir model.`,
                howItHelps: 'Tracks plateau length and Arps decline slope for facilities sizing and revenue forecasting.',
                contextSummary: { peak_rate: Math.max(...oilRateSeries), unit: rateUnit },
              }}
            />
          </div>
          <div className="pf-card p-3.5">
            <EChartBox
              title={`Cumulative oil (${volUnit})`}
              option={cumOpt}
              height={230}
              toolbar
              explainScreen="forecast"
              explainer={{
                whatItIs: `Total cumulative oil recovered over the simulation horizon in ${volUnit}.`,
                howItHelps: 'Directly determines Estimated Ultimate Recovery (EUR) and reserves booking under SPE-PRMS.',
                contextSummary: { final_cum_oil: cumOilSeries[cumOilSeries.length - 1] ?? 0, unit: volUnit },
              }}
            />
          </div>
          <div className="pf-card p-3.5">
            <EChartBox
              title="Water cut & GOR"
              option={wcGorOpt}
              height={230}
              toolbar
              explainScreen="forecast"
              explainer={{
                whatItIs: 'Dual-axis plot of produced water fraction (%) and Gas-Oil Ratio (GOR) over field life.',
                howItHelps: 'Diagnoses waterflood breakthrough and bubble-point gas liberation so surface water-handling limits are respected.',
                contextSummary: { final_water_cut_pct: wcSeries[wcSeries.length - 1] ?? 0 },
              }}
            />
          </div>
          <div className="pf-card p-3.5">
            <EChartBox
              title={`Reservoir pressure (${pressUnit})`}
              option={pressOpt}
              height={230}
              toolbar
              explainScreen="forecast"
              explainer={{
                whatItIs: `Pore-volume-weighted average reservoir pressure in ${pressUnit}.`,
                howItHelps: 'Verifies voidage replacement ratio (VRR) and ensures pressure stays near or above bubble point.',
                contextSummary: { initial_p: pressureSeries[0] ?? 0, final_p: pressureSeries[pressureSeries.length - 1] ?? 0, unit: pressUnit },
              }}
            />
          </div>
          <div className="pf-card p-3.5">
            <EChartBox
              title={`EUR by producer (${volUnit})`}
              option={wellEurOpt}
              height={230}
              toolbar
              explainScreen="forecast"
              explainer={{
                whatItIs: 'Estimated Ultimate Recovery ranked per producing well.',
                howItHelps: 'Identifies top-performing sweet spots vs underperforming producers that may need stimulation or workover.',
                contextSummary: { wells_shown: wellChips.length },
              }}
            />
          </div>
          <div className="pf-card p-3.5">
            <EChartBox
              title="Recovery factor (Optimized vs Base)"
              option={rfOpt}
              height={230}
              toolbar
              explainScreen="forecast"
              explainer={{
                whatItIs: 'Oil recovery factor (cumulative oil / OOIP) comparing the optimized infill plan against the Do-Nothing base case.',
                howItHelps: 'Quantifies incremental oil recovery gained from waterflooding and infill well placement.',
                contextSummary: { rf_pct: activeStudy?.summary?.recovery_factor ? Number((activeStudy.summary.recovery_factor * 100).toFixed(1)) : 0 },
              }}
            />
          </div>
        </div>
        )}
      </div>
    </PetroFlowShell>
  );
}
