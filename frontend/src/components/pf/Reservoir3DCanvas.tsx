'use client';

import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { KESTREL_WELLS } from '@/lib/kestrelDemo';
import { usePFStore } from '@/lib/pfStore';
import { GridPayload } from '@/lib/v2api';

export type GridProperty = 'porosity' | 'permeability' | 'sw' | 'pressure' | 'oil_sat' | 'facies' | 'tof';

export interface CellProbe {
  i: number;
  j: number;
  k: number;
  value: number;
  unit: string;
  depthM: number;
  sweptBy: string;
}

interface Reservoir3DCanvasProps {
  liveGrid?: GridPayload | null;
  property?: GridProperty;
  showFaults?: boolean;
  showWells?: boolean;
  showStreamlines?: boolean;
  showFootprint?: boolean;
  verticalExag?: number;
  sliceI?: number;
  sliceJ?: number;
  sliceK?: number;
  timeFraction?: number;
  autoRotate?: boolean;
  compact?: boolean;
  stageMode?: 'always-dark' | 'theme-adaptive';
  onProbe?: (probe: CellProbe | null) => void;
  className?: string;
}

interface WellMeta {
  id: string;
  type: 'producer' | 'injector';
}

interface WellHead3D extends WellMeta {
  pos: THREE.Vector3;
}

interface StreamlineParticle {
  mesh: THREE.Mesh;
  curve: THREE.CatmullRomCurve3;
  offset: number;
  speed: number;
}

function evalColormap(prop: GridProperty, tRaw: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, tRaw));
  const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
  const stops: [number, number, number][] =
    prop === 'sw'
      ? [
          [0.06, 0.48, 0.25],
          [0.36, 0.78, 0.34],
          [0.95, 0.87, 0.36],
          [0.24, 0.78, 0.92],
          [0.08, 0.36, 0.82],
        ]
      : prop === 'pressure'
      ? [
          [0.10, 0.32, 0.72],
          [0.18, 0.72, 0.82],
          [0.94, 0.85, 0.38],
          [0.95, 0.56, 0.24],
          [0.88, 0.28, 0.26],
        ]
      : prop === 'tof'
      ? [
          [0.13, 0.83, 0.93],
          [0.45, 0.86, 0.52],
          [0.95, 0.82, 0.42],
          [0.86, 0.46, 0.28],
          [0.24, 0.19, 0.46],
        ]
      : prop === 'facies'
      ? [
          [0.14, 0.32, 0.24],
          [0.28, 0.62, 0.36],
          [0.88, 0.76, 0.34],
          [0.95, 0.56, 0.24],
        ]
      : [
          [0.05, 0.36, 0.22],
          [0.16, 0.66, 0.32],
          [0.64, 0.84, 0.32],
          [0.96, 0.82, 0.36],
          [0.94, 0.44, 0.18],
        ];

  const scaled = t * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const f = scaled - idx;
  const s0 = stops[idx]!;
  const s1 = stops[idx + 1]!;
  return [lerp(s0[0], s1[0], f), lerp(s0[1], s1[1], f), lerp(s0[2], s1[2], f)];
}

function sampleSynthetic(u: number, v: number, kNorm: number, prop: GridProperty, timeFrac: number) {
  const dx = (u - 0.46) * 2.1;
  const dy = (v - 0.48) * 1.9;
  let elev = 0.62 * Math.exp(-(dx * dx + dy * dy) * 1.25);
  if (u > 0.66 + (v - 0.5) * 0.14) elev -= 0.22;
  if (u < 0.31 + (v - 0.5) * 0.08) elev -= 0.10;
  elev += 0.04 * Math.sin(u * 10) * Math.cos(v * 8);

  const layerRipple = 0.12 * Math.sin(kNorm * Math.PI * 5.0);
  let val = 0.5;
  if (prop === 'porosity') {
    val = 0.18 + 0.68 * Math.exp(-((u - 0.44) ** 2 + (v - 0.54) ** 2) * 3.8) + 0.18 * Math.sin(u * 8 + v * 6) * 0.5 + layerRipple;
  } else if (prop === 'permeability') {
    const channel = Math.exp(-Math.pow((v - (0.38 + 0.34 * u)) * 5.2, 2));
    val = 0.15 + 0.72 * channel + 0.12 * Math.cos(kNorm * Math.PI * 4);
  } else if (prop === 'sw') {
    const d1 = Math.hypot(u - 0.21, v - 0.62);
    const d2 = Math.hypot(u - 0.74, v - 0.58);
    const d3 = Math.hypot(u - 0.72, v - 0.20);
    const radius = 0.14 + 0.44 * timeFrac;
    const flood =
      Math.max(
        Math.exp(-Math.pow(d1 / radius, 2.2)),
        Math.exp(-Math.pow(d2 / (radius * 1.15), 2.0)),
        Math.exp(-Math.pow(d3 / (radius * 0.9), 2.2))
      ) * (0.7 + 0.3 * (1 - kNorm));
    val = Math.min(1, 0.16 + 0.82 * flood);
  } else if (prop === 'pressure') {
    const dInj = Math.min(Math.hypot(u - 0.21, v - 0.62), Math.hypot(u - 0.74, v - 0.58));
    const dProd = Math.min(Math.hypot(u - 0.44, v - 0.56), Math.hypot(u - 0.62, v - 0.42));
    val = 0.52 + 0.38 * Math.exp(-dInj * 3.8) - 0.36 * Math.exp(-dProd * 4.2) - 0.14 * timeFrac;
  } else if (prop === 'oil_sat') {
    val = 1 - sampleSynthetic(u, v, kNorm, 'sw', timeFrac).val;
  } else if (prop === 'tof') {
    const dInj = Math.min(Math.hypot(u - 0.21, v - 0.62), Math.hypot(u - 0.74, v - 0.58));
    val = Math.min(1, dInj * 1.65);
  } else {
    val = (Math.sin(kNorm * 14 + u * 5) + 1) * 0.5;
  }
  return { elev, val: Math.max(0, Math.min(1, val)), rawVal: val };
}

