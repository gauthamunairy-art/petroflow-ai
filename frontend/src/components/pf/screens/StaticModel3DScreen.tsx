'use client';

import React, { useEffect, useState } from 'react';
import { RotateCcw, Layers, SlidersHorizontal, Eye } from 'lucide-react';
import { PetroFlowShell } from '@/components/pf/PetroFlowShell';
import { CellProbe, GridProperty, Reservoir3DCanvas } from '@/components/pf/Reservoir3DCanvas';
import { AIExplainer } from '@/components/pf/AIExplainer';
import { usePFStore } from '@/lib/pfStore';
import { fmtVolumeMM } from '@/lib/v2api';

const PROP_META: Record<GridProperty, { label: string; unit: string; min: string; max: string; gradient: string }> = {
  porosity: { label: 'Porosity', unit: 'v/v', min: '0.06', max: '0.30', gradient: 'linear-gradient(to top, #0d5c38, #29a852, #a3d652, #f5d15c, #f0702e)' },
  permeability: { label: 'Permeability Kx', unit: 'mD', min: '12', max: '640', gradient: 'linear-gradient(to top, #0d5c38, #29a852, #a3d652, #f5d15c, #f0702e)' },
  facies: { label: 'Facies', unit: 'code', min: 'Shale', max: 'Channel', gradient: 'linear-gradient(to top, #24523d, #479e5c, #e0c257, #f28f3d)' },
  pressure: { label: 'Pressure', unit: 'psi', min: '2,320', max: '3,300', gradient: 'linear-gradient(to top, #1a52b8, #2eb8d1, #f0d961, #f28f3d, #e04742)' },
  sw: { label: 'Water saturation', unit: 'frac', min: '0.15', max: '0.85', gradient: 'linear-gradient(to top, #0f7a40, #5cc757, #f2de5c, #3dc7eb, #145cd1)' },
  oil_sat: { label: 'Oil saturation', unit: 'frac', min: '0.15', max: '0.85', gradient: 'linear-gradient(to top, #0d5c38, #29a852, #a3d652, #f5d15c, #f0702e)' },
  tof: { label: 'Time of flight', unit: 'yr', min: '0.5', max: '10.0', gradient: 'linear-gradient(to top, #22d3ee, #73db85, #f2d16b, #db7547, #3d3075)' },
};

