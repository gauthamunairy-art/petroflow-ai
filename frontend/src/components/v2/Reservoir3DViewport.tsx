'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  Box,
  Eye,
  Grid3x3,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
} from 'lucide-react';
import type { GridPayload, UnitMode } from '@/lib/v2api';

type PropKey = 'oil_sat' | 'sw' | 'pressure_bar' | 'permx_md' | 'poro';

const PROP_META: Record<PropKey, { label: string; metricUnit: string; fieldUnit: string; colormap: 'petrel' | 'viridis' }> = {
  oil_sat: { label: 'Oil Saturation (So)', metricUnit: 'frac', fieldUnit: 'frac', colormap: 'petrel' },
  sw: { label: 'Water Saturation (Sw)', metricUnit: 'frac', fieldUnit: 'frac', colormap: 'viridis' },
  pressure_bar: { label: 'Reservoir Pressure', metricUnit: 'bar', fieldUnit: 'psia', colormap: 'petrel' },
  permx_md: { label: 'Permeability (Kx)', metricUnit: 'mD', fieldUnit: 'mD', colormap: 'petrel' },
  poro: { label: 'Porosity (φ)', metricUnit: 'frac', fieldUnit: 'frac', colormap: 'petrel' },
};

// High-contrast Petrel / Turbo rainbow colormap matching commercial 3D reservoir modelers
function samplePetrel(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t));
  const stops: [number, number, number][] = [
    [0.07, 0.14, 0.56], // deep cobalt blue
    [0.04, 0.48, 0.85], // azure
    [0.06, 0.78, 0.72], // cyan-teal
    [0.32, 0.88, 0.34], // bright emerald-green
    [0.95, 0.88, 0.12], // golden yellow
    [0.98, 0.46, 0.08], // orange
    [0.82, 0.08, 0.12], // crimson red
  ];
  const s = x * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(s));
  const f = s - i;
  const a = stops[i] ?? stops[0]!;
  const b = stops[i + 1] ?? stops[stops.length - 1]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

function sampleViridis(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t));
  const stops: [number, number, number][] = [
    [0.267, 0.005, 0.329],
    [0.23, 0.322, 0.545],
    [0.129, 0.569, 0.549],
    [0.369, 0.788, 0.384],
    [0.992, 0.906, 0.145],
  ];
  const s = x * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(s));
  const f = s - i;
  const a = stops[i] ?? stops[0]!;
  const b = stops[i + 1] ?? stops[stops.length - 1]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

function makeSpriteLabel(text: string, borderColor: string, fontSize = 22): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 60;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const r = 10;
    const x = 6;
    const y = 8;
    const w = canvas.width - 12;
    const h = canvas.height - 16;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(6, 11, 20, 0.92)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = borderColor;
    ctx.stroke();

    ctx.font = `600 ${fontSize}px "JetBrains Mono", monospace`;
    ctx.fillStyle = '#F8FAFC';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Compute smooth structural elevation (positive up in Three.js world space) + fault throws at normalized (u, v) in [-1, 1]. */
function structuralElevation(
  u: number,
  v: number,
  faults: { throw_m: number; a: number; b: number; c: number }[],
  zExag: number
): number {
  const dome = 0.72 * Math.exp(-0.9 * (u * u + v * v)) - 0.34 * u - 0.18 * v;
  let throwOffset = 0;
  for (const f of faults) {
    const signed = f.a * u + f.b * v - f.c;
    // Sharp geological fault step
    const step = 1 / (1 + Math.exp(-signed * 36));
    throwOffset -= (f.throw_m / 42.0) * step;
  }
  return (dome + throwOffset) * zExag;
}