/** Sample either REAL FastAPI backend 3D grid data (poro, permx_md, top_surface_m, snapshots.sw/p_bar) or synthetic fallback */
function buildGridSampler(
  liveGrid: GridPayload | null | undefined,
  prop: GridProperty,
  timeFrac: number,
  isMobileGPU: boolean
) {
  const maxNx = isMobileGPU ? 28 : 48;
  const maxNy = isMobileGPU ? 22 : 36;
  const maxNz = isMobileGPU ? 8 : 14;

  if (!liveGrid || !liveGrid.grid_meta || !liveGrid.grid_meta.nx) {
    return {
      nx: isMobileGPU ? 24 : 40,
      ny: isMobileGPU ? 18 : 30,
      nz: isMobileGPU ? 6 : 10,
      topDepthM: 2100,
      sample: (u: number, v: number, kNorm: number) => sampleSynthetic(u, v, kNorm, prop, timeFrac),
    };
  }
  const meta = liveGrid.grid_meta;
  const gnx = Math.max(2, meta.nx);
  const gny = Math.max(2, meta.ny);
  const gnz = Math.max(1, meta.nz);
  const snaps = liveGrid.snapshots || [];
  const snapIdx = snaps.length > 0 ? Math.min(snaps.length - 1, Math.floor(timeFrac * (snaps.length - 1))) : -1;
  const snap = snapIdx >= 0 ? snaps[snapIdx] : null;

  const topSurf = meta.top_surface_m || [];
  let topMin = meta.top_depth_m;
  let topMax = meta.top_depth_m + 50;
  if (topSurf.length > 0) {
    topMin = Infinity;
    topMax = -Infinity;
    for (let i = 0; i < topSurf.length; i++) {
      const v = topSurf[i]!;
      if (v < topMin) topMin = v;
      if (v > topMax) topMax = v;
    }
  }
  const topSpan = Math.max(1, topMax - topMin);

  const arr: number[] =
    prop === 'porosity'
      ? meta.poro || []
      : prop === 'permeability'
      ? meta.permx_md || []
      : prop === 'sw'
      ? snap?.sw || []
      : prop === 'oil_sat'
      ? (snap?.sw || []).map((sw: number) => Math.max(0, 1 - sw))
      : prop === 'pressure'
      ? snap?.pressure_bar || []
      : meta.poro || [];

  let aMin = 0;
  let aMax = 1;
  if (arr.length > 0) {
    aMin = Infinity;
    aMax = -Infinity;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i]!;
      if (v < aMin) aMin = v;
      if (v > aMax) aMax = v;
    }
    if (Math.abs(aMax - aMin) < 1e-6) {
      aMin = 0;
      aMax = Math.max(1, aMax * 1.2);
    }
  }

  return {
    nx: Math.min(maxNx, Math.max(10, gnx)),
    ny: Math.min(maxNy, Math.max(10, gny)),
    nz: Math.min(maxNz, Math.max(3, gnz)),
    topDepthM: meta.top_depth_m || 2100,
    sample: (u: number, v: number, kNorm: number) => {
      const ix = Math.min(gnx - 1, Math.max(0, Math.floor(u * (gnx - 1))));
      const iy = Math.min(gny - 1, Math.max(0, Math.floor(v * (gny - 1))));
      const iz = Math.min(gnz - 1, Math.max(0, Math.floor(kNorm * (gnz - 1))));
      const idx2d = iy * gnx + ix;
      const idx3d = iz * gnx * gny + iy * gnx + ix;

      // Invert depth so shallower structure rises upward; keep flat if no real TOPS/ZCORN surface exists
      const elev =
        topSurf.length > 0
          ? 0.65 * (1 - ((topSurf[idx2d] ?? meta.top_depth_m) - topMin) / topSpan)
          : 0.22;

      const raw = arr[idx3d] ?? arr[idx2d] ?? 0.2;
      const norm = (raw - aMin) / Math.max(1e-6, aMax - aMin);
      return { elev, val: Math.max(0, Math.min(1, norm)), rawVal: raw };
    },
  };
}