export function StaticModel3DScreen() {
  const activeGrid = usePFStore((s) => s.activeGrid);
  const activeStudy = usePFStore((s) => s.activeStudy);
  const unitMode = usePFStore((s) => s.unitMode);
  const setActiveViewContext = usePFStore((s) => s.setActiveViewContext);

  const [property, setProperty] = useState<GridProperty>('porosity');
  const [showFaults, setShowFaults] = useState(true);
  const [showWells, setShowWells] = useState(true);
  const [showFootprint, setShowFootprint] = useState(true);
  const [verticalExag, setVerticalExag] = useState(2.4);
  const [sliceI, setSliceI] = useState(1);
  const [sliceJ, setSliceJ] = useState(1);
  const [sliceK, setSliceK] = useState(1);
  const [probe, setProbe] = useState<CellProbe | null>(null);

  const meta = PROP_META[property];
  const gnx = activeGrid?.grid_meta.nx || 48;
  const gny = activeGrid?.grid_meta.ny || 36;
  const gnz = activeGrid?.grid_meta.nz || 14;
  const activeCells = activeGrid?.grid_meta.active_cells || activeStudy?.summary?.active_cells || 24192;
  const wellCount = activeGrid?.wells.length || activeStudy?.summary?.well_count || 7;
  const ooip = activeStudy?.summary?.ooip_sm3 ? fmtVolumeMM(activeStudy.summary.ooip_sm3, unitMode) : '312 MMstb';

  // Continuously sync active 3D property & hovered cell into Agent view_context
  useEffect(() => {
    setActiveViewContext({
      screen: 'model-3d',
      widget: `3D Static Model (${meta.label})`,
      active_property: property,
      summary: {
        grid_dims: `${gnx}x${gny}x${gnz}`,
        active_cells: activeCells,
        wells: wellCount,
        ooip,
        hovered_cell: probe ? `i=${probe.i}, j=${probe.j}, k=${probe.k} (${meta.label} ${probe.value} ${probe.unit}, Depth ${probe.depthM} m)` : null,
      },
    });
  }, [setActiveViewContext, property, meta.label, meta.unit, gnx, gny, gnz, activeCells, wellCount, ooip, probe]);

  const handleReset = () => {
    setSliceI(1);
    setSliceJ(1);
    setSliceK(1);
    setVerticalExag(2.4);
    setShowFaults(true);
    setShowWells(true);
    setShowFootprint(true);
  };

  return (
    <PetroFlowShell screen="model-3d" fullBleed>
      <div className="relative w-full h-full bg-stage overflow-hidden">
        <Reservoir3DCanvas
          liveGrid={activeGrid}
          property={property}
          showFaults={showFaults}
          showWells={showWells}
          showFootprint={showFootprint}
          verticalExag={verticalExag}
          sliceI={sliceI}
          sliceJ={sliceJ}
          sliceK={sliceK}
          stageMode="always-dark"
          onProbe={setProbe}
        />

        {/* Top-Center Live Cell Probe Chip */}
        <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-20">
          <div className="pf-glass-dark rounded-full px-4 py-1.5 font-mono text-[11px] whitespace-nowrap">
            {probe
              ? `Cell i=${probe.i} j=${probe.j} k=${probe.k} | ${meta.label} ${probe.value} ${probe.unit} | Depth ${probe.depthM} m`
              : `${gnx}×${gny}×${gnz} (${activeCells.toLocaleString()} cells) · Hover any cell to inspect`}
          </div>
        </div>

        {/* Top-Left Floating Glass Model Tree */}
        <div className="pf-glass-dark absolute top-4 left-4 z-20 w-[240px] rounded-[14px] p-3.5 text-xs space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold text-[#F8EFD2]">
              <Layers className="h-3.5 w-3.5 text-[#F2C94C]" />
              <span>Model tree</span>
            </div>
            <AIExplainer
              title="3D Static Geological Model"
              whatItIs="Full corner-point 3D finite-volume grid displaying porosity, horizontal permeability (Kx), pressure, and well completions from the active study."
              howItHelps="Slice along I/J/K axes to inspect internal reservoir layers, high-permeability thief zones, and fault offsets."
              screen="model-3d"
              contextSummary={{
                study: activeStudy?.name || 'Preview',
                grid_dims: `${gnx}x${gny}x${gnz}`,
                active_cells: activeCells,
                property: meta.label,
                ooip,
                wells: wellCount,
              }}
            />
          </div>

          <div className="space-y-1.5 text-[11px]">
            <div className="text-[10px] text-[#8A90A0]">Visibility</div>
            <label className="flex items-center gap-2 cursor-pointer text-[#F2F4F8]">
              <input type="checkbox" checked={showFaults} onChange={(e) => setShowFaults(e.target.checked)} className="accent-[#F2E2AA]" />
              <span>Fault planes</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-[#F2F4F8]">
              <input type="checkbox" checked={showWells} onChange={(e) => setShowWells(e.target.checked)} className="accent-[#F2E2AA]" />
              <span>Wells ({wellCount})</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-[#F2F4F8]">
              <input type="checkbox" checked={showFootprint} onChange={(e) => setShowFootprint(e.target.checked)} className="accent-[#F2E2AA]" />
              <span>Structural footprint</span>
            </label>
          </div>

          <div className="border-t border-[#26262C] pt-2.5 space-y-1.5 text-[11px]">
            <div className="text-[10px] text-[#8A90A0]">Grid property</div>
            {(['porosity', 'permeability', 'pressure', 'sw'] as GridProperty[]).map((p) => (
              <label key={p} className="flex items-center gap-2 cursor-pointer text-[#F2F4F8]">
                <input type="radio" name="static-prop" checked={property === p} onChange={() => setProperty(p)} className="accent-[#F2E2AA]" />
                <span>{PROP_META[p].label}</span>
              </label>
            ))}
          </div>
        </div>

        {/* Top-Right Toolbar */}
        <div className="pf-glass-dark absolute top-4 right-4 z-20 flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1 px-2 text-[#8A90A0]">
            <Eye className="h-3.5 w-3.5 text-[#F2E2AA]" />
            <span>Z-exag</span>
          </span>
          {[1.4, 2.4, 3.8].map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setVerticalExag(v)}
              className={`rounded-full px-2 py-0.5 font-mono transition-colors ${
                verticalExag === v ? 'bg-[#F2E2AA] text-[#05060A] font-semibold' : 'text-[#8A90A0] hover:text-white'
              }`}
            >
              {v}x
            </button>
          ))}
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1 rounded-full border border-[#35353E] px-2.5 py-0.5 text-[#F2F4F8] hover:border-[#F2E2AA]"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        </div>

        {/* Right Edge Colorbar */}
        <div className="pf-glass-dark absolute right-4 top-1/2 -translate-y-1/2 z-20 flex flex-col items-center gap-2 rounded-[12px] px-2.5 py-3 text-[10px] font-mono">
          <span className="text-[#F8EFD2] font-semibold">{meta.unit}</span>
          <span className="text-[#F2F4F8]">{meta.max}</span>
          <div className="h-[140px] w-3 rounded-full" style={{ background: meta.gradient }} />
          <span className="text-[#8A90A0]">{meta.min}</span>
        </div>

        {/* Bottom-Left Slice Controls & Statistics */}
        <div className="pf-glass-dark absolute bottom-4 left-4 z-20 w-[370px] max-w-[calc(100%-2rem)] rounded-[14px] p-3.5 space-y-2.5 text-[11px]">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#F8EFD2]">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#F2C94C]" />
              <span>Cross-section slices</span>
            </span>
            <span className="font-mono text-[10px] text-[#8A90A0]">
              {gnx} × {gny} × {gnz}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1">
              <div className="flex justify-between font-mono text-[10px] text-[#8A90A0]">
                <span>I-slice</span>
                <span className="text-[#F2F4F8]">{Math.round(sliceI * gnx)}/{gnx}</span>
              </div>
              <input type="range" min={0.35} max={1} step={0.05} value={sliceI} onChange={(e) => setSliceI(Number(e.target.value))} className="w-full accent-[#F2E2AA]" />
            </label>
            <label className="space-y-1">
              <div className="flex justify-between font-mono text-[10px] text-[#8A90A0]">
                <span>J-slice</span>
                <span className="text-[#F2F4F8]">{Math.round(sliceJ * gny)}/{gny}</span>
              </div>
              <input type="range" min={0.35} max={1} step={0.05} value={sliceJ} onChange={(e) => setSliceJ(Number(e.target.value))} className="w-full accent-[#F2E2AA]" />
            </label>
            <label className="space-y-1">
              <div className="flex justify-between font-mono text-[10px] text-[#8A90A0]">
                <span>K-layers</span>
                <span className="text-[#F2F4F8]">{Math.round(sliceK * gnz)}/{gnz}</span>
              </div>
              <input type="range" min={0.35} max={1} step={0.05} value={sliceK} onChange={(e) => setSliceK(Number(e.target.value))} className="w-full accent-[#F2E2AA]" />
            </label>
          </div>

          <div className="border-t border-[#26262C] pt-2 font-mono text-[10px] text-[#8A90A0] flex flex-wrap gap-x-3 gap-y-1">
            <span>Cells: <strong className="text-[#F2F4F8]">{activeCells.toLocaleString()}</strong></span>
            <span>OOIP: <strong className="text-[#F8EFD2]">{ooip}</strong></span>
            <span>Tier: <strong className="text-[#22D3EE]">{activeGrid?.solver_tier || 'preview'}</strong></span>
          </div>
        </div>
      </div>
    </PetroFlowShell>
  );
}
