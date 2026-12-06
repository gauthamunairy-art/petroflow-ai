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
function buildGridSampler(liveGrid: GridPayload | null | undefined, prop: GridProperty, timeFrac: number) {
  if (!liveGrid || !liveGrid.grid_meta || !liveGrid.grid_meta.nx) {
    return {
      nx: 40,
      ny: 30,
      nz: 10,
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
  const topMin = topSurf.length ? Math.min(...topSurf) : meta.top_depth_m;
  const topMax = topSurf.length ? Math.max(...topSurf) : meta.top_depth_m + 50;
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
    aMin = Math.min(...arr);
    aMax = Math.max(...arr);
    if (Math.abs(aMax - aMin) < 1e-6) {
      aMin = 0;
      aMax = Math.max(1, aMax * 1.2);
    }
  }

  return {
    nx: Math.min(48, Math.max(10, gnx)),
    ny: Math.min(36, Math.max(10, gny)),
    nz: Math.min(14, Math.max(3, gnz)),
    topDepthM: meta.top_depth_m || 2100,
    sample: (u: number, v: number, kNorm: number) => {
      const ix = Math.min(gnx - 1, Math.max(0, Math.floor(u * (gnx - 1))));
      const iy = Math.min(gny - 1, Math.max(0, Math.floor(v * (gny - 1))));
      const iz = Math.min(gnz - 1, Math.max(0, Math.floor(kNorm * (gnz - 1))));
      const idx2d = iy * gnx + ix;
      const idx3d = iz * gnx * gny + iy * gnx + ix;

      // Invert depth so shallower structure rises upward as anticline/crest
      const zDepth = topSurf[idx2d] ?? meta.top_depth_m;
      const elev = 0.65 * (1 - (zDepth - topMin) / topSpan);

      const raw = arr[idx3d] ?? arr[idx2d] ?? 0.2;
      const norm = (raw - aMin) / Math.max(1e-6, aMax - aMin);
      return { elev, val: Math.max(0, Math.min(1, norm)), rawVal: raw };
    },
  };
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
  const [wellLabels, setWellLabels] = useState<{ id: string; x: number; y: number; type: 'producer' | 'injector' }[]>([]);

  const isLightStage = stageMode === 'theme-adaptive' && theme === 'light';

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = container.clientWidth || 640;
    const height = container.clientHeight || 400;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);

    let theta = -0.68;
    let phi = 0.96;
    let radius = compact ? 7.6 : 8.2;
    const target = new THREE.Vector3(0, -0.15, 0);

    const updateCamera = () => {
      camera.position.set(
        target.x + radius * Math.sin(phi) * Math.sin(theta),
        target.y + radius * Math.cos(phi),
        target.z + radius * Math.sin(phi) * Math.cos(theta)
      );
      camera.lookAt(target);
    };
    updateCamera();

    scene.add(new THREE.AmbientLight(0xffffff, 0.72));
    const keyLight = new THREE.DirectionalLight(0xfff5dc, 1.05);
    keyLight.position.set(-6, 9, 5);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x64d9f2, 0.42);
    rimLight.position.set(7, 4, -6);
    scene.add(rimLight);

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    const sampler = buildGridSampler(liveGrid, property, timeFraction);

    const W = 5.4;
    const D = 3.9;
    const H = 0.58 * (verticalExag / 2.4);
    const nx = Math.max(8, Math.round(sampler.nx * sliceI));
    const ny = Math.max(8, Math.round(sampler.ny * sliceJ));
    const nz = Math.max(2, Math.round(sampler.nz * sliceK));

    const maxU = Math.max(0.2, sliceI);
    const maxV = Math.max(0.2, sliceJ);
    const maxK = Math.max(0.2, sliceK);

    // 1. Top Surface Mesh
    const topGeo = new THREE.BufferGeometry();
    const topPositions: number[] = [];
    const topColors: number[] = [];
    const topIndices: number[] = [];
    const gridLinesVerts: number[] = [];

    for (let j = 0; j <= ny; j++) {
      const v = (j / ny) * maxV;
      for (let i = 0; i <= nx; i++) {
        const u = (i / nx) * maxU;
        const { elev, val } = sampler.sample(u, v, 0.05);
        const x = (u - 0.5) * W;
        const z = (v - 0.5) * D;
        const y = elev * (verticalExag / 2.4);
        topPositions.push(x, y, z);
        const [r, g, b] = evalColormap(property, val);
        topColors.push(r, g, b);
      }
    }

    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i;
        const b = a + 1;
        const c = a + (nx + 1);
        const d = c + 1;
        topIndices.push(a, c, b, b, c, d);

        if (i % 2 === 0 || j % 2 === 0) {
          const ax = topPositions[a * 3]!, ay = topPositions[a * 3 + 1]! + 0.004, az = topPositions[a * 3 + 2]!;
          const bx = topPositions[b * 3]!, by = topPositions[b * 3 + 1]! + 0.004, bz = topPositions[b * 3 + 2]!;
          const cx = topPositions[c * 3]!, cy = topPositions[c * 3 + 1]! + 0.004, cz = topPositions[c * 3 + 2]!;
          if (j % 2 === 0) gridLinesVerts.push(ax, ay, az, bx, by, bz);
          if (i % 2 === 0) gridLinesVerts.push(ax, ay, az, cx, cy, cz);
        }
      }
    }

    topGeo.setAttribute('position', new THREE.Float32BufferAttribute(topPositions, 3));
    topGeo.setAttribute('color', new THREE.Float32BufferAttribute(topColors, 3));
    topGeo.setIndex(topIndices);
    topGeo.computeVertexNormals();

    const topMesh = new THREE.Mesh(
      topGeo,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.06, side: THREE.DoubleSide })
    );
    rootGroup.add(topMesh);

    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridLinesVerts, 3));
    rootGroup.add(new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0x050506, transparent: true, opacity: 0.22 })));

    // 2. Stratified Cutaway Side Walls
    const buildSideWall = (samples: number, getUV: (s: number) => [number, number], flip = false) => {
      const pos: number[] = [];
      const col: number[] = [];
      const idx: number[] = [];
      for (let k = 0; k <= nz; k++) {
        const kf = (k / nz) * maxK;
        for (let s = 0; s <= samples; s++) {
          const [u, v] = getUV(s / samples);
          const { elev, val } = sampler.sample(u, v, kf);
          const x = (u - 0.5) * W;
          const z = (v - 0.5) * D;
          const y = elev * (verticalExag / 2.4) - kf * H;
          pos.push(x, y, z);
          const [r, g, b] = evalColormap(property, val);
          const strataShade = k % 2 === 0 ? 0.86 : 0.72;
          col.push(r * strataShade, g * strataShade, b * strataShade);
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
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      rootGroup.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, side: THREE.DoubleSide })));
    };

    buildSideWall(nx, (t) => [t * maxU, maxV], false);
    buildSideWall(nx, (t) => [t * maxU, 0], true);
    buildSideWall(ny, (t) => [maxU, t * maxV], true);
    buildSideWall(ny, (t) => [0, t * maxV], false);

    // 3. Structural Contour Footprint
    if (showFootprint) {
      const floorY = -H - 0.52;
      [0.6, 1.0, 1.45, 1.95, 2.45].forEach((rad, ri) => {
        const pts: THREE.Vector3[] = [];
        for (let a = 0; a <= 64; a++) {
          const ang = (a / 64) * Math.PI * 2;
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

    // 4. Translucent Coral Fault Planes
    if (showFaults) {
      const addFaultPlane = (uCenter: number, tilt: number, opacity: number) => {
        const mesh = new THREE.Mesh(
          new THREE.PlaneGeometry(D * 0.96, H * 2.1),
          new THREE.MeshBasicMaterial({ color: 0xff7b72, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false })
        );
        mesh.position.set((uCenter - 0.5) * W, 0.05, 0);
        mesh.rotation.y = Math.PI / 2 + tilt;
        mesh.rotation.z = 0.14;
        rootGroup.add(mesh);
      };
      addFaultPlane(0.66, -0.14, 0.22);
      addFaultPlane(0.31, -0.08, 0.16);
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

    const wellHeads: { id: string; type: 'producer' | 'injector'; pos: THREE.Vector3 }[] = [];
    if (showWells) {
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

        rootGroup.add(
          new THREE.Mesh(
            new THREE.TubeGeometry(curve, 16, isSelected ? 0.04 : 0.024, 8, false),
            new THREE.MeshBasicMaterial({ color: 0xf4f7fb })
          )
        );
        const coreColor =
          w.type === 'producer'
            ? isLightStage
              ? 0x009a44
              : 0xf2e2aa
            : isLightStage
            ? 0x2d8fdd
            : 0x22d3ee;
        rootGroup.add(
          new THREE.Mesh(
            new THREE.TubeGeometry(curve, 16, isSelected ? 0.024 : 0.015, 8, false),
            new THREE.MeshBasicMaterial({ color: coreColor })
          )
        );
        const sphere = new THREE.Mesh(
          new THREE.SphereGeometry(isSelected ? 0.075 : 0.052, 10, 10),
          new THREE.MeshBasicMaterial({ color: coreColor })
        );
        sphere.position.copy(headPos);
        rootGroup.add(sphere);

        wellHeads.push({ id: w.id, type: w.type, pos: headPos.clone().add(new THREE.Vector3(0, 0.2, 0)) });
      });
    }

    // 6. Streamlines between injectors & producers
    const particlePoints: { mesh: THREE.Mesh; curve: THREE.CatmullRomCurve3; offset: number; speed: number }[] = [];
    if (showStreamlines) {
      const injectors = wellsToDraw.filter((w) => w.type === 'injector').slice(0, 4);
      const producers = wellsToDraw.filter((w) => w.type === 'producer').slice(0, 5);
      let idx = 0;
      injectors.forEach((inj) => {
        producers.forEach((prod) => {
          for (let s = -1; s <= 1; s += 2) {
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
            const colHex = idx % 3 === 0 ? 0x22d3ee : idx % 3 === 1 ? 0xf2c94c : 0xff9b4a;
            rootGroup.add(
              new THREE.Line(
                new THREE.BufferGeometry().setFromPoints(curve.getPoints(24)),
                new THREE.LineBasicMaterial({ color: colHex, transparent: true, opacity: 0.7 })
              )
            );
            const dot = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 8), new THREE.MeshBasicMaterial({ color: colHex }));
            rootGroup.add(dot);
            particlePoints.push({ mesh: dot, curve, offset: (idx * 0.17) % 1, speed: 0.14 + (idx % 3) * 0.04 });
            idx++;
          }
        });
      });
    }

    // Orbit, zoom, hover cell probe
    let dragging = false;
    let prevX = 0;
    let prevY = 0;
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      prevX = e.clientX;
      prevY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (dragging) {
        theta -= (e.clientX - prevX) * 0.008;
        phi = Math.max(0.28, Math.min(1.42, phi - (e.clientY - prevY) * 0.007));
        prevX = e.clientX;
        prevY = e.clientY;
        updateCamera();
      } else if (onProbe) {
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const firstHit = raycaster.intersectObject(topMesh)[0];
        if (firstHit) {
          const pt = firstHit.point;
          const u = Math.max(0, Math.min(1, pt.x / W + 0.5));
          const v = Math.max(0, Math.min(1, pt.z / D + 0.5));
          const sampled = sampler.sample(u, v, 0.15);
          const gnx = liveGrid?.grid_meta.nx || 48;
          const gny = liveGrid?.grid_meta.ny || 36;
          const gnz = liveGrid?.grid_meta.nz || 14;
          const iCell = Math.max(1, Math.min(gnx, Math.round(u * gnx)));
          const jCell = Math.max(1, Math.min(gny, Math.round(v * gny)));
          const kCell = Math.max(1, Math.min(gnz, Math.round((1 - sliceK * 0.5) * (gnz * 0.6))));
          const isReal = Boolean(liveGrid?.grid_meta.nx);
          const valOut = isReal
            ? property === 'pressure'
              ? Math.round(sampled.rawVal * 14.5038)
              : property === 'permeability'
              ? Math.round(sampled.rawVal)
              : Number(sampled.rawVal.toFixed(2))
            : property === 'porosity'
            ? Number((0.06 + sampled.val * 0.24).toFixed(2))
            : property === 'permeability'
            ? Math.round(12 + sampled.val * 620)
            : property === 'pressure'
            ? Math.round(2320 + sampled.val * 980)
            : Number((0.15 + sampled.val * 0.72).toFixed(2));
          const unit =
            property === 'porosity' ? 'v/v' : property === 'permeability' ? 'mD' : property === 'pressure' ? 'psi' : 'frac';
          onProbe({
            i: iCell,
            j: jCell,
            k: kCell,
            value: valOut,
            unit,
            depthM: Math.round(sampler.topDepthM + (1 - pt.y) * 90),
            sweptBy: u > 0.5 ? 'East injector' : 'West injector',
          });
        }
      }
    };
    const onPointerUp = () => {
      dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      radius = Math.max(4.6, Math.min(13.5, radius + e.deltaY * 0.005));
      updateCamera();
    };

    const dom = renderer.domElement;
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    const ro = new ResizeObserver(() => {
      const nw = container.clientWidth || 640;
      const nh = container.clientHeight || 400;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    });
    ro.observe(container);

    let rafId = 0;
    let frame = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = clock.getDelta();
      const elapsed = clock.getElapsedTime();
      if (autoRotate && !dragging) {
        theta += dt * 0.08;
        updateCamera();
      }
      particlePoints.forEach((p) => {
        const t = (elapsed * p.speed + p.offset) % 1;
        p.mesh.position.copy(p.curve.getPoint(t));
      });
      renderer.render(scene, camera);

      frame++;
      if (showWells && (frame % 6 === 1 || dragging)) {
        const w = container.clientWidth || 640;
        const h = container.clientHeight || 400;
        setWellLabels(
          wellHeads.slice(0, 12).map((wh) => {
            const proj = wh.pos.clone().project(camera);
            return {
              id: wh.id,
              type: wh.type,
              x: (proj.x * 0.5 + 0.5) * w,
              y: (-proj.y * 0.5 + 0.5) * h,
            };
          })
        );
      }
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      renderer.dispose();
    };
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
    autoRotate,
    compact,
    isLightStage,
    selectedWells,
    onProbe,
  ]);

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
      className={`relative w-full h-full overflow-hidden select-none ${className}`}
      style={{
        background: isLightStage
          ? 'radial-gradient(circle at 48% 46%, #EAF4EE 0%, #F7FBF8 72%)'
          : 'radial-gradient(circle at 46% 42%, var(--c-stage-glow-1) 0%, var(--c-stage-glow-2) 34%, var(--c-stage) 76%)',
      }}
    >
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
      {showWells &&
        wellLabels.map((wl) => {
          const active = selectedWells.includes(wl.id);
          return (
            <button
              key={wl.id}
              type="button"
              onClick={() => toggleWell(wl.id)}
              style={{ left: wl.x, top: wl.y, transform: 'translate(-50%, -100%)' }}
              className={`absolute z-10 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold transition-all ${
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
