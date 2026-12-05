"use client"

import { useEffect, useRef, useState } from "react"
import * as THREE from "three"
import { Canvas, useThree } from "@react-three/fiber"
import {
  OrbitControls,
  Html,
} from "@react-three/drei"
import type { OrbitControls as OrbitControlsInstance } from "three-stdlib"
import {
  Box,
  Droplets,
  Flame,
  Play,
  Pause,
  SlidersHorizontal,
  RotateCcw,
  Camera as CameraIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"

type Property = "Water Saturation" | "Pressure" | "Permeability" | "Porosity"

const DIM = 16
const CELL_SIZE = 1

// ---- Viridis colormap (scientific, replaces the jet-like map) ----
const VIRIDIS: [number, number, number][] = [
  [0.267004, 0.004874, 0.329415],
  [0.282623, 0.140926, 0.457517],
  [0.253935, 0.265254, 0.529983],
  [0.206756, 0.371758, 0.553097],
  [0.163625, 0.471203, 0.558139],
  [0.133292, 0.566874, 0.552151],
  [0.127568, 0.655252, 0.531887],
  [0.165164, 0.731253, 0.493488],
  [0.252494, 0.793947, 0.436783],
  [0.381886, 0.841819, 0.362979],
  [0.548516, 0.873719, 0.265305],
  [0.732767, 0.887199, 0.157993],
  [0.897079, 0.882224, 0.053762],
  [0.993248, 0.906157, 0.143936],
]
function colorMap(value: number): [number, number, number] {
  const v = Math.max(0, Math.min(1, value))
  const idx = v * (VIRIDIS.length - 1)
  const i = Math.floor(idx)
  const f = idx - i
  const a = VIRIDIS[Math.min(i, VIRIDIS.length - 1)]
  const b = VIRIDIS[Math.min(i + 1, VIRIDIS.length - 1)]
  return [
    a[0] + (b[0] - a[0]) * f,
    a[1] + (b[1] - a[1]) * f,
    a[2] + (b[2] - a[2]) * f,
  ]
}

function propertyRange(p: Property): { min: number; max: number; unit: string } {
  switch (p) {
    case "Water Saturation":
      return { min: 0, max: 1, unit: "Sw" }
    case "Pressure":
      return { min: 1000, max: 6000, unit: "psia" }
    case "Permeability":
      return { min: 0.1, max: 1000, unit: "mD" }
    case "Porosity":
      return { min: 0, max: 0.4, unit: "fraction" }
  }
}

const WELLS: Array<{
  label: string
  pos: [number, number, number]
  color: string
}> = [
  { label: "P-1", pos: [-4, 0, 3], color: "#38BDF8" },
  { label: "P-2", pos: [3, 0, -4], color: "#10B981" },
  { label: "I-1", pos: [5, 0, 2], color: "#F59E0B" },
]

// Camera preset targets
const PRESET_TARGETS: Record<
  "ISO" | "Top" | "X-Section",
  { position: [number, number, number]; target: [number, number, number] }
> = {
  ISO: { position: [24, 18, 26], target: [0, 0, 0] },
  Top: { position: [0, 34, 0.01], target: [0, 0, 0] },
  "X-Section": { position: [0, 6, 28], target: [0, 0, 0] },
}

function CameraController({
  preset,
  controlsRef,
}: {
  preset: "ISO" | "Top" | "X-Section"
  controlsRef: React.RefObject<OrbitControlsInstance | null>
}) {
  const { camera } = useThree()
  useEffect(() => {
    const cfg = PRESET_TARGETS[preset]
    camera.position.set(...cfg.position)
    if (controlsRef.current) {
      controlsRef.current.target.set(...cfg.target)
      controlsRef.current.update()
    } else {
      camera.lookAt(...cfg.target)
    }
  }, [preset, camera, controlsRef])
  return null
}

// Shared geometry/material so they are stable across renders.
const GRID_GEOMETRY = new THREE.BoxGeometry(
  CELL_SIZE * 0.85,
  CELL_SIZE * 0.85,
  CELL_SIZE * 0.85,
)
const GRID_MATERIAL = new THREE.MeshStandardMaterial({
  roughness: 0.45,
  metalness: 0.1,
})

function ReservoirGrid({
  property,
  kIndex,
  rotating,
}: {
  property: Property
  kIndex: number
  rotating: boolean
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const count = DIM * DIM * DIM
  const rotationRef = useRef(0)
  const dummy = new THREE.Object3D()
  const propertyRef = useRef(property)
  const kIndexRef = useRef(kIndex)
  const rotatingRef = useRef(rotating)
  propertyRef.current = property
  kIndexRef.current = kIndex
  rotatingRef.current = rotating

  const { min, max } = propertyRange(property)
  const range = max - min || 1

  // Build per-instance colors & matrices when property or kIndex changes.
  // InstancedMesh.setColorAt is the proper API for per-instance colors.
  useEffect(() => {
    const mesh = meshRef.current
    if (!mesh) return

    const color = new THREE.Color()
    for (let i = 0; i < DIM; i++) {
      for (let j = 0; j < DIM; j++) {
        for (let k = 0; k < DIM; k++) {
          const idx = (i * DIM + j) * DIM + k
          const x = (i - DIM / 2) * CELL_SIZE
          const y = (j - DIM / 2) * CELL_SIZE
          const z = (k - DIM / 2) * CELL_SIZE

          const porosity =
            0.2 +
            0.15 * Math.sin(x * 0.3) * Math.cos(y * 0.3) +
            0.1 * Math.sin(z * 0.2)
          const pressure = 2000 + 1000 * Math.sin(x * 0.2) * Math.cos(z * 0.2)
          const permeability =
            100 * (1 + 0.5 * Math.sin(x * 0.4) * Math.cos(y * 0.4))
          const waterSat = 0.2 + 0.3 * Math.cos(x * 0.3 + z * 0.3)

          let raw = 0
          switch (propertyRef.current) {
            case "Porosity":
              raw = porosity
              break
            case "Pressure":
              raw = (pressure - 1000) / 5000
              break
            case "Permeability":
              raw = Math.min(1, Math.log10(permeability) / 3)
              break
            case "Water Saturation":
              raw = waterSat
              break
          }
          const v = Math.max(0, Math.min(1, (raw - min) / range))
          const [r, g, b] = colorMap(v)
          color.setRGB(r, g, b)
          mesh.setColorAt(idx, color)

          const visible = k <= kIndexRef.current
          dummy.scale.set(visible ? 1 : 0, visible ? 1 : 0, visible ? 1 : 0)
          dummy.position.set(
            visible ? x : 0,
            visible ? y : 0,
            visible ? z : 0,
          )
          dummy.updateMatrix()
          mesh.setMatrixAt(idx, dummy.matrix)
        }
      }
    }

    mesh.instanceMatrix.needsUpdate = true
    ;(mesh as any).instanceColor.needsUpdate = true
  }, [property, kIndex, min, max])

  // Animation: slow rotation + color pulse
  useEffect(() => {
    let raf: number
    const loop = () => {
      const mesh = meshRef.current
      if (!mesh) return
      if (rotatingRef.current) {
        rotationRef.current += 0.002
        mesh.rotation.y = rotationRef.current
        mesh.rotation.x = Math.sin(rotationRef.current * 0.5) * 0.1
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <instancedMesh
      ref={meshRef}
      args={[GRID_GEOMETRY, GRID_MATERIAL, count]}
      castShadow
      receiveShadow
    />
  )
}

// 3D wellbore pipes (P-1, P-2, I-1) with floating labels.
// NOTE: never conditionally unmount <Html> (drei renders it as a React portal);
// React 19 concurrent rendering rejects synchronously unmounting a root mid-render.
// Always keep Html in the tree and toggle visibility via CSS `display` instead.
function WellTrajectories({ visible }: { visible: boolean }) {
  return (
    <group>
      {WELLS.map((well) => (
        <group key={well.label} position={[well.pos[0], 0, well.pos[2]]}>
          {/* Vertical wellbore pipe penetrating the reservoir */}
          <mesh position={[0, 1.5, 0]}>
            <cylinderGeometry args={[0.18, 0.18, 17, 16]} />
            <meshStandardMaterial
              color={well.color}
              emissive={well.color}
              emissiveIntensity={0.35}
              roughness={0.3}
              metalness={0.6}
            />
          </mesh>
          {/* Wellhead collar */}
          <mesh position={[0, 10, 0]}>
            <cylinderGeometry args={[0.35, 0.35, 0.4, 16]} />
            <meshStandardMaterial color={well.color} />
          </mesh>
          <Html
            position={[0, 11.2, 0]}
            center
            zIndexRange={[10, 0]}
            style={{
              pointerEvents: "none",
              whiteSpace: "nowrap",
              padding: "2px 6px",
              borderRadius: 4,
              fontSize: "10px",
              fontWeight: 700,
              fontFamily: "var(--font-jetbrains-mono), monospace",
              color: well.color,
              background: "rgba(7, 11, 18, 0.88)",
              border: "1px solid rgba(148, 163, 184, 0.22)",
              display: visible ? undefined : "none",
            }}
          >
            {well.label}
          </Html>
        </group>
      ))}
    </group>
  )
}

// Pause icon (lucide-react does not export one).
function PauseIcon({
  className,
}: {
  className?: string
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <rect x={6} y={4} width={4} height={16} />
      <rect x={14} y={4} width={4} height={16} />
    </svg>
  )
}

export function Reservoir3DView({
  studyId,
}: {
  studyId?: string | null
} = {}) {
  const [property, setProperty] = useState<Property>("Water Saturation")
  const [kIndex, setKIndex] = useState(12)
  const [rotating, setRotating] = useState(true)
  const [cameraPreset, setCameraPreset] = useState<"ISO" | "Top" | "X-Section">(
    "ISO",
  )
  const [wellTrajectory, setWellTrajectory] = useState(true)
  const controlsRef = useRef<OrbitControlsInstance | null>(null)

  const { min, max, unit } = propertyRange(property)

  return (
    <div className="relative h-full w-full bg-canvas overflow-hidden">
      <Canvas
        camera={{ position: [24, 18, 26], fov: 50 }}
        gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true }}
        shadows
        className="absolute inset-0 w-full h-full"
      >
        <OrbitControls
          ref={controlsRef}
          makeDefault
          enableDamping
          dampingFactor={0.05}
        />
        <CameraController preset={cameraPreset} controlsRef={controlsRef} />
        <ambientLight intensity={0.6} />
        <directionalLight position={[12, 24, 14]} intensity={0.9} castShadow />
        <ReservoirGrid property={property} kIndex={kIndex} rotating={rotating} />
        <WellTrajectories visible={wellTrajectory} />
      </Canvas>

      {/* ===== TOP-LEFT GLASSMORPHIC HUD: property pills + camera presets ===== */}
      <div className="absolute top-3 left-3 z-20 flex flex-col gap-1.5">
        <div className="glass rounded-lg px-2.5 py-2 shadow-xl shadow-black/40 w-60">
          <div className="flex items-center justify-between mb-1.5">
            <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-300">
              <SlidersHorizontal className="h-3 w-3 text-accent-cyan" />
              3D Corner-Point Grid
            </span>
            <span className="text-[9px] font-mono text-emerald-400">
              {studyId ? studyId.toUpperCase().slice(0, 8) : "SPE9 PREVIEW"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1">
            {(["Water Saturation", "Pressure", "Permeability", "Porosity"] as Property[]).map(
              (p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setProperty(p)}
                  className={cn(
                    "text-[10px] px-2 py-1 rounded font-medium transition-colors text-left truncate border",
                    property === p
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-panel/70 text-slate-300 border-glass-border hover:bg-accent",
                  )}
                >
                  {p === "Water Saturation" ? "Water Sat (Sw)" : p}
                </button>
              ),
            )}
          </div>
          <div className="flex items-center justify-between gap-1 mt-1.5 pt-1.5 border-t border-glass-border">
            <button
              type="button"
              onClick={() => setWellTrajectory((v) => !v)}
              className={cn(
                "text-[10px] px-2 py-0.5 rounded font-mono flex items-center gap-1 border transition-colors",
                wellTrajectory
                  ? "bg-sky-500/15 text-sky-300 border-sky-400/30"
                  : "bg-panel/60 text-slate-400 border-glass-border",
              )}
            >
              <RotateCcw className="h-2.5 w-2.5" />
              Wells
            </button>
            <div className="flex gap-0.5">
              {(["ISO", "Top", "X-Section"] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setCameraPreset(preset)}
                  className={cn(
                    "text-[10px] px-1.5 py-0.5 rounded font-mono border transition-colors",
                    cameraPreset === preset
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-panel/60 text-slate-300 border-glass-border hover:bg-accent",
                  )}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ===== BOTTOM HUD: compact play/pause timestep scrubber + K-layer slice ===== */}
      <div className="absolute bottom-3 left-3 right-16 z-20">
        <div className="glass rounded-lg px-3 py-1.5 shadow-xl shadow-black/40 flex items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setRotating((r) => !r)}
            aria-label={rotating ? "Pause rotation" : "Play rotation"}
            className="h-7 w-7 p-0 text-slate-200 hover:bg-accent shrink-0"
          >
            {rotating ? <PauseIcon className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </Button>
          <div className="flex items-center gap-2 shrink-0">
            <CameraIcon className="h-3 w-3 text-accent-cyan" />
            <span className="text-[10px] font-mono text-slate-300">K-Layer</span>
            <span className="text-[11px] font-mono font-semibold text-accent-cyan tabular-nums">
              {kIndex + 1}/{DIM}
            </span>
          </div>
          <input
            type="range"
            min="0"
            max={DIM - 1}
            value={kIndex}
            onChange={(e) => setKIndex(Number(e.target.value))}
            aria-label="K-layer slice"
            className="flex-1 h-1.5 bg-slate-700/70 rounded-lg appearance-none cursor-pointer accent-sky-400"
          />
          <div className="hidden sm:flex items-center gap-2 text-[10px] font-mono text-slate-400 shrink-0 tabular-nums">
            <Droplets className="h-3 w-3 text-accent-cyan" />
            <span>{DIM * DIM * (kIndex + 1)} cells</span>
            <span className="text-slate-600">•</span>
            <Flame className="h-3 w-3 text-amber-400" />
            <span>{property}</span>
          </div>
        </div>
      </div>

      {/* ===== RIGHT HUD: vertical Viridis colorbar legend ===== */}
      <div className="absolute top-3 right-3 bottom-3 z-20 flex flex-col items-end justify-center gap-1 pointer-events-none">
        <div className="glass rounded-lg px-2 py-2.5 flex flex-col items-center gap-1.5">
          <span className="text-[9px] font-mono font-bold text-slate-300 uppercase">
            {unit}
          </span>
          <span className="text-[9px] font-mono text-slate-200 tabular-nums">
            {max.toLocaleString()}
          </span>
          <div
            className="w-2.5 h-32 rounded-sm border border-white/15"
            style={{
              background:
                "linear-gradient(to bottom, #fde725, #5ec962, #21918c, #3b528b, #440154)",
            }}
          />
          <span className="text-[9px] font-mono text-slate-400 tabular-nums">
            {min.toLocaleString()}
          </span>
        </div>
      </div>
    </div>
  )
}