/** Bilinearly sample a 3D cell array [k][j][i] at continuous grid coordinates (fi, fj, fk). */
function sampleGrid3D(values: number[], nx: number, ny: number, nz: number, fi: number, fj: number, fk: number): number {
  const ci = Math.max(0, Math.min(nx - 1, fi));
  const cj = Math.max(0, Math.min(ny - 1, fj));
  const ck = Math.max(0, Math.min(nz - 1, fk));
  const i0 = Math.floor(ci);
  const j0 = Math.floor(cj);
  const k0 = Math.floor(ck);
  const i1 = Math.min(nx - 1, i0 + 1);
  const j1 = Math.min(ny - 1, j0 + 1);
  const k1 = Math.min(nz - 1, k0 + 1);
  const ti = ci - i0;
  const tj = cj - j0;
  const tk = ck - k0;

  const at = (k: number, j: number, i: number) => values[(k * ny + j) * nx + i] ?? 0;
  const c000 = at(k0, j0, i0);
  const c100 = at(k0, j0, i1);
  const c010 = at(k0, j1, i0);
  const c110 = at(k0, j1, i1);
  const c001 = at(k1, j0, i0);
  const c101 = at(k1, j0, i1);
  const c011 = at(k1, j1, i0);
  const c111 = at(k1, j1, i1);

  const c00 = c000 * (1 - ti) + c100 * ti;
  const c10 = c010 * (1 - ti) + c110 * ti;
  const c01 = c001 * (1 - ti) + c101 * ti;
  const c11 = c011 * (1 - ti) + c111 * ti;
  const c0 = c00 * (1 - tj) + c10 * tj;
  const c1 = c01 * (1 - tj) + c11 * tj;
  return c0 * (1 - tk) + c1 * tk;
}

