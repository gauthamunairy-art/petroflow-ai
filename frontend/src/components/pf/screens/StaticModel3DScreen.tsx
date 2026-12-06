'use client';

import React, { useEffect, useState } from 'react';
import { RotateCcw, Layers, SlidersHorizontal, Eye, X } from 'lucide-react';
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

  // Dynamic responsive overlay state: open on roomy desktop, collapsed to zero-collision pills on phones/tablets/landscape
  const [isCompactViewport, setIsCompactViewport] = useState(false);
  const [treeOpen, setTreeOpen] = useState(true);
  const [slicesOpen, setSlicesOpen] = useState(true);

  useEffect(() => {
    const syncViewport = () => {
      const compact = window.innerWidth < 1024 || window.innerHeight < 640;
      setIsCompactViewport(compact);
      if (compact) {
        setTreeOpen(false);
        setSlicesOpen(false);
      } else {
        setTreeOpen(true);
        setSlicesOpen(true);
      }
    };
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, []);

  const meta = PROP_META[property];
  const gnx = activeGrid?.grid_meta.nx || 48;
  const gny = activeGrid?.grid_meta.ny || 36;
  const gnz = activeGrid?.grid_meta.nz || 14;
  const activeCells = activeGrid?.grid_meta.active_cells || activeStudy?.summary?.active_cells || 24192;
  const wellCount = activeGrid?.wells.length || activeStudy?.summary?.well_count || 7;
  const ooip = activeStudy?.summary?.ooip_sm3 ? fmtVolumeMM(activeStudy.summary.ooip_sm3, unitMode) : '312 MMstb';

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

  const toggleTree = () => {
    setTreeOpen((v) => {
      const next = !v;
      if (next && isCompactViewport) setSlicesOpen(false);
      return next;
    });
  };

  const toggleSlices = () => {
    setSlicesOpen((v) => {
      const next = !v;
      if (next && isCompactViewport) setTreeOpen(false);
      return next;
    });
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

        {/* Top-Center Live Cell Probe Chip (hidden on narrow screens unless actively probing) */}
        <div className={`pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-10 ${probe ? 'block' : 'hidden xl:block'}`}>
          <div className="pf-glass-dark rounded-full px-3 py-1 font-mono text-[10.5px] whitespace-nowrap max-w-[90vw] truncate">
            {probe
              ? `i=${probe.i} j=${probe.j} k=${probe.k} · ${meta.label} ${probe.value} ${probe.unit}`
              : `${gnx}×${gny}×${gnz} (${activeCells.toLocaleString()} cells) · Hover any cell to inspect`}
          </div>
        </div>

        {/* Top-Left Model Tree (Pill toggle on mobile/landscape, open card on desktop) */}
        <div className="absolute top-3 left-3 z-20 max-w-[calc(100%-6.5rem)]">
          {!treeOpen ? (
            <button
              type="button"
              onClick={toggleTree}
              className="pf-glass-dark inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold text-[#F8EFD2] hover:border-[#F2E2AA]"
            >
              <Layers className="h-3.5 w-3.5 text-[#F2C94C]" />
              <span>{meta.label}</span>
            </button>
          ) : (
            <div className="pf-glass-dark w-[230px] max-w-[72vw] max-h-[calc(100dvh-135px)] overflow-y-auto rounded-[14px] p-3 text-xs space-y-2.5">
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1.5 font-semibold text-[#F8EFD2]">
                  <Layers className="h-3.5 w-3.5 text-[#F2C94C]" />
                  <span>Model tree</span>
                </div>
                <div className="flex items-center gap-1">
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
                  {isCompactViewport && (
                    <button
                      type="button"
                      onClick={() => setTreeOpen(false)}
                      aria-label="Close model tree"
                      className="flex h-5 w-5 items-center justify-center rounded-full text-[#8A90A0] hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1.5 text-[11px]">
                <div className="text-[10px] text-[#8A90A0]">Visibility</div>
                <label className={`flex items-center gap-2 ${activeGrid && !activeGrid.grid_meta.has_real_faults ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'} text-[#F2F4F8]`}>
                  <input
                    type="checkbox"
                    checked={showFaults && (!activeGrid || Boolean(activeGrid.grid_meta.has_real_faults))}
                    disabled={Boolean(activeGrid && !activeGrid.grid_meta.has_real_faults)}
                    onChange={(e) => setShowFaults(e.target.checked)}
                    className="accent-[#F2E2AA]"
                  />
                  <span>
                    {activeGrid
                      ? activeGrid.grid_meta.has_real_faults
                        ? `Deck faults (${activeGrid.grid_meta.faults?.length ?? 0})`
                        : 'No faults in deck'
                      : 'Fault planes'}
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-[#F2F4F8]">
                  <input type="checkbox" checked={showWells} onChange={(e) => setShowWells(e.target.checked)} className="accent-[#F2E2AA]" />
                  <span>Wells ({wellCount})</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-[#F2F4F8]">
                  <input type="checkbox" checked={showFootprint} onChange={(e) => setShowFootprint(e.target.checked)} className="accent-[#F2E2AA]" />
                  <span>Structural footprint</span>
                </label>
                {activeGrid && (
                  <div className="pt-1 text-[9.5px] font-mono text-[#9BA3B4] leading-snug">
                    {activeGrid.grid_meta.has_real_structure
                      ? 'Structure: Real TOPS / ZCORN horizon'
                      : 'Structure: Flat sector (no TOPS/ZCORN in input)'}
                  </div>
                )}
              </div>

              <div className="border-t border-[#26262C] pt-2 space-y-1.5 text-[11px]">
                <div className="text-[10px] text-[#8A90A0]">Grid property</div>
                {(['porosity', 'permeability', 'pressure', 'sw'] as GridProperty[]).map((p) => (
                  <label key={p} className="flex items-center gap-2 cursor-pointer text-[#F2F4F8]">
                    <input type="radio" name="static-prop" checked={property === p} onChange={() => setProperty(p)} className="accent-[#F2E2AA]" />
                    <span>{PROP_META[p].label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Top-Right Compact Z-Exag Toolbar */}
        <div className="pf-glass-dark absolute top-3 right-3 z-20 flex items-center gap-1 rounded-full px-2 py-1 text-[10.5px] sm:text-[11px]">
          <span className="hidden sm:inline-flex items-center gap-1 px-1.5 text-[#8A90A0]">
            <Eye className="h-3 w-3 text-[#F2E2AA]" />
            <span>Z-exag</span>
          </span>
          {[1.4, 2.4, 3.8].map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setVerticalExag(v)}
              className={`rounded-full px-1.5 sm:px-2 py-0.5 font-mono transition-colors ${
                verticalExag === v ? 'bg-[#F2E2AA] text-[#05060A] font-semibold' : 'text-[#8A90A0] hover:text-white'
              }`}
            >
              {v}x
            </button>
          ))}
          <button
            type="button"
            onClick={handleReset}
            aria-label="Reset 3D view"
            className="inline-flex items-center gap-1 rounded-full border border-[#35353E] px-2 py-0.5 text-[#F2F4F8] hover:border-[#F2E2AA]"
          >
            <RotateCcw className="h-3 w-3" />
            <span className="hidden sm:inline">Reset</span>
          </button>
        </div>

        {/* Right Edge Colorbar (scales compactly on mobile/short landscape) */}
        <div className="pf-glass-dark absolute right-3 top-1/2 -translate-y-1/2 z-10 flex flex-col items-center gap-1.5 rounded-[12px] px-2 py-2.5 text-[9.5px] sm:text-[10px] font-mono">
          <span className="text-[#F8EFD2] font-semibold">{meta.unit}</span>
          <span className="text-[#F2F4F8]">{meta.max}</span>
          <div className="h-[88px] sm:h-[136px] w-2.5 sm:w-3 rounded-full" style={{ background: meta.gradient }} />
          <span className="text-[#8A90A0]">{meta.min}</span>
        </div>

        {/* Bottom-Left Slice Controls (Pill toggle on mobile/landscape, open card on desktop) */}
        <div className="absolute bottom-3 left-3 right-3 sm:right-auto z-20">
          {!slicesOpen ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleSlices}
                className="pf-glass-dark inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold text-[#F8EFD2] hover:border-[#F2E2AA]"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#F2C94C]" />
                <span>Slices ({gnx}×{gny}×{gnz})</span>
              </button>
              <span className="pf-glass-dark hidden sm:inline-flex items-center gap-2 rounded-full px-3 py-1.5 font-mono text-[10px] text-[#8A90A0]">
                <span>OOIP <strong className="text-[#F8EFD2]">{ooip}</strong></span>
              </span>
            </div>
          ) : (
            <div className="pf-glass-dark w-full sm:w-[370px] rounded-[14px] p-3 space-y-2 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#F8EFD2]">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[#F2C94C]" />
                  <span>Cross-section slices</span>
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] text-[#8A90A0]">
                    {gnx} × {gny} × {gnz}
                  </span>
                  {isCompactViewport && (
                    <button
                      type="button"
                      onClick={() => setSlicesOpen(false)}
                      aria-label="Close slices panel"
                      className="flex h-5 w-5 items-center justify-center rounded-full text-[#8A90A0] hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <label className="space-y-1">
                  <div className="flex justify-between font-mono text-[10px] text-[#8A90A0]">
                    <span>I</span>
                    <span className="text-[#F2F4F8]">{Math.round(sliceI * gnx)}/{gnx}</span>
                  </div>
                  <input type="range" min={0.35} max={1} step={0.05} value={sliceI} onChange={(e) => setSliceI(Number(e.target.value))} className="w-full accent-[#F2E2AA]" />
                </label>
                <label className="space-y-1">
                  <div className="flex justify-between font-mono text-[10px] text-[#8A90A0]">
                    <span>J</span>
                    <span className="text-[#F2F4F8]">{Math.round(sliceJ * gny)}/{gny}</span>
                  </div>
                  <input type="range" min={0.35} max={1} step={0.05} value={sliceJ} onChange={(e) => setSliceJ(Number(e.target.value))} className="w-full accent-[#F2E2AA]" />
                </label>
                <label className="space-y-1">
                  <div className="flex justify-between font-mono text-[10px] text-[#8A90A0]">
                    <span>K</span>
                    <span className="text-[#F2F4F8]">{Math.round(sliceK * gnz)}/{gnz}</span>
                  </div>
                  <input type="range" min={0.35} max={1} step={0.05} value={sliceK} onChange={(e) => setSliceK(Number(e.target.value))} className="w-full accent-[#F2E2AA]" />
                </label>
              </div>

              <div className="border-t border-[#26262C] pt-1.5 font-mono text-[10px] text-[#8A90A0] flex flex-wrap gap-x-3 gap-y-1">
                <span>Cells: <strong className="text-[#F2F4F8]">{activeCells.toLocaleString()}</strong></span>
                <span>OOIP: <strong className="text-[#F8EFD2]">{ooip}</strong></span>
                <span>Tier: <strong className="text-[#22D3EE]">{activeGrid?.solver_tier || 'preview'}</strong></span>
              </div>
            </div>
          )}
        </div>
      </div>
    </PetroFlowShell>
  );
}