/** Properly dispose all GPU BufferGeometries and Materials inside a Three.js Group */
function disposeGroupChildren(group: THREE.Group) {
  const disposedGeo = new Set<THREE.BufferGeometry>();
  const disposedMat = new Set<THREE.Material>();
  while (group.children.length > 0) {
    const child = group.children[0]!;
    group.remove(child);
    child.traverse((obj) => {
      const meshOrLine = obj as THREE.Mesh | THREE.Line;
      if (meshOrLine.geometry && !disposedGeo.has(meshOrLine.geometry)) {
        meshOrLine.geometry.dispose();
        disposedGeo.add(meshOrLine.geometry);
      }
      const mat = meshOrLine.material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => {
          if (m && !disposedMat.has(m)) {
            m.dispose();
            disposedMat.add(m);
          }
        });
      } else if (mat && !disposedMat.has(mat)) {
        mat.dispose();
        disposedMat.add(mat);
      }
    });
  }
}

export function Reservoir3DCanvas({
  liveGrid,
  property = 'porosity',
  showFaults = true,
  showWells = true,
  showStreamlines = false,
  showFootprint = true,
  verticalExag = 2.4,
  sliceI = 1,
  sliceJ = 1,
  sliceK = 1,
  timeFraction = 0.62,
  autoRotate = false,
  compact = false,
  stageMode = 'always-dark',
  onProbe,
  className = '',
}: Reservoir3DCanvasProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const theme = usePFStore((s) => s.theme);
  const selectedWells = usePFStore((s) => s.selectedWells);
  const toggleWell = usePFStore((s) => s.toggleWell);
  const [webglFailed, setWebglFailed] = useState(false);

  // Only stores static metadata (id & type) so well label position updates NEVER trigger React re-renders!
  const [wellMetaList, setWellMetaList] = useState<WellMeta[]>([]);
  const wellElRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const isLightStage = stageMode === 'theme-adaptive' && theme === 'light';

  // Refs shared between the persistent WebGL engine and the scene-builder effect
  const onProbeRef = useRef(onProbe);
  onProbeRef.current = onProbe;
  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;
  const showWellsRef = useRef(showWells);
  showWellsRef.current = showWells;
  const showStreamlinesRef = useRef(showStreamlines);
  showStreamlinesRef.current = showStreamlines;
  const propContextRef = useRef({
    liveGrid,
    property,
    sliceK,
  });
  propContextRef.current = { liveGrid, property, sliceK };

  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    rootGroup: THREE.Group;
    isMobileGPU: boolean;
    topMesh: THREE.Mesh | null;
    sampler: ReturnType<typeof buildGridSampler> | null;
    wellHeads: WellHead3D[];
    particles: StreamlineParticle[];
    markDirty: () => void;
    projectWellLabelsNow: () => void;
    setDefaultRadius: (r: number) => void;
  } | null>(null);

  // 1) MOUNT-ONLY PERSISTENT WEBGL ENGINE + MULTI-TOUCH ORBIT / PINCH-ZOOM + DEMAND-DRIVEN RAF
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isMobileGPU =
      (typeof window !== 'undefined' &&
        (window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768)) ||
      false;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isMobileGPU,
        alpha: true,
        powerPreference: isMobileGPU ? 'default' : 'high-performance',
        stencil: false,
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = container.clientWidth || 640;
    const height = container.clientHeight || 400;
    // Cap DPR to 1.35 on mobile GPUs (~3x less fragment shading than DPR 2-3 while staying sharp)
    const maxDpr = isMobileGPU ? 1.35 : 2;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    renderer.setSize(width, height, false);
    renderer.setClearColor(0x000000, 0);

    const dom = renderer.domElement;
    dom.style.width = '100%';
    dom.style.height = '100%';
    dom.style.display = 'block';
    dom.style.touchAction = 'none'; // Prevent mobile browser scroll/zoom from fighting 3D gestures

    container.innerHTML = '';
    container.appendChild(dom);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);

    let theta = -0.68;
    let phi = 0.96;
    let radius = compact ? 7.6 : 8.2;
    let targetRadius = radius;
    let velTheta = 0;
    let velPhi = 0;
    let lastUserInteractionAt = 0;
    let cachedW = width;
    let cachedH = height;

    const target = new THREE.Vector3(0, -0.15, 0);
    const tmpProj = new THREE.Vector3();

    const updateCamera = () => {
      camera.position.set(
        target.x + radius * Math.sin(phi) * Math.sin(theta),
        target.y + radius * Math.cos(phi),
        target.z + radius * Math.sin(phi) * Math.cos(theta)
      );
      camera.lookAt(target);
      camera.updateMatrixWorld();
    };
    updateCamera();

    scene.add(new THREE.AmbientLight(0xffffff, 0.76));
    const keyLight = new THREE.DirectionalLight(0xfff5dc, 1.02);
    keyLight.position.set(-6, 9, 5);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x64d9f2, 0.42);
    rimLight.position.set(7, 4, -6);
    scene.add(rimLight);

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    let needsRender = true;
    let labelsDirty = true;
    let isVisible = true;

    const markDirty = () => {
      needsRender = true;
      labelsDirty = true;
    };

    // Direct GPU-composited transform update for well pills — ZERO React re-renders, ZERO layout reflow!
    const projectWellLabelsNow = () => {
      const eng = engineRef.current;
      if (!eng || !showWellsRef.current) return;
      const heads = eng.wellHeads;
      for (let i = 0; i < heads.length; i++) {
        const wh = heads[i]!;
        const el = wellElRefs.current.get(wh.id);
        if (!el) continue;
        tmpProj.copy(wh.pos).project(camera);
        if (tmpProj.z > 1) {
          el.style.visibility = 'hidden';
          continue;
        }
        const x = (tmpProj.x * 0.5 + 0.5) * cachedW;
        const y = (-tmpProj.y * 0.5 + 0.5) * cachedH;
        el.style.visibility = 'visible';
        el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
      labelsDirty = false;
    };

    engineRef.current = {
      renderer,
      scene,
      camera,
      rootGroup,
      isMobileGPU,
      topMesh: null,
      sampler: null,
      wellHeads: [],
      particles: [],
      markDirty,
      projectWellLabelsNow,
      setDefaultRadius: (r: number) => {
        radius = r;
        targetRadius = r;
        updateCamera();
        markDirty();
      },
    };

    // Unified Pointer Engine: 1-finger / mouse orbit + 2-finger pinch-to-zoom + smooth damping
    const activePointers = new Map<number, { x: number; y: number }>();
    let lastPinchDist: number | null = null;
    let lastMidX: number | null = null;
    let lastMidY: number | null = null;
    let lastProbeAt = 0;

    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const W = 5.4;
    const D = 3.9;

    const getTwoPointerMetrics = () => {
      const pts = Array.from(activePointers.values());
      const p0 = pts[0]!;
      const p1 = pts[1]!;
      const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const midX = (p0.x + p1.x) * 0.5;
      const midY = (p0.y + p1.y) * 0.5;
      return { dist, midX, midY };
    };

    const onPointerDown = (e: PointerEvent) => {
      // Only handle primary mouse button or touch/pen
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      try {
        dom.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture is unsupported
      }
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      velTheta = 0;
      velPhi = 0;
      lastUserInteractionAt = performance.now();

      if (activePointers.size === 2) {
        const m = getTwoPointerMetrics();
        lastPinchDist = m.dist;
        lastMidX = m.midX;
        lastMidY = m.midY;
      } else {
        lastPinchDist = null;
        lastMidX = null;
        lastMidY = null;
      }
      markDirty();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (activePointers.has(e.pointerId)) {
        const prev = activePointers.get(e.pointerId)!;
        const dx = e.clientX - prev.x;
        const dy = e.clientY - prev.y;
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        lastUserInteractionAt = performance.now();

        if (activePointers.size === 1) {
          const sensX = e.pointerType === 'touch' ? 0.0095 : 0.008;
          const sensY = e.pointerType === 'touch' ? 0.008 : 0.007;
          const dTheta = -dx * sensX;
          const dPhi = -dy * sensY;
          theta += dTheta;
          phi = Math.max(0.24, Math.min(1.44, phi + dPhi));
          // Track inertia for silky touch release glide
          velTheta = velTheta * 0.45 + dTheta * 0.55;
          velPhi = velPhi * 0.45 + dPhi * 0.55;
          updateCamera();
          markDirty();
        } else if (activePointers.size >= 2) {
          const m = getTwoPointerMetrics();
          if (lastPinchDist !== null && lastPinchDist > 4 && m.dist > 4) {
            const scale = lastPinchDist / m.dist;
            targetRadius = Math.max(3.8, Math.min(14.5, targetRadius * scale));
            radius = targetRadius;
          }
          if (lastMidX !== null && lastMidY !== null) {
            theta -= (m.midX - lastMidX) * 0.0045;
            phi = Math.max(0.24, Math.min(1.44, phi - (m.midY - lastMidY) * 0.004));
          }
          lastPinchDist = m.dist;
          lastMidX = m.midX;
          lastMidY = m.midY;
          velTheta = 0;
          velPhi = 0;
          updateCamera();
          markDirty();
        }
        return;
      }

      // Desktop-only hover cell probe (throttled to ~12 Hz so mousemove never drops frames; disabled on touch)
      if (e.pointerType === 'touch' || !onProbeRef.current) return;
      const now = performance.now();
      if (now - lastProbeAt < 80) return;
      lastProbeAt = now;

      const eng = engineRef.current;
      if (!eng || !eng.topMesh || !eng.sampler) return;
      const rect = dom.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const firstHit = raycaster.intersectObject(eng.topMesh)[0];
      if (!firstHit) return;

      const pt = firstHit.point;
      const u = Math.max(0, Math.min(1, pt.x / W + 0.5));
      const v = Math.max(0, Math.min(1, pt.z / D + 0.5));
      const sampled = eng.sampler.sample(u, v, 0.15);
      const { liveGrid: lg, property: prop, sliceK: sk } = propContextRef.current;
      const gnx = lg?.grid_meta.nx || 48;
      const gny = lg?.grid_meta.ny || 36;
      const gnz = lg?.grid_meta.nz || 14;
      const iCell = Math.max(1, Math.min(gnx, Math.round(u * gnx)));
      const jCell = Math.max(1, Math.min(gny, Math.round(v * gny)));
      const kCell = Math.max(1, Math.min(gnz, Math.round((1 - sk * 0.5) * (gnz * 0.6))));
      const isReal = Boolean(lg?.grid_meta.nx);
      const valOut = isReal
        ? prop === 'pressure'
          ? Math.round(sampled.rawVal * 14.5038)
          : prop === 'permeability'
          ? Math.round(sampled.rawVal)
          : Number(sampled.rawVal.toFixed(2))
        : prop === 'porosity'
        ? Number((0.06 + sampled.val * 0.24).toFixed(2))
        : prop === 'permeability'
        ? Math.round(12 + sampled.val * 620)
        : prop === 'pressure'
        ? Math.round(2320 + sampled.val * 980)
        : Number((0.15 + sampled.val * 0.72).toFixed(2));
      const unit =
        prop === 'porosity' ? 'v/v' : prop === 'permeability' ? 'mD' : prop === 'pressure' ? 'psi' : 'frac';
      onProbeRef.current({
        i: iCell,
        j: jCell,
        k: kCell,
        value: valOut,
        unit,
        depthM: Math.round(eng.sampler.topDepthM + (1 - pt.y) * 90),
        sweptBy: u > 0.5 ? 'East injector' : 'West injector',
      });
    };

    const onPointerUpOrCancel = (e: PointerEvent) => {
      if (activePointers.has(e.pointerId)) {
        activePointers.delete(e.pointerId);
        try {
          if (dom.hasPointerCapture(e.pointerId)) dom.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      }
      if (activePointers.size < 2) {
        lastPinchDist = null;
        lastMidX = null;
        lastMidY = null;
      }
      if (activePointers.size === 1) {
        velTheta = 0;
        velPhi = 0;
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      targetRadius = Math.max(3.8, Math.min(14.5, targetRadius + e.deltaY * 0.005));
      lastUserInteractionAt = performance.now();
      markDirty();
    };

    // Prevent iOS Safari / Android Chrome native scroll & page-zoom inside the 3D canvas
    const onGestureStart = (e: Event) => e.preventDefault();
    const onTouchMove = (e: TouchEvent) => {
      if (e.cancelable) e.preventDefault();
    };

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUpOrCancel);
    dom.addEventListener('pointercancel', onPointerUpOrCancel);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('gesturestart', onGestureStart, { passive: false });
    dom.addEventListener('touchmove', onTouchMove, { passive: false });

    const ro = new ResizeObserver(() => {
      const nw = container.clientWidth || 640;
      const nh = container.clientHeight || 400;
      if (nw === cachedW && nh === cachedH) return;
      cachedW = nw;
      cachedH = nh;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh, false);
      markDirty();
    });
    ro.observe(container);

    // Pause GPU rendering whenever canvas is scrolled off-screen (critical on Mission Control mobile!)
    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              const vis = entries[0]?.isIntersecting ?? true;
              isVisible = vis;
              if (vis) markDirty();
            },
            { threshold: 0.02 }
          )
        : null;
    io?.observe(container);

    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      if (!isVisible || document.hidden) {
        lastTime = now;
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;

      let cameraMoved = false;

      // Smooth inertial glide after finger release
      if (activePointers.size === 0 && (Math.abs(velTheta) > 0.00015 || Math.abs(velPhi) > 0.00015)) {
        const decay = Math.pow(0.88, dt * 60);
        theta += velTheta * (dt * 60);
        phi = Math.max(0.24, Math.min(1.44, phi + velPhi * (dt * 60)));
        velTheta *= decay;
        velPhi *= decay;
        if (Math.abs(velTheta) <= 0.00015) velTheta = 0;
        if (Math.abs(velPhi) <= 0.00015) velPhi = 0;
        cameraMoved = true;
      }

      // Smooth wheel zoom interpolation
      if (Math.abs(targetRadius - radius) > 0.002) {
        const lerpAlpha = 1 - Math.pow(0.75, dt * 60);
        radius += (targetRadius - radius) * lerpAlpha;
        cameraMoved = true;
      }

      // Gentle autoRotate (pauses for 2.2s after user drags so it doesn't fight touch input)
      if (autoRotateRef.current && activePointers.size === 0 && now - lastUserInteractionAt > 2200) {
        theta += dt * 0.08;
        cameraMoved = true;
      }

      if (cameraMoved) {
        updateCamera();
        needsRender = true;
        labelsDirty = true;
      }

      const eng = engineRef.current;
      if (eng && showStreamlinesRef.current && eng.particles.length > 0) {
        for (let i = 0; i < eng.particles.length; i++) {
          const p = eng.particles[i]!;
          const t = (elapsed * p.speed + p.offset) % 1;
          p.mesh.position.copy(p.curve.getPoint(t));
        }
        needsRender = true;
      }

      if (needsRender) {
        renderer.render(scene, camera);
        needsRender = false;
      }

      if (labelsDirty && showWellsRef.current) {
        projectWellLabelsNow();
      }
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      io?.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUpOrCancel);
      dom.removeEventListener('pointercancel', onPointerUpOrCancel);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('gesturestart', onGestureStart);
      dom.removeEventListener('touchmove', onTouchMove);
      disposeGroupChildren(rootGroup);
      renderer.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update default radius only if `compact` prop changes
  useEffect(() => {
    engineRef.current?.setDefaultRadius(compact ? 7.6 : 8.2);
  }, [compact]);

  // 2) REBUILD ONLY SCENE GEOMETRY WHEN DATA / DISPLAY OPTIONS CHANGE (KEEPS WEBGL CONTEXT & CAMERA ANGLE!)
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;

    const { rootGroup, isMobileGPU } = eng;
    disposeGroupChildren(rootGroup);

    const sampler = buildGridSampler(liveGrid, property, timeFraction, isMobileGPU);
    eng.sampler = sampler;

    const W = 5.4;
    const D = 3.9;
    const H = 0.58 * (verticalExag / 2.4);
    const nx = Math.max(8, Math.round(sampler.nx * sliceI));
    const ny = Math.max(8, Math.round(sampler.ny * sliceJ));
    const nz = Math.max(2, Math.round(sampler.nz * sliceK));

    const maxU = Math.max(0.2, sliceI);
    const maxV = Math.max(0.2, sliceJ);
    const maxK = Math.max(0.2, sliceK);

    // Lightweight Lambert shading on mobile GPUs (3-4x faster fragment shader, identical matte geological look)
    const makeSurfaceMat = (roughness: number) =>
      isMobileGPU
        ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })
        : new THREE.MeshStandardMaterial({ vertexColors: true, roughness, metalness: 0.06, side: THREE.DoubleSide });

    // 1. Top Surface Mesh
    const topGeo = new THREE.BufferGeometry();
    const topPositions = new Float32Array((nx + 1) * (ny + 1) * 3);
    const topColors = new Float32Array((nx + 1) * (ny + 1) * 3);
    const topIndices: number[] = [];
    const gridLinesVerts: number[] = [];

    let ptr = 0;
    for (let j = 0; j <= ny; j++) {
      const v = (j / ny) * maxV;
      for (let i = 0; i <= nx; i++) {
        const u = (i / nx) * maxU;
        const { elev, val } = sampler.sample(u, v, 0.05);
        const x = (u - 0.5) * W;
        const z = (v - 0.5) * D;
        const y = elev * (verticalExag / 2.4);
        topPositions[ptr] = x;
        topPositions[ptr + 1] = y;
        topPositions[ptr + 2] = z;
        const [r, g, b] = evalColormap(property, val);
        topColors[ptr] = r;
        topColors[ptr + 1] = g;
        topColors[ptr + 2] = b;
        ptr += 3;
      }
    }

    const lineStride = isMobileGPU ? 3 : 2;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i;
        const b = a + 1;
        const c = a + (nx + 1);
        const d = c + 1;
        topIndices.push(a, c, b, b, c, d);

        if (i % lineStride === 0 || j % lineStride === 0) {
          const ax = topPositions[a * 3]!, ay = topPositions[a * 3 + 1]! + 0.004, az = topPositions[a * 3 + 2]!;
          const bx = topPositions[b * 3]!, by = topPositions[b * 3 + 1]! + 0.004, bz = topPositions[b * 3 + 2]!;
          const cx = topPositions[c * 3]!, cy = topPositions[c * 3 + 1]! + 0.004, cz = topPositions[c * 3 + 2]!;
          if (j % lineStride === 0) gridLinesVerts.push(ax, ay, az, bx, by, bz);
          if (i % lineStride === 0) gridLinesVerts.push(ax, ay, az, cx, cy, cz);
        }
      }
    }

    topGeo.setAttribute('position', new THREE.BufferAttribute(topPositions, 3));
    topGeo.setAttribute('color', new THREE.BufferAttribute(topColors, 3));
    topGeo.setIndex(topIndices);
    topGeo.computeVertexNormals();

    const topMesh = new THREE.Mesh(topGeo, makeSurfaceMat(0.62));
    eng.topMesh = topMesh;
    rootGroup.add(topMesh);

    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridLinesVerts, 3));
    rootGroup.add(new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0x050506, transparent: true, opacity: 0.22 })));

    // 2. Stratified Cutaway Side Walls (share single material for fewer WebGL shader switches)
    const sideMat = makeSurfaceMat(0.72);
    const buildSideWall = (samples: number, getUV: (s: number) => [number, number], flip = false) => {
      const pos = new Float32Array((nz + 1) * (samples + 1) * 3);
      const col = new Float32Array((nz + 1) * (samples + 1) * 3);
      const idx: number[] = [];
      let p = 0;
      for (let k = 0; k <= nz; k++) {
        const kf = (k / nz) * maxK;
        const strataShade = k % 2 === 0 ? 0.86 : 0.72;
        for (let s = 0; s <= samples; s++) {
          const [u, v] = getUV(s / samples);
          const { elev, val } = sampler.sample(u, v, kf);
          pos[p] = (u - 0.5) * W;
          pos[p + 1] = elev * (verticalExag / 2.4) - kf * H;
          pos[p + 2] = (v - 0.5) * D;
          const [r, g, b] = evalColormap(property, val);
          col[p] = r * strataShade;
          col[p + 1] = g * strataShade;
          col[p + 2] = b * strataShade;
          p += 3;
        }
      }
      for (let k = 0; k < nz; k++) {
        for (let s = 0; s < samples; s++) {
          const a = k * (samples + 1) + s;
          const b = a + 1;
          const c = a + (samples + 1);
          const d = c + 1;
          if (!flip) idx.push(a, c, b, b, c, d);
          else idx.push(a, b, c, b, d, c);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      rootGroup.add(new THREE.Mesh(g, sideMat));
    };

    buildSideWall(nx, (t) => [t * maxU, maxV], false);
    buildSideWall(nx, (t) => [t * maxU, 0], true);
    buildSideWall(ny, (t) => [maxU, t * maxV], true);
    buildSideWall(ny, (t) => [0, t * maxV], false);

    // 3. Structural Contour Footprint
    if (showFootprint) {
      const floorY = -H - 0.52;
      const ringSegments = isMobileGPU ? 36 : 64;
      [0.6, 1.0, 1.45, 1.95, 2.45].forEach((rad, ri) => {
        const pts: THREE.Vector3[] = [];
        for (let a = 0; a <= ringSegments; a++) {
          const ang = (a / ringSegments) * Math.PI * 2;
          pts.push(new THREE.Vector3(-0.2 + Math.cos(ang) * rad * 1.15, floorY, -0.05 + Math.sin(ang) * rad * 0.78));
        }
        rootGroup.add(
          new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(pts),
            new THREE.LineBasicMaterial({ color: isLightStage ? 0x009a44 : 0x3b9e6d, transparent: true, opacity: 0.34 - ri * 0.05 })
          )
        );
      });
    }

    // 4. Fault Planes — Phase 0.1 honesty: ONLY render faults if present in live deck FAULTS (or offline preview)
    const liveHasFaults = liveGrid ? Boolean(liveGrid.grid_meta.has_real_faults && (liveGrid.grid_meta.faults?.length ?? 0) > 0) : true;
    if (showFaults && liveHasFaults) {
      const realFaultList = liveGrid?.grid_meta.faults || [];
      const faultGeo = new THREE.PlaneGeometry(D * 0.96, H * 2.1);
      const addFaultPlane = (uCenter: number, tilt: number, opacity: number) => {
        const mesh = new THREE.Mesh(
          faultGeo,
          new THREE.MeshBasicMaterial({ color: 0xff7b72, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false })
        );
        mesh.position.set((uCenter - 0.5) * W, 0.05, 0);
        mesh.rotation.y = Math.PI / 2 + tilt;
        mesh.rotation.z = 0.14;
        rootGroup.add(mesh);
      };
      if (realFaultList.length > 0) {
        const count = Math.min(4, realFaultList.length);
        for (let fi = 0; fi < count; fi++) {
          const uPos = 0.22 + (0.56 * (fi + 0.5)) / count;
          addFaultPlane(uPos, -0.10 + fi * 0.04, 0.20);
        }
      } else {
        addFaultPlane(0.66, -0.14, 0.22);
        addFaultPlane(0.31, -0.08, 0.16);
      }
    }

    // 5. Wells — use REAL live backend wells when available!
    const wellsToDraw: { id: string; type: 'producer' | 'injector'; x: number; y: number }[] =
      liveGrid && liveGrid.wells && liveGrid.wells.length > 0
        ? liveGrid.wells.slice(0, 18).map((w) => ({
            id: w.name,
            type: w.type === 'INJECTOR' ? 'injector' : 'producer',
            x: (w.i + 0.5) / Math.max(1, liveGrid.grid_meta.nx),
            y: (w.j + 0.5) / Math.max(1, liveGrid.grid_meta.ny),
          }))
        : KESTREL_WELLS.map((w) => ({ id: w.id, type: w.type, x: w.x, y: w.y }));

    const wellHeads: WellHead3D[] = [];
    if (showWells) {
      const tubeSegs = isMobileGPU ? 10 : 16;
      const radSegs = isMobileGPU ? 6 : 8;
      const casingMat = new THREE.MeshBasicMaterial({ color: 0xf4f7fb });
      const prodMat = new THREE.MeshBasicMaterial({ color: isLightStage ? 0x009a44 : 0xf2e2aa });
      const injMat = new THREE.MeshBasicMaterial({ color: isLightStage ? 0x2d8fdd : 0x22d3ee });
      const headSphereNormal = new THREE.SphereGeometry(0.052, isMobileGPU ? 7 : 10, isMobileGPU ? 7 : 10);
      const headSphereSelected = new THREE.SphereGeometry(0.075, isMobileGPU ? 7 : 10, isMobileGPU ? 7 : 10);

      wellsToDraw.forEach((w) => {
        if (w.x > maxU + 0.02 || w.y > maxV + 0.02) return;
        const { elev } = sampler.sample(w.x, w.y, 0.05);
        const wx = (w.x - 0.5) * W;
        const wz = (w.y - 0.5) * D;
        const surfaceY = elev * (verticalExag / 2.4);
        const headPos = new THREE.Vector3(wx + (w.type === 'producer' ? -0.1 : 0.1), surfaceY + 1.05, wz);
        const midPos = new THREE.Vector3(wx + (w.type === 'producer' ? -0.04 : 0.04), surfaceY + 0.4, wz);
        const toePos = new THREE.Vector3(wx + 0.12, surfaceY - H * 0.62, wz + 0.08);

        const curve = new THREE.CatmullRomCurve3([headPos, midPos, toePos]);
        const isSelected = selectedWells.includes(w.id);
        const coreMat = w.type === 'producer' ? prodMat : injMat;

        rootGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, tubeSegs, isSelected ? 0.04 : 0.024, radSegs, false), casingMat));
        rootGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, tubeSegs, isSelected ? 0.024 : 0.015, radSegs, false), coreMat));

        const sphere = new THREE.Mesh(isSelected ? headSphereSelected : headSphereNormal, coreMat);
        sphere.position.copy(headPos);
        rootGroup.add(sphere);

        wellHeads.push({ id: w.id, type: w.type, pos: headPos.clone().add(new THREE.Vector3(0, 0.2, 0)) });
      });
    }

    // 6. Streamlines between injectors & producers
    const particlePoints: StreamlineParticle[] = [];
    if (showStreamlines) {
      const injectors = wellsToDraw.filter((w) => w.type === 'injector').slice(0, isMobileGPU ? 3 : 4);
      const producers = wellsToDraw.filter((w) => w.type === 'producer').slice(0, isMobileGPU ? 4 : 5);
      const dotGeo = new THREE.SphereGeometry(0.03, 6, 6);
      const streamMats = [0x22d3ee, 0xf2c94c, 0xff9b4a].map((hex) => ({
        line: new THREE.LineBasicMaterial({ color: hex, transparent: true, opacity: 0.7 }),
        dot: new THREE.MeshBasicMaterial({ color: hex }),
      }));
      let idx = 0;
      injectors.forEach((inj) => {
        producers.forEach((prod) => {
          const step = isMobileGPU ? 2 : 2;
          for (let s = -1; s <= 1; s += step) {
            const midU = (inj.x + prod.x) * 0.5 + s * 0.07;
            const midV = (inj.y + prod.y) * 0.5 - s * 0.06;
            const toVec = (u: number, v: number) => {
              const e = sampler.sample(u, v, 0.05).elev;
              return new THREE.Vector3((u - 0.5) * W, e * (verticalExag / 2.4) + 0.06, (v - 0.5) * D);
            };
            const curve = new THREE.CatmullRomCurve3([
              toVec(inj.x, inj.y),
              toVec((inj.x + midU) * 0.5, (inj.y + midV) * 0.5),
              toVec(midU, midV),
              toVec((midU + prod.x) * 0.5, (midV + prod.y) * 0.5),
              toVec(prod.x, prod.y),
            ]);
            const palette = streamMats[idx % 3]!;
            rootGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(isMobileGPU ? 14 : 24)), palette.line));
            const dot = new THREE.Mesh(dotGeo, palette.dot);
            rootGroup.add(dot);
            particlePoints.push({ mesh: dot, curve, offset: (idx * 0.17) % 1, speed: 0.14 + (idx % 3) * 0.04 });
            idx++;
          }
        });
      });
    }

    const cappedHeads = wellHeads.slice(0, 12);
    eng.wellHeads = cappedHeads;
    eng.particles = particlePoints;

    // Only update React well list if IDs or types actually changed
    setWellMetaList((prev) => {
      if (
        prev.length === cappedHeads.length &&
        prev.every((p, idx) => p.id === cappedHeads[idx]!.id && p.type === cappedHeads[idx]!.type)
      ) {
        return prev;
      }
      return cappedHeads.map((wh) => ({ id: wh.id, type: wh.type }));
    });

    eng.markDirty();
    // Project immediately once DOM refs settle
    requestAnimationFrame(() => eng.projectWellLabelsNow());
  }, [
    liveGrid,
    property,
    showFaults,
    showWells,
    showStreamlines,
    showFootprint,
    verticalExag,
    sliceI,
    sliceJ,
    sliceK,
    timeFraction,
    isLightStage,
    selectedWells,
  ]);

  // Project well labels right after React mounts/updates the label elements
  useEffect(() => {
    engineRef.current?.projectWellLabelsNow();
  }, [wellMetaList, showWells]);

  if (webglFailed) {
    return (
      <div className={`relative flex items-center justify-center overflow-hidden bg-stage ${className}`}>
        <div className="text-center text-xs text-slate px-4">
          3D Corner-Point Reservoir Block · {liveGrid ? `${liveGrid.grid_meta.nx}x${liveGrid.grid_meta.ny}x${liveGrid.grid_meta.nz}` : 'Corner-Point Preview'}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative w-full h-full overflow-hidden select-none touch-none ${className}`}
      style={{
        background: isLightStage
          ? 'radial-gradient(circle at 48% 46%, #EAF4EE 0%, #F7FBF8 72%)'
          : 'radial-gradient(circle at 46% 42%, var(--c-stage-glow-1) 0%, var(--c-stage-glow-2) 34%, var(--c-stage) 76%)',
      }}
    >
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing touch-none" />
      {showWells &&
        wellMetaList.map((wl) => {
          const active = selectedWells.includes(wl.id);
          return (
            <button
              key={wl.id}
              ref={(el) => {
                if (el) wellElRefs.current.set(wl.id, el);
                else wellElRefs.current.delete(wl.id);
              }}
              type="button"
              onClick={() => toggleWell(wl.id)}
              style={{ left: 0, top: 0, visibility: 'hidden', willChange: 'transform' }}
              className={`absolute z-10 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                active
                  ? 'bg-flow text-on-flow ring-2 ring-gold'
                  : wl.type === 'producer'
                  ? isLightStage
                    ? 'bg-white/90 text-[#00562C] border border-[#009A44]/40'
                    : 'bg-[#0C0C0F]/85 text-[#F8EFD2] border border-[#F2E2AA]/35'
                  : isLightStage
                  ? 'bg-white/90 text-[#1A65A3] border border-[#2D8FDD]/40'
                  : 'bg-[#0C0C0F]/85 text-[#22D3EE] border border-[#22D3EE]/35'
              }`}
            >
              {wl.id}
            </button>
          );
        })}
    </div>
  );
}