/** Build a continuous, watertight, vertex-colored 3D faulted geological block BufferGeometry. */
function buildFaultedBlockGeometry(
  nx: number,
  ny: number,
  nz: number,
  values: number[],
  minVal: number,
  maxVal: number,
  kSlice: number,
  zExag: number,
  faults: { throw_m: number; a: number; b: number; c: number }[],
  colorFn: (t: number) => [number, number, number]
): THREE.BufferGeometry {
  // Upsample surface resolution for crisp Petrel-grade faulted relief & smooth shading
  const subX = Math.min(54, Math.max(28, nx * 2));
  const subY = Math.min(54, Math.max(28, ny * 2));
  const subZ = Math.min(18, Math.max(8, nz * 3));

  const halfW = 5.2;
  const halfD = 5.2 * (ny / Math.max(nx, 1));
  const blockH = 1.65 * zExag * ((kSlice + 1) / Math.max(nz, 1));
  const span = Math.max(maxVal - minVal, 1e-6);

  const positions: number[] = [];
  const colors: number[] = [];

  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    c0: [number, number, number],
    c1: [number, number, number],
    c2: [number, number, number],
    c3: [number, number, number]
  ) => {
    positions.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
    colors.push(...c0, ...c1, ...c2, ...c0, ...c2, ...c3);
  };

  const pt = (ix: number, iy: number, iz: number): [number, number, number] => {
    const u = (ix / subX) * 2 - 1;
    const v = (iy / subY) * 2 - 1;
    const x = u * halfW;
    const z = v * halfD;
    const topY = structuralElevation(u, v, faults, zExag);
    const y = topY - (iz / subZ) * blockH;
    return [x, y, z];
  };

  const col = (ix: number, iy: number, iz: number, shade = 1.0): [number, number, number] => {
    const fi = (ix / subX) * (nx - 1);
    const fj = (iy / subY) * (ny - 1);
    const fk = (iz / subZ) * Math.max(kSlice, 0);
    const raw = sampleGrid3D(values, nx, ny, nz, fi, fj, fk);
    const [r, g, b] = colorFn((raw - minVal) / span);
    return [r * shade, g * shade, b * shade];
  };

  // 1. Top Horizon Surface (iz = 0)
  for (let iy = 0; iy < subY; iy++) {
    for (let ix = 0; ix < subX; ix++) {
      pushQuad(
        pt(ix, iy, 0),
        pt(ix, iy + 1, 0),
        pt(ix + 1, iy + 1, 0),
        pt(ix + 1, iy, 0),
        col(ix, iy, 0, 1.02),
        col(ix, iy + 1, 0, 1.02),
        col(ix + 1, iy + 1, 0, 1.02),
        col(ix + 1, iy, 0, 1.02)
      );
    }
  }

  // 2. Bottom Surface (iz = subZ)
  for (let iy = 0; iy < subY; iy++) {
    for (let ix = 0; ix < subX; ix++) {
      pushQuad(
        pt(ix, iy, subZ),
        pt(ix + 1, iy, subZ),
        pt(ix + 1, iy + 1, subZ),
        pt(ix, iy + 1, subZ),
        col(ix, iy, subZ, 0.72),
        col(ix + 1, iy, subZ, 0.72),
        col(ix + 1, iy + 1, subZ, 0.72),
        col(ix, iy + 1, subZ, 0.72)
      );
    }
  }

  // 3. Front Face (iy = subY) & Back Face (iy = 0) — Stratigraphic Cross-Section Walls!
  for (let iz = 0; iz < subZ; iz++) {
    for (let ix = 0; ix < subX; ix++) {
      // Front (iy = subY)
      pushQuad(
        pt(ix, subY, iz),
        pt(ix, subY, iz + 1),
        pt(ix + 1, subY, iz + 1),
        pt(ix + 1, subY, iz),
        col(ix, subY, iz, 0.92),
        col(ix, subY, iz + 1, 0.88),
        col(ix + 1, subY, iz + 1, 0.88),
        col(ix + 1, subY, iz, 0.92)
      );
      // Back (iy = 0)
      pushQuad(
        pt(ix, 0, iz),
        pt(ix + 1, 0, iz),
        pt(ix + 1, 0, iz + 1),
        pt(ix, 0, iz + 1),
        col(ix, 0, iz, 0.82),
        col(ix + 1, 0, iz, 0.82),
        col(ix + 1, 0, iz + 1, 0.78),
        col(ix, 0, iz + 1, 0.78)
      );
    }
  }

  // 4. Right Face (ix = subX) & Left Face (ix = 0)
  for (let iz = 0; iz < subZ; iz++) {
    for (let iy = 0; iy < subY; iy++) {
      // Right (ix = subX)
      pushQuad(
        pt(subX, iy, iz),
        pt(subX, iy + 1, iz),
        pt(subX, iy + 1, iz + 1),
        pt(subX, iy, iz + 1),
        col(subX, iy, iz, 0.86),
        col(subX, iy + 1, iz, 0.86),
        col(subX, iy + 1, iz + 1, 0.82),
        col(subX, iy, iz + 1, 0.82)
      );
      // Left (ix = 0)
      pushQuad(
        pt(0, iy, iz),
        pt(0, iy, iz + 1),
        pt(0, iy + 1, iz + 1),
        pt(0, iy + 1, iz),
        col(0, iy, iz, 0.84),
        col(0, iy, iz + 1, 0.80),
        col(0, iy + 1, iz + 1, 0.80),
        col(0, iy + 1, iz, 0.84)
      );
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  return geom;
}

/** Synchronized 2D Stratigraphic Cross-Section Canvas (Petrel-style J-slice below 3D viewport). */
function CrossSection2D({
  grid,
  values,
  minVal,
  maxVal,
  sliceJ,
  colormap,
  unitLabel,
  onSliceChange,
}: {
  grid: GridPayload;
  values: number[];
  minVal: number;
  maxVal: number;
  sliceJ: number;
  colormap: 'petrel' | 'viridis';
  unitLabel: string;
  onSliceChange: (j: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { nx, ny, nz, dx_m, dy_m, dz_m, top_depth_m, faults = [] } = grid.grid_meta;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#060A12';
    ctx.fillRect(0, 0, w, h);

    const padL = 54;
    const padR = 16;
    const padT = 16;
    const padB = 24;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const span = Math.max(maxVal - minVal, 1e-6);
    const colorFn = colormap === 'petrel' ? samplePetrel : sampleViridis;
    const vNorm = (sliceJ / Math.max(ny - 1, 1)) * 2 - 1;

    // Subtle depth grid lines
    ctx.strokeStyle = 'rgba(148,163,184,0.12)';
    ctx.lineWidth = 1;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillStyle = '#64748B';
    for (let g = 0; g <= 4; g++) {
      const y = padT + (g / 4) * plotH;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      const depthVal = Math.round(top_depth_m - 30 + (g / 4) * (nz * dz_m + 95));
      ctx.fillText(`-${depthVal}m`, 6, y + 3);
    }

    // Render continuous dipping faulted stratigraphic cross-section
    const cols = 120;
    const rows = 28;
    const colW = plotW / cols;
    const thickPx = plotH * 0.52;

    for (let c = 0; c < cols; c++) {
      const u = (c / (cols - 1)) * 2 - 1;
      const elev = structuralElevation(u, vNorm, faults, 1.0);
      const topY = padT + plotH * 0.28 - elev * plotH * 0.24;
      const fi = (c / (cols - 1)) * (nx - 1);

      for (let r = 0; r < rows; r++) {
        const fk = (r / (rows - 1)) * Math.max(nz - 1, 0);
        const raw = sampleGrid3D(values, nx, ny, nz, fi, sliceJ, fk);
        const [cr, cg, cb] = colorFn((raw - minVal) / span);
        ctx.fillStyle = `rgb(${Math.round(cr * 255)}, ${Math.round(cg * 255)}, ${Math.round(cb * 255)})`;
        ctx.fillRect(padL + c * colW, topY + (r / rows) * thickPx, colW + 1, thickPx / rows + 1);
      }
    }

    // Overlay fault traces on the cross-section
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    for (const f of faults) {
      const uFault = (f.c - f.b * vNorm) / (f.a || 1);
      if (uFault >= -1 && uFault <= 1) {
        const fx = padL + ((uFault + 1) / 2) * plotW;
        ctx.beginPath();
        ctx.moveTo(fx - 10, padT + 4);
        ctx.lineTo(fx + 10, h - padB - 4);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);

    // Overlay wells near this J-slice
    for (const well of grid.wells) {
      if (Math.abs(well.j - sliceJ) <= 2) {
        const wx = padL + (well.i / Math.max(nx - 1, 1)) * plotW;
        const isInfill = well.name.startsWith('INF-');
        ctx.strokeStyle = isInfill ? '#F59E0B' : well.type === 'INJECTOR' ? '#06B6D4' : '#10B981';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(wx, padT);
        ctx.lineTo(wx, h - padB - 4);
        ctx.stroke();
        ctx.fillStyle = '#F8FAFC';
        ctx.fillText(well.name, Math.min(w - 60, Math.max(padL + 4, wx + 4)), padT + 11);
      }
    }

    // X-axis distance ticks
    ctx.fillStyle = '#64748B';
    const totalX = Math.round(nx * dx_m);
    for (let t = 0; t <= 4; t++) {
      const x = padL + (t / 4) * plotW;
      ctx.fillText(`${Math.round((t / 4) * totalX)}m`, x - 14, h - 6);
    }
  }, [grid, values, minVal, maxVal, sliceJ, colormap, nx, ny, nz, dx_m, dz_m, top_depth_m, faults]);

  return (
    <div className="panel-surface rounded-xl p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Scissors className="h-3.5 w-3.5 text-cyan-400" />
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-200">
            2D Stratigraphic Cross-Section (J-Slice {sliceJ + 1}/{ny} · Y = {Math.round(sliceJ * dy_m)} m)
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] text-slate-400">Move Slice</span>
          <input
            aria-label="Cross-section J slice"
            type="range"
            min={0}
            max={Math.max(0, ny - 1)}
            value={sliceJ}
            onChange={(e) => onSliceChange(Number(e.target.value))}
            className="w-28 cursor-pointer accent-cyan-400"
          />
          <span className="font-mono text-[10px] text-cyan-300">{unitLabel}</span>
        </div>
      </div>
      <canvas ref={canvasRef} width={960} height={156} className="h-[145px] w-full rounded-lg border border-slate-800/80" />
    </div>
  );
}

export function Reservoir3DViewport({
  grid,
  unitMode,
  variant,
  onVariantChange,
  highlightedWell,
  showCrossSection = true,
  previewOnly = false,
}: {
  grid: GridPayload | null;
  unitMode: UnitMode;
  variant: 'optimal' | 'base';
  onVariantChange: (v: 'optimal' | 'base') => void;
  highlightedWell?: string | null;
  showCrossSection?: boolean;
  previewOnly?: boolean;
}) {
  const [propKey, setPropKey] = useState<PropKey>('oil_sat');
  const [snapIdx, setSnapIdx] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [kSlice, setKSlice] = useState<number>(99);
  const [sliceJ, setSliceJ] = useState<number>(0);
  const [zExag, setZExag] = useState<number>(1.3);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [showWire, setShowWire] = useState<boolean>(false);
  const [showFaults, setShowFaults] = useState<boolean>(true);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const blockMeshRef = useRef<THREE.Mesh | null>(null);
  const wireMeshRef = useRef<THREE.Mesh | null>(null);
  const faultGroupRef = useRef<THREE.Group | null>(null);
  const labelSpritesRef = useRef<THREE.Sprite[]>([]);
  const slicePlaneRef = useRef<THREE.Mesh | null>(null);

  const nz = grid?.grid_meta.nz ?? 1;
  const ny = grid?.grid_meta.ny ?? 1;
  const effectiveK = Math.min(kSlice, nz - 1);
  const maxSnap = Math.max(0, (grid?.snapshots.length ?? 1) - 1);

  useEffect(() => {
    if (grid) {
      setKSlice(grid.grid_meta.nz - 1);
      setSliceJ(Math.floor(grid.grid_meta.ny / 2));
      setSnapIdx(Math.max(0, grid.snapshots.length - 1));
    }
  }, [grid]);

  useEffect(() => {
    if (!playing || !grid || maxSnap === 0) return;
    const id = window.setInterval(() => {
      setSnapIdx((prev) => (prev >= maxSnap ? 0 : prev + 1));
    }, 650);
    return () => window.clearInterval(id);
  }, [playing, grid, maxSnap]);

  const { values, minVal, maxVal } = useMemo(() => {
    if (!grid) return { values: [] as number[], minVal: 0, maxVal: 1 };
    const snap = grid.snapshots[Math.min(snapIdx, maxSnap)] ?? grid.snapshots[0];
    if (!snap) return { values: [] as number[], minVal: 0, maxVal: 1 };
    let raw: number[] = [];
    if (propKey === 'poro') raw = grid.grid_meta.poro;
    else if (propKey === 'permx_md') raw = grid.grid_meta.permx_md;
    else if (propKey === 'pressure_bar') {
      const mult = unitMode === 'FIELD' ? 14.50377 : 1.0;
      raw = snap.pressure_bar.map((v) => v * mult);
    } else if (propKey === 'sw') raw = snap.sw;
    else raw = snap.oil_sat;

    let mn = Infinity;
    let mx = -Infinity;
    for (let i = 0; i < raw.length; i++) {
      const v = raw[i];
      if (v !== undefined) {
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
    }
    if (!Number.isFinite(mn) || !Number.isFinite(mx)) {
      mn = 0;
      mx = 1;
    }
    if (propKey === 'oil_sat' || propKey === 'sw') {
      mn = 0.0;
      mx = 1.0;
    }
    return { values: raw, minVal: mn, maxVal: mx };
  }, [grid, propKey, snapIdx, maxSnap, unitMode]);

  // Initialize Three.js WebGL scene
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !grid) return;

    const { nx, ny: gridNy, nz: gridNz, faults = [] } = grid.grid_meta;
    const halfW = 5.2;
    const halfD = 5.2 * (gridNy / Math.max(nx, 1));

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x050911, 1);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 200);
    camera.position.set(11.5, 7.6, 11.2);

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.minDistance = 5;
    controls.maxDistance = 32;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.autoRotate = previewOnly;
    controls.autoRotateSpeed = 0.85;
    controlsRef.current = controls;

    // Studio Petrel lighting
    scene.add(new THREE.AmbientLight(0xdbeafe, 0.78));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.1);
    keyLight.position.set(14, 22, 12);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0x38bdf8, 0.42);
    fillLight.position.set(-14, 10, -12);
    scene.add(fillLight);

    const disposables: { dispose: () => void }[] = [];

    // Main continuous faulted reservoir block mesh
    const blockMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.48,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    const blockMesh = new THREE.Mesh(new THREE.BufferGeometry(), blockMat);
    scene.add(blockMesh);
    blockMeshRef.current = blockMesh;

    // Optional crisp grid wireframe overlay
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      wireframe: true,
      transparent: true,
      opacity: 0.38,
    });
    const wireMesh = new THREE.Mesh(blockMesh.geometry, wireMat);
    wireMesh.visible = showWire;
    scene.add(wireMesh);
    wireMeshRef.current = wireMesh;

    // Translucent dark fault planes slicing through the reservoir (matches Petrel reference!)
    const faultGroup = new THREE.Group();
    for (const f of faults) {
      const fGeo = new THREE.PlaneGeometry(halfW * 2.15, 3.6);
      const fMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        transparent: true,
        opacity: 0.62,
        roughness: 0.35,
        side: THREE.DoubleSide,
      });
      const fMesh = new THREE.Mesh(fGeo, fMat);
      const angle = Math.atan2(f.a, f.b);
      fMesh.rotation.y = angle;
      fMesh.rotation.z = 0.14; // realistic dipping normal fault angle
      const norm = Math.hypot(f.a, f.b) || 1;
      fMesh.position.set((f.a / norm) * (f.c / norm) * halfW, -0.35, (f.b / norm) * (f.c / norm) * halfD);
      faultGroup.add(fMesh);
      disposables.push(fGeo, fMat);
    }
    faultGroup.visible = showFaults;
    scene.add(faultGroup);
    faultGroupRef.current = faultGroup;

    // Subtle 3D Coordinate Bounding Cage + Floor Grid
    const cageGeo = new THREE.BoxGeometry(halfW * 2 + 0.6, 5.0, halfD * 2 + 0.6);
    const cageEdges = new THREE.EdgesGeometry(cageGeo);
    const cageMat = new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.45 });
    const cageLines = new THREE.LineSegments(cageEdges, cageMat);
    cageLines.position.set(0, -0.3, 0);
    scene.add(cageLines);
    disposables.push(cageGeo, cageEdges, cageMat);

    // Subtle translucent J-Slice indicator plane
    const sliceGeo = new THREE.PlaneGeometry(halfW * 2 + 0.3, 3.4);
    const sliceMat = new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.11,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const slicePlane = new THREE.Mesh(sliceGeo, sliceMat);
    slicePlane.visible = !previewOnly && showCrossSection;
    scene.add(slicePlane);
    slicePlaneRef.current = slicePlane;
    disposables.push(sliceGeo, sliceMat);

    // 3D Wellbore trajectories + glowing collars + crisp sprites
    const sprites: THREE.Sprite[] = [];
    for (const w of grid.wells) {
      const u = (w.i / Math.max(nx - 1, 1)) * 2 - 1;
      const v = (w.j / Math.max(gridNy - 1, 1)) * 2 - 1;
      const x = u * halfW;
      const z = v * halfD;
      const surfY = structuralElevation(u, v, faults, 1.3);
      const yTop = surfY + 1.9;
      const yBot = surfY - 2.1;
      const isInfill = w.name.startsWith('INF-');
      const isHighlighted = highlightedWell === w.name;
      const hex = isHighlighted ? '#FFFFFF' : isInfill ? '#F59E0B' : w.type === 'INJECTOR' ? '#06B6D4' : '#10B981';

      const pipeGeo = new THREE.CylinderGeometry(isHighlighted ? 0.075 : isInfill ? 0.055 : 0.04, 0.04, yTop - yBot, 10);
      const pipeMat = new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: isHighlighted ? 0.9 : 0.45 });
      const pipe = new THREE.Mesh(pipeGeo, pipeMat);
      pipe.position.set(x, (yTop + yBot) / 2, z);
      scene.add(pipe);

      const capGeo = new THREE.SphereGeometry(isHighlighted ? 0.17 : 0.12, 14, 14);
      const capMat = new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 0.9 });
      const cap = new THREE.Mesh(capGeo, capMat);
      cap.position.set(x, yTop, z);
      scene.add(cap);

      const tex = makeSpriteLabel(w.name, hex);
      const spMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(spMat);
      sprite.position.set(x, yTop + 0.36, z);
      sprite.scale.set(1.55, 0.38, 1);
      sprite.visible = showLabels && !previewOnly;
      scene.add(sprite);
      sprites.push(sprite);

      disposables.push(pipeGeo, pipeMat, capGeo, capMat, tex, spMat);
    }
    labelSpritesRef.current = sprites;

    // Bottom-corner RGB Orientation Axes Helper
    const axes = new THREE.AxesHelper(1.6);
    axes.position.set(-halfW - 0.5, -2.6, halfD + 0.5);
    scene.add(axes);

    disposables.push(blockMat, wireMat);

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const cw = Math.max(100, parent.clientWidth);
      const ch = Math.max(100, parent.clientHeight);
      renderer.setSize(cw, ch, false);
      camera.aspect = cw / ch;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    let rafId = 0;
    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.dispose();
      blockMesh.geometry.dispose();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      blockMeshRef.current = null;
      wireMeshRef.current = null;
      faultGroupRef.current = null;
      controlsRef.current = null;
      slicePlaneRef.current = null;
      labelSpritesRef.current = [];
    };
  }, [grid, highlightedWell, previewOnly, showCrossSection]);

  // Rebuild continuous faulted geometry when property, timestep, K-slice, or Z-exaggeration changes
  useEffect(() => {
    const mesh = blockMeshRef.current;
    const wire = wireMeshRef.current;
    if (!mesh || !grid || values.length === 0) return;

    const { nx, ny: gridNy, nz: gridNz, faults = [] } = grid.grid_meta;
    const colorFn = PROP_META[propKey].colormap === 'petrel' ? samplePetrel : sampleViridis;
    const newGeo = buildFaultedBlockGeometry(
      nx,
      gridNy,
      gridNz,
      values,
      minVal,
      maxVal,
      effectiveK,
      zExag,
      faults,
      colorFn
    );
    const oldGeo = mesh.geometry;
    mesh.geometry = newGeo;
    if (wire) wire.geometry = newGeo;
    oldGeo.dispose();
  }, [grid, values, minVal, maxVal, effectiveK, zExag, propKey]);

  // Sync toggles & J-slice plane position
  useEffect(() => {
    if (wireMeshRef.current) wireMeshRef.current.visible = showWire;
    if (faultGroupRef.current) faultGroupRef.current.visible = showFaults;
    for (const sp of labelSpritesRef.current) sp.visible = showLabels && !previewOnly;
    if (slicePlaneRef.current && grid) {
      const halfD = 5.2 * (grid.grid_meta.ny / Math.max(grid.grid_meta.nx, 1));
      const v = (sliceJ / Math.max(grid.grid_meta.ny - 1, 1)) * 2 - 1;
      slicePlaneRef.current.position.set(0, -0.35, v * halfD);
    }
  }, [showWire, showFaults, showLabels, sliceJ, grid, previewOnly]);

  if (!grid) {
    return (
      <div className="panel-surface flex min-h-[420px] flex-col items-center justify-center rounded-xl p-8 text-center">
        <Box className="mb-3 h-10 w-10 text-slate-600" />
        <p className="text-sm font-medium text-slate-300">No 3D Reservoir Model Simulated Yet</p>
        <p className="mt-1 max-w-md text-xs text-slate-500">
          Run the simulation workflow to generate the faulted 3D stratigraphic reservoir block and cross-sections.
        </p>
      </div>
    );
  }

  const meta = PROP_META[propKey];
  const unitLabel = unitMode === 'FIELD' ? meta.fieldUnit : meta.metricUnit;
  const activeSnap = grid.snapshots[Math.min(snapIdx, maxSnap)];
  const gradientCss =
    meta.colormap === 'petrel'
      ? 'linear-gradient(to top, #12248f, #0a7ad9, #0fc7b8, #52e057, #f2e01f, #fa7514, #d1141f)'
      : 'linear-gradient(to top, #440154, #3b528b, #21918c, #5ec962, #fde725)';

  return (
    <div className="flex flex-col gap-3">
      <div
        className={`panel-surface relative flex w-full flex-col overflow-hidden rounded-xl ${
          previewOnly ? 'h-[430px]' : 'h-[470px]'
        }`}
      >
        {!previewOnly && (
          <>
            {/* Top-Left HUD: Property & Scenario */}
            <div className="hud-glass absolute left-3 top-3 z-10 flex flex-wrap items-center gap-2 rounded-lg px-3 py-1.5 shadow-hud">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-cyan-400">
                3D Geological Model
              </span>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {grid.grid_meta.nx}×{grid.grid_meta.ny}×{grid.grid_meta.nz}
              </span>
              <div className="h-3.5 w-px bg-slate-700" />
              <select
                aria-label="3D Property"
                value={propKey}
                onChange={(e) => setPropKey(e.target.value as PropKey)}
                className="cursor-pointer rounded bg-slate-900/95 px-2 py-1 text-xs font-medium text-slate-100 outline-none ring-1 ring-slate-700 focus:ring-cyan-500"
              >
                {(Object.keys(PROP_META) as PropKey[]).map((k) => (
                  <option key={k} value={k}>
                    {PROP_META[k].label}
                  </option>
                ))}
              </select>
              <div className="flex rounded bg-slate-900/95 p-0.5 ring-1 ring-slate-700">
                <button
                  type="button"
                  onClick={() => onVariantChange('optimal')}
                  className={`cursor-pointer rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    variant === 'optimal' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  AI Optimal
                </button>
                <button
                  type="button"
                  onClick={() => onVariantChange('base')}
                  className={`cursor-pointer rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    variant === 'base' ? 'bg-slate-700 text-slate-100' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Base Case
                </button>
              </div>
            </div>

            {/* Top-Right HUD: Layer Slice, Z-Exag, Faults, Grid Wire, Labels, Reset */}
            <div className="hud-glass absolute right-3 top-3 z-10 flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-1.5 shadow-hud">
              <div className="flex items-center gap-1.5" title="Stratigraphic K-Layer Slice">
                <Layers className="h-3.5 w-3.5 text-cyan-400" />
                <span className="font-mono text-[10px] text-slate-300 tabular-nums">
                  K≤{effectiveK + 1}/{nz}
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, nz - 1)}
                  value={effectiveK}
                  onChange={(e) => setKSlice(Number(e.target.value))}
                  className="w-14 cursor-pointer accent-cyan-400"
                />
              </div>
              <div className="flex items-center gap-1.5" title="Vertical Z-Exaggeration">
                <SlidersHorizontal className="h-3 w-3 text-slate-400" />
                <span className="font-mono text-[10px] text-slate-400 tabular-nums">{zExag.toFixed(1)}×</span>
                <input
                  type="range"
                  min={0.7}
                  max={2.4}
                  step={0.1}
                  value={zExag}
                  onChange={(e) => setZExag(Number(e.target.value))}
                  className="w-12 cursor-pointer accent-cyan-400"
                />
              </div>
              <button
                type="button"
                title="Toggle Fault Planes"
                onClick={() => setShowFaults((v) => !v)}
                className={`cursor-pointer rounded px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                  showFaults ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:bg-slate-800'
                }`}
              >
                Faults
              </button>
              <button
                type="button"
                title="Toggle Mesh Wireframe"
                onClick={() => setShowWire((v) => !v)}
                className={`cursor-pointer rounded p-1 transition-colors ${
                  showWire ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:bg-slate-800'
                }`}
              >
                <Grid3x3 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Toggle Well Labels"
                onClick={() => setShowLabels((v) => !v)}
                className={`cursor-pointer rounded p-1 transition-colors ${
                  showLabels ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:bg-slate-800'
                }`}
              >
                <Eye className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Reset Camera"
                onClick={() => controlsRef.current?.reset()}
                className="cursor-pointer rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Vertical Petrel Colorbar Legend */}
            <div className="hud-glass pointer-events-none absolute right-3 top-16 z-10 flex flex-col items-center gap-1 rounded-lg px-2 py-2.5 shadow-hud">
              <span className="font-mono text-[10px] font-semibold text-slate-200 tabular-nums">
                {maxVal >= 100 ? Math.round(maxVal) : maxVal.toFixed(2)}
              </span>
              <div className="h-40 w-3.5 rounded-sm border border-slate-700/90" style={{ background: gradientCss }} />
              <span className="font-mono text-[10px] font-semibold text-slate-200 tabular-nums">
                {minVal >= 100 ? Math.round(minVal) : minVal.toFixed(2)}
              </span>
              <span className="mt-0.5 font-mono text-[9px] uppercase text-slate-400">{unitLabel}</span>
            </div>

            {/* Well Type Legend */}
            <div className="hud-glass pointer-events-none absolute bottom-14 left-3 z-10 flex items-center gap-3 rounded-md px-2.5 py-1 text-[11px] text-slate-300">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-400" /> Producer
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-cyan-400" /> Injector
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-amber-400" /> AI Infill
              </span>
              <span className="flex items-center gap-1.5 text-slate-400">
                TVD {Math.round(grid.grid_meta.top_depth_m)}m
              </span>
            </div>
          </>
        )}

        {/* Native Three.js WebGL Canvas */}
        <div className="relative h-full w-full flex-1 bg-[#050911]">
          <canvas ref={canvasRef} className="block h-full w-full" />
        </div>

        {/* Bottom Timestep Scrubber */}
        {!previewOnly && (
          <div className="hud-glass absolute bottom-3 left-3 right-3 z-10 flex items-center gap-3 rounded-lg px-3 py-1.5 shadow-hud">
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              aria-label={playing ? 'Pause playback' : 'Play playback'}
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md bg-cyan-500/20 text-cyan-300 transition-colors hover:bg-cyan-500/30"
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>
            <input
              aria-label="Timestep Scrubber"
              type="range"
              min={0}
              max={maxSnap}
              value={Math.min(snapIdx, maxSnap)}
              onChange={(e) => {
                setPlaying(false);
                setSnapIdx(Number(e.target.value));
              }}
              className="flex-1 cursor-pointer accent-cyan-400"
            />
            <span className="font-mono text-xs text-slate-200 tabular-nums whitespace-nowrap">
              Day {Math.round(activeSnap?.day ?? 0).toLocaleString()} ({((activeSnap?.day ?? 0) / 365.25).toFixed(1)} yr)
            </span>
          </div>
        )}
      </div>

      {/* Synchronized 2D Stratigraphic Cross-Section Panel */}
      {!previewOnly && showCrossSection && (
        <CrossSection2D
          grid={grid}
          values={values}
          minVal={minVal}
          maxVal={maxVal}
          sliceJ={sliceJ}
          colormap={meta.colormap}
          unitLabel={unitLabel}
          onSliceChange={setSliceJ}
        />
      )}
    </div>
  );
}
