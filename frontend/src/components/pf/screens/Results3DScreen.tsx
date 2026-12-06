'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { Play, Pause, SkipBack, SkipForward, ChevronLeft, ChevronRight, Repeat, Layers, LineChart, X } from 'lucide-react';
import { PetroFlowShell } from '@/components/pf/PetroFlowShell';
import { CellProbe, GridProperty, Reservoir3DCanvas } from '@/components/pf/Reservoir3DCanvas';
import { EChartBox } from '@/components/pf/EChartBox';
import { AIExplainer } from '@/components/pf/AIExplainer';
import { usePFStore } from '@/lib/pfStore';
import { fmtRate } from '@/lib/v2api';

export function Results3DScreen() {
  const activeGrid = usePFStore((s) => s.activeGrid);
  const activeStudy = usePFStore((s) => s.activeStudy);
  const unitMode = usePFStore((s) => s.unitMode);

  const [property, setProperty] = useState<GridProperty>('sw');
  const [showStreamlines, setShowStreamlines] = useState(true);
  const [timeFrac, setTimeFrac] = useState(0.6);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState(true);
  const [probe, setProbe] = useState<CellProbe | null>(null);

  const [isCompactViewport, setIsCompactViewport] = useState(false);
  const [propOpen, setPropOpen] = useState(true);
  const [ratesOpen, setRatesOpen] = useState(true);

  useEffect(() => {
    const syncViewport = () => {
      const compact = window.innerWidth < 1024 || window.innerHeight < 640;
      setIsCompactViewport(compact);
      if (compact) {
        setPropOpen(false);
        setRatesOpen(false);
      } else {
        setPropOpen(true);
        setRatesOpen(true);
      }
    };
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, []);

  const snaps = activeGrid?.snapshots || [];
  const maxDays = snaps.length > 0 ? snaps[snaps.length - 1]!.day : 3650;
  const currentDay = Math.round(timeFrac * maxDays);
  const currentYears = (currentDay / 365).toFixed(1);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setTimeFrac((t) => {
        const next = t + 0.025 * speed;
        if (next > 1) return loop ? 0.05 : 1;
        return Number(next.toFixed(3));
      });
    }, 180);
    return () => window.clearInterval(id);
  }, [playing, speed, loop]);

  const ts = (activeStudy?.results?.optimization?.optimal_sim || activeStudy?.results?.simulation)?.timeseries;

  const wellRatesOption: EChartsOption = useMemo(() => {
    const days: number[] = ts?.days || [365, 730, 1095, 1460, 1825, 2190, 2555, 2920, 3285, 3650];
    const oil: number[] = ts?.oil_rate_sm3d
      ? ts.oil_rate_sm3d.map((v: number) => fmtRate(v, unitMode).val)
      : [9600, 8200, 7100, 6200, 5400, 4800, 4300, 3900, 3550, 3250];
    const water: number[] = ts?.water_rate_sm3d
      ? ts.water_rate_sm3d.map((v: number) => fmtRate(v, unitMode).val)
      : [400, 1100, 2200, 3400, 4800, 6100, 7300, 8200, 8900, 9400];
    const activeIdx = Math.min(days.length - 1, Math.max(0, Math.round(timeFrac * (days.length - 1))));

    return {
      backgroundColor: 'transparent',
      grid: { left: 42, right: 12, top: 24, bottom: 20 },
      legend: { top: 0, right: 4, itemWidth: 10, itemHeight: 4, textStyle: { color: '#8A90A0', fontSize: 9 } },
      xAxis: { type: 'category', data: days.map((d) => `${(d / 365).toFixed(1)}y`), axisLabel: { color: '#8A90A0', fontSize: 9 }, axisLine: { lineStyle: { color: '#26262C' } } },
      yAxis: { type: 'value', axisLabel: { color: '#8A90A0', fontSize: 9 }, splitLine: { lineStyle: { color: 'rgba(38,38,44,0.65)' } } },
      series: [
        {
          name: 'Oil',
          type: 'line',
          smooth: true,
          symbol: 'none',
          lineStyle: { color: '#F2E2AA', width: 2 },
          data: oil,
          markLine: { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: '#FF7B72', width: 1.5 }, data: [{ xAxis: activeIdx }] },
        },
        { name: 'Water', type: 'line', smooth: true, symbol: 'none', lineStyle: { color: '#22D3EE', width: 1.8 }, data: water },
      ],
    };
  }, [ts, unitMode, timeFrac]);

  const legendMeta =
    property === 'sw'
      ? { title: 'Sw', ticks: ['0.85', '0.70', '0.55', '0.40', '0.20'], grad: 'linear-gradient(to top, #0f7a40, #5cc757, #f2de5c, #3dc7eb, #145cd1)' }
      : property === 'pressure'
      ? { title: 'psi', ticks: ['3,300', '3,050', '2,800', '2,550', '2,320'], grad: 'linear-gradient(to top, #1a52b8, #2eb8d1, #f0d961, #f28f3d, #e04742)' }
      : { title: 'So', ticks: ['0.85', '0.70', '0.55', '0.40', '0.20'], grad: 'linear-gradient(to top, #0d5c38, #29a852, #a3d652, #f5d15c, #f0702e)' };

  return (
    <PetroFlowShell screen="results-3d" fullBleed>
      <div className="relative w-full h-full bg-stage overflow-hidden">
        <Reservoir3DCanvas
          liveGrid={activeGrid}
          property={property}
          showFaults
          showWells
          showStreamlines={showStreamlines}
          timeFraction={timeFrac}
          stageMode="always-dark"
          onProbe={setProbe}
        />

        <div className={`pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-10 ${probe ? 'block' : 'hidden xl:block'}`}>
          <div className="pf-glass-dark rounded-full px-3 py-1 font-mono text-[10.5px] whitespace-nowrap max-w-[90vw] truncate">
            {probe
              ? `i=${probe.i} j=${probe.j} k=${probe.k} · ${legendMeta.title} ${probe.value} · Day ${currentDay}`
              : `${activeStudy?.name || 'Dynamic 3D'} · Day ${currentDay} (${currentYears} yrs)`}
          </div>
        </div>

        {/* Top-Left Dynamic Property Selector (Pill on mobile/landscape, open card on desktop) */}
        <div className="absolute top-3 left-3 z-20">
          {!propOpen ? (
            <button
              type="button"
              onClick={() => {
                setPropOpen(true);
                if (isCompactViewport) setRatesOpen(false);
              }}
              className="pf-glass-dark inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold text-[#F8EFD2]"
            >
              <Layers className="h-3.5 w-3.5 text-[#F2C94C]" />
              <span>{legendMeta.title}</span>
            </button>
          ) : (
            <div className="pf-glass-dark w-[210px] max-w-[70vw] rounded-[14px] p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-[#F8EFD2]">Dynamic Property</span>
                <div className="flex items-center gap-1">
                  <AIExplainer
                    title="3D Dynamic Waterflood Results"
                    whatItIs="Time-lapse 3D distribution of water saturation (Sw), remaining oil saturation (So), reservoir pressure, and injector-to-producer flow streamlines."
                    howItHelps="Scrub the timeline to visualize waterflood front progression, early breakthrough channels, and bypassed oil zones."
                    screen="results-3d"
                    contextSummary={{ study: activeStudy?.name || 'Preview', property, day: currentDay, years: currentYears }}
                  />
                  {isCompactViewport && (
                    <button type="button" onClick={() => setPropOpen(false)} aria-label="Close property panel" className="text-[#8A90A0] hover:text-white">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              {(
                [
                  { id: 'sw', label: 'Water saturation (Sw)' },
                  { id: 'pressure', label: 'Pressure field' },
                  { id: 'oil_sat', label: 'Remaining oil (So)' },
                ] as { id: GridProperty; label: string }[]
              ).map((item) => (
                <label key={item.id} className="flex items-center gap-2 cursor-pointer text-[11px] text-[#F2F4F8]">
                  <input type="radio" name="dyn-prop" checked={property === item.id} onChange={() => setProperty(item.id)} className="accent-[#F2E2AA]" />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        {/* Top-Right Streamlines + Mobile Rates Toggle */}
        <div className="pf-glass-dark absolute top-3 right-3 z-20 flex items-center gap-1 rounded-full px-2 py-1 text-[10.5px] sm:text-[11px]">
          {isCompactViewport && (
            <button
              type="button"
              onClick={() => {
                setRatesOpen((v) => !v);
                setPropOpen(false);
              }}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium transition-colors ${
                ratesOpen ? 'bg-[#F2E2AA] text-[#05060A]' : 'text-[#F2F4F8]'
              }`}
            >
              <LineChart className="h-3 w-3" />
              <span>Rates</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowStreamlines((v) => !v)}
            className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
              showStreamlines ? 'bg-[#F2E2AA] text-[#05060A]' : 'text-[#8A90A0] hover:text-white'
            }`}
          >
            Streamlines {showStreamlines ? 'ON' : 'OFF'}
          </button>
        </div>

        {/* Right Edge Colorbar */}
        <div className="pf-glass-dark absolute right-3 top-1/2 -translate-y-1/2 z-10 flex flex-col items-center gap-1 rounded-[12px] px-2 py-2.5 font-mono text-[9.5px] sm:text-[10px]">
          <span className="text-[#F8EFD2] font-semibold">{legendMeta.title}</span>
          <div className="flex items-center gap-1.5">
            <div className="hidden sm:flex flex-col justify-between h-[136px] text-[#8A90A0]">
              {legendMeta.ticks.map((t) => (
                <span key={t}>{t}</span>
              ))}
            </div>
            <div className="h-[88px] sm:h-[136px] w-2.5 sm:w-3 rounded-full" style={{ background: legendMeta.grad }} />
          </div>
        </div>

        {/* Floating Rates Mini-Chart */}
        {ratesOpen && (
          <div className="pf-glass-dark absolute bottom-[82px] left-3 right-3 sm:right-auto z-20 sm:w-[310px] rounded-[14px] p-2.5 sm:p-3">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#F8EFD2] mb-1">
              <span>Field Oil &amp; Water Rates at t = {currentYears} y</span>
              {isCompactViewport && (
                <button type="button" onClick={() => setRatesOpen(false)} aria-label="Close rates chart" className="text-[#8A90A0] hover:text-white">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <EChartBox option={wellRatesOption} height={116} />
          </div>
        )}

        {/* Bottom Scrubber Bar */}
        <div className="pf-glass-dark absolute bottom-2.5 left-3 right-3 z-20 rounded-[14px] px-3 sm:px-4 py-2 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button type="button" aria-label="Start" onClick={() => setTimeFrac(0.02)} className="hidden sm:inline-flex p-1 text-[#8A90A0] hover:text-white"><SkipBack className="h-3.5 w-3.5" /></button>
              <button type="button" aria-label="Step back" onClick={() => setTimeFrac((t) => Math.max(0.02, t - 0.08))} className="p-1 text-[#8A90A0] hover:text-white"><ChevronLeft className="h-3.5 w-3.5" /></button>
              <button type="button" onClick={() => setPlaying((p) => !p)} className="inline-flex items-center gap-1 rounded-full bg-[#F2E2AA] px-3 py-1 text-[11px] sm:text-xs font-semibold text-[#05060A]">
                {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                <span>{playing ? 'Pause' : 'Play'}</span>
              </button>
              <button type="button" aria-label="Step forward" onClick={() => setTimeFrac((t) => Math.min(1, t + 0.08))} className="p-1 text-[#8A90A0] hover:text-white"><ChevronRight className="h-3.5 w-3.5" /></button>
              <button type="button" aria-label="End" onClick={() => setTimeFrac(1)} className="hidden sm:inline-flex p-1 text-[#8A90A0] hover:text-white"><SkipForward className="h-3.5 w-3.5" /></button>
              <span className="ml-1 font-mono text-[11px] sm:text-xs text-[#F2F4F8] tabular-nums">
                Day {currentDay} <span className="hidden sm:inline">({currentYears} yrs)</span>
              </span>
            </div>

            <div className="flex items-center gap-1.5 text-[10.5px] sm:text-[11px] font-mono">
              <button type="button" onClick={() => setSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))} className="rounded-full border border-[#35353E] px-2 py-0.5 text-[#F2F4F8]">
                {speed}x
              </button>
              <button type="button" onClick={() => setLoop((l) => !l)} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 ${loop ? 'border-[#F2E2AA] text-[#F8EFD2]' : 'border-[#35353E] text-[#8A90A0]'}`}>
                <Repeat className="h-3 w-3" />
                <span className="hidden sm:inline">Loop</span>
              </button>
            </div>
          </div>

          <input
            type="range"
            aria-label="Simulation timeline scrubber"
            min={0.02}
            max={1}
            step={0.01}
            value={timeFrac}
            onChange={(e) => setTimeFrac(Number(e.target.value))}
            className="w-full accent-[#F2E2AA] cursor-pointer"
          />
        </div>
      </div>
    </PetroFlowShell>
  );
}
