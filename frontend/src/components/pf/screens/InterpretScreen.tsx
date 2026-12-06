'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { PetroFlowShell } from '@/components/pf/PetroFlowShell';
import { EChartBox, useChartPalette } from '@/components/pf/EChartBox';
import { AIExplainer } from '@/components/pf/AIExplainer';
import { KESTREL_INTERP_PICKS, generateWellLogData } from '@/lib/kestrelDemo';
import { usePFStore } from '@/lib/pfStore';

function SeismicInlineCanvas({ showF2, highlightFeature }: { showF2: boolean; highlightFeature: string | null }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = 640, h = 330;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(w, h);
    const data = img.data;
    for (let y = 0; y < h; y++) {
      const depth = 1850 + (y / h) * 750;
      for (let x = 0; x < w; x++) {
        const km = (x / w) * 5.0;
        const dome = -215 * Math.exp(-Math.pow((km - 2.25) / 1.45, 2));
        const faultLineKm = 3.05 + (y / h) * 0.28;
        const faultThrow = km > faultLineKm ? 58 : 0;
        const zRel = depth - 2200 - dome - faultThrow;
        const w1 = Math.cos((zRel + 95) * 0.095) * Math.exp(-Math.pow((zRel + 95) / 28, 2));
        const w2 = Math.cos((zRel - 20) * 0.085) * Math.exp(-Math.pow((zRel - 20) / 34, 2));
        const w3 = Math.cos((zRel - 145) * 0.09) * Math.exp(-Math.pow((zRel - 145) / 30, 2));
        const flatSpot = km > 1.1 && km < 3.1 ? 0.65 * Math.exp(-Math.pow((depth - 2255) / 10, 2)) : 0;
        const noise = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        const n = (noise - Math.floor(noise) - 0.5) * 0.16;
        const amp = Math.max(-1, Math.min(1, w1 * 0.9 + w2 * 0.75 + w3 * 0.8 + flatSpot + n));
        const v = Math.round(122 + amp * 92);
        const idx = (y * w + x) * 4;
        data[idx] = v; data[idx + 1] = v; data[idx + 2] = v + 2; data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, []);

  const buildHorizonPath = (offsetM: number) => {
    const pts: string[] = [];
    for (let i = 0; i <= 80; i++) {
      const km = (i / 80) * 5.0;
      const dome = -215 * Math.exp(-Math.pow((km - 2.25) / 1.45, 2));
      const throwM = km > 3.16 ? 58 : 0;
      const depth = 2200 + dome + throwM + offsetM;
      pts.push(`${((km / 5.0) * 640).toFixed(1)},${(((depth - 1850) / 750) * 330).toFixed(1)}`);
    }
    return pts.join(' ');
  };

  return (
    <div className="relative w-full h-[330px] rounded-[10px] overflow-hidden border border-line bg-[#111216]">
      <canvas ref={canvasRef} className="w-full h-full object-cover" />
      <svg viewBox="0 0 640 330" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none">
        <polyline points={buildHorizonPath(-95)} fill="none" stroke={highlightFeature === 'top' ? '#F2C94C' : '#3B9E6D'} strokeWidth={highlightFeature === 'top' ? 3 : 2.2} />
        <polyline points={buildHorizonPath(-20)} fill="none" stroke="#F2E2AA" strokeWidth="1.8" strokeOpacity="0.88" />
        <polyline points={buildHorizonPath(145)} fill="none" stroke={highlightFeature === 'base' ? '#F2C94C' : '#58B584'} strokeWidth={highlightFeature === 'base' ? 2.8 : 2} />
        <line x1="0" y1="178" x2="640" y2="178" stroke={highlightFeature === 'owc' ? '#22D3EE' : '#F8EFD2'} strokeWidth="1.5" strokeDasharray="6 4" />
        {showF2 && <line x1="392" y1="12" x2="424" y2="320" stroke="#FF7B72" strokeWidth={highlightFeature === 'f2' ? 3.2 : 2} strokeDasharray="6 4" />}
      </svg>
    </div>
  );
}

export function InterpretScreen() {
  const pal = useChartPalette();
  const activeCorrelation = usePFStore((s) => s.activeCorrelation);
  const sendMessage = usePFStore((s) => s.sendMessage);

  const [showF2, setShowF2] = useState(true);
  const [selectedPick, setSelectedPick] = useState<string | null>(null);
  const [selectedWellIdx, setSelectedWellIdx] = useState(0);

  const fallbackLogs = useMemo(() => generateWellLogData(), []);
  const wells = activeCorrelation?.wells || [];
  const activeWell = wells[selectedWellIdx] || wells[0];

  const wellTieOption: EChartsOption = useMemo(() => {
    const depths = (activeWell?.md || fallbackLogs.depths).map((d) => Math.round(d));
    const gr = activeWell?.gr_api || fallbackLogs.gr;
    const rt = activeWell?.res_deep_ohmm || fallbackLogs.rt;
    const nphi = activeWell?.nphi_frac || fallbackLogs.phie;
    const rhob = activeWell?.rhob_gcc || fallbackLogs.synth.map((v) => Number((2.35 + v * 0.2).toFixed(2)));
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      grid: [
        { left: 42, right: '76%', top: 30, bottom: 20 },
        { left: '28%', right: '52%', top: 30, bottom: 20 },
        { left: '52%', right: '28%', top: 30, bottom: 20 },
        { left: '76%', right: 8, top: 30, bottom: 20 },
      ],
      xAxis: [
        { gridIndex: 0, position: 'top', type: 'value', min: 0, max: 160, name: 'GR', nameLocation: 'middle', nameGap: 14, nameTextStyle: { color: pal.ink, fontSize: 10, fontWeight: 600 }, axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
        { gridIndex: 1, position: 'top', type: 'log', min: 0.2, max: 200, name: 'Rt', nameLocation: 'middle', nameGap: 14, nameTextStyle: { color: pal.ink, fontSize: 10, fontWeight: 600 }, axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
        { gridIndex: 2, position: 'top', type: 'value', min: 0, max: 0.4, inverse: true, name: 'NPHI', nameLocation: 'middle', nameGap: 14, nameTextStyle: { color: pal.ink, fontSize: 10, fontWeight: 600 }, axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
        { gridIndex: 3, position: 'top', type: 'value', min: 1.9, max: 2.8, name: 'RHOB', nameLocation: 'middle', nameGap: 14, nameTextStyle: { color: pal.ink, fontSize: 10, fontWeight: 600 }, axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
      ],
      yAxis: [
        { gridIndex: 0, type: 'category', inverse: true, data: depths, axisLabel: { color: pal.slate, fontSize: 9, interval: Math.max(1, Math.floor(depths.length / 8)) } },
        { gridIndex: 1, type: 'category', inverse: true, data: depths, axisLabel: { show: false } },
        { gridIndex: 2, type: 'category', inverse: true, data: depths, axisLabel: { show: false } },
        { gridIndex: 3, type: 'category', inverse: true, data: depths, axisLabel: { show: false } },
      ],
      series: [
        { name: 'GR (API)', type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: gr, symbol: 'none', lineStyle: { color: pal.flow, width: 1.5 } },
        { name: 'Rt (ohm-m)', type: 'line', xAxisIndex: 1, yAxisIndex: 1, data: rt, symbol: 'none', lineStyle: { color: pal.gas, width: 1.5 } },
        { name: 'NPHI (v/v)', type: 'line', xAxisIndex: 2, yAxisIndex: 2, data: nphi, symbol: 'none', lineStyle: { color: pal.water, width: 1.5 } },
        { name: 'RHOB (g/cc)', type: 'line', xAxisIndex: 3, yAxisIndex: 3, data: rhob, symbol: 'none', lineStyle: { color: pal.ink, width: 1.5 } },
      ],
    };
  }, [activeWell, fallbackLogs, pal]);

  return (
    <PetroFlowShell screen="interpret">
      <div className="space-y-4 max-w-[1440px] mx-auto">
        <div className="grid grid-cols-1 xl:grid-cols-[1.3fr_1fr] gap-4">
          <div className="pf-card p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-2">
                <h1 className="text-[13px] font-semibold text-ink">Seismic horizon &amp; fault interpretation</h1>
                <AIExplainer
                  title="Seismic Horizon & Fault Picking"
                  whatItIs="2D/3D seismic reflection amplitude section displaying Top/Base reservoir horizons, oil-water contact (OWC) flat spot, and structural fault planes."
                  howItHelps="Identifies structural traps, fault throws, and sealing risks that directly control reservoir compartmentalization and sweep efficiency."
                  screen="interpret"
                  contextSummary={{ well: activeWell?.well_name || 'P1', provenance: activeCorrelation?.provenance_tier || 'preview' }}
                />
              </div>
              <button
                type="button"
                onClick={() => setShowF2((v) => !v)}
                className="rounded-full px-2.5 py-0.5 text-[10px] border border-line bg-raised text-ink hover:border-flow"
              >
                {showF2 ? 'Hide fault overlay' : 'Show fault overlay'}
              </button>
            </div>
            <SeismicInlineCanvas showF2={showF2} highlightFeature={selectedPick} />
          </div>

          <div className="pf-card p-3.5">
            <EChartBox
              title={`4-Track Well Logs — ${activeWell?.well_name || 'P1'}`}
              option={wellTieOption}
              height={330}
              toolbar
              explainScreen="interpret"
              explainer={{
                whatItIs: 'Synchronized Gamma Ray (lithology/shale), Deep Resistivity (hydrocarbon vs water saturation), Neutron Porosity (NPHI), and Bulk Density (RHOB) petrophysical tracks.',
                howItHelps: 'Pinpoints clean sand pay zones (low GR + high Rt + NPHI/RHOB crossover) for optimal perforation placement.',
                contextSummary: {
                  well: activeWell?.well_name || 'P1',
                  mean_gr_api: activeWell?.stats?.mean_gr_api ?? null,
                  max_res_ohmm: activeWell?.stats?.max_res_ohmm ?? null,
                  perforations: activeWell?.perforations?.length ?? 0,
                },
              }}
              rightSlot={
                wells.length > 1 ? (
                  <select
                    value={selectedWellIdx}
                    onChange={(e) => setSelectedWellIdx(Number(e.target.value))}
                    aria-label="Select well log"
                    className="rounded-full border border-line bg-raised px-2 py-0.5 font-mono text-[10px] text-ink"
                  >
                    {wells.map((w, i) => (
                      <option key={w.well_name} value={i}>
                        {w.well_name}
                      </option>
                    ))}
                  </select>
                ) : null
              }
            />
          </div>
        </div>

        {/* Perforated Pay & Interpretation Log Table */}
        <div className="pf-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-semibold text-ink">
                {activeWell?.perforations?.length
                  ? `Extracted Perforated Pay Intervals — ${activeWell.well_name} (${activeCorrelation?.provenance_tier})`
                  : 'Interpretation log and QC'}
              </h2>
              <AIExplainer
                title="Petrophysical Pay & Horizon Table"
                whatItIs="Tabular log of identified perforated pay intervals and structural picks extracted from uploaded LAS logs or 3D reservoir grid columns."
                howItHelps="Verifies net-to-gross pay thickness and ties log depths cleanly to simulator layers."
                screen="interpret"
                contextSummary={{ well: activeWell?.well_name || 'P1', perforations_count: activeWell?.perforations?.length ?? 0 }}
              />
            </div>
            <button
              type="button"
              onClick={() => sendMessage('interpret', 'Correlate well logs and summarize net pay and perforation quality across wells.')}
              className="pf-btn-primary px-3.5 py-1.5 text-xs"
            >
              Run Agent Well-Log Correlation
            </button>
          </div>

          <div className="overflow-x-auto">
            {activeWell?.perforations && activeWell.perforations.length > 0 ? (
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-line text-[11px] text-slate">
                    <th className="py-2 pr-3 font-medium">Zone</th>
                    <th className="py-2 px-3 font-medium">Top Depth</th>
                    <th className="py-2 px-3 font-medium">Base Depth</th>
                    <th className="py-2 px-3 font-medium">Mean GR (API)</th>
                    <th className="py-2 px-3 font-medium">Mean NPHI</th>
                    <th className="py-2 pl-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {activeWell.perforations.map((p, idx) => (
                    <tr key={idx} className="hover:bg-raised/60">
                      <td className="py-2 pr-3 font-medium text-ink">Pay Zone {idx + 1}</td>
                      <td className="py-2 px-3 font-mono text-ink">{p.top_md.toFixed(1)}</td>
                      <td className="py-2 px-3 font-mono text-ink">{p.bottom_md.toFixed(1)}</td>
                      <td className="py-2 px-3 font-mono text-slate">{activeWell.stats.mean_gr_api}</td>
                      <td className="py-2 px-3 font-mono text-slate">{activeWell.stats.mean_nphi}</td>
                      <td className="py-2 pl-3">
                        <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }}>
                          Perforated Pay
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-line text-[11px] text-slate">
                    <th className="py-2 pr-3 font-medium">Feature</th>
                    <th className="py-2 px-3 font-medium">Method</th>
                    <th className="py-2 px-3 font-medium">Picks</th>
                    <th className="py-2 px-3 font-medium">Confidence</th>
                    <th className="py-2 pl-3 font-medium">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {KESTREL_INTERP_PICKS.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => setSelectedPick(selectedPick === row.id ? null : row.id)}
                      className="cursor-pointer hover:bg-raised/70"
                    >
                      <td className="py-2 pr-3 font-medium text-ink">{row.feature}</td>
                      <td className="py-2 px-3 text-slate">{row.method}</td>
                      <td className="py-2 px-3 font-mono text-slate">{row.picks}</td>
                      <td className="py-2 px-3 font-mono text-flow-soft">{row.confidence}%</td>
                      <td className="py-2 pl-3 text-slate">{row.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </PetroFlowShell>
  );
}
