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
  color: number
}> = [
  { label: "P-1", pos: [-8, 0, 6], color: 0x38bdf8 },
  { label: "P-2", pos: [4, 0, -6], color: 0x10b981 },
  { label: "I-1", pos: [10, 0, 2], color: 0xf59e0b },
]

// Camera preset targets
const PRESET_TARGETS: Record<string, { position: [number, number, number]; target: [number, number, number] }> = {
  ISO: { position: [28, 22, 32], target: [0, 0, 0] },
  Top: { position: [0, 40, 0], target: [0, 0, 0] },
  "X-Section": { position: [0, 22, 32], target: [0, 0, 0] },
}

// Shared geometry/material so they are stable across renders.
const GRID_GEOMETRY = new THREE.BoxGeometry(
  CELL_SIZE * 0.85,
  CELL_SIZE * 0.85,
  CELL_SIZE * 0.85,
)
const GRID_MATERIAL = new THREE.MeshPhongMaterial({
  vertexColors: true,
  shininess: 30,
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

// Thin cylindrical wellbore trajectories with floating labels.
function WellTrajectories({ visible }: { visible: boolean }) {
  if (!visible) return null
  const curve = new THREE.CatmullRomCurve3(
    WELLS.map((w) => new THREE.Vector3(...w.pos)),
  )
  const points = curve.getPoints(60)
  const positions = new Float32Array(points.flatMap((p) => [p.x, p.y, p.z]))

  return (
    <group>
      <line>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        </bufferGeometry>
        <lineBasicMaterial color={0x38bdf8} linewidth={2} />
      </line>
      {WELLS.map((well) => (
        <Html
          key={well.label}
          className="text-[10px] font-bold font-mono text-primary drop-shadow-black"
          style={{
            transform: "translate(-50%, -100%)",
            whiteSpace: "nowrap",
            padding: "2px 6px",
            borderRadius: 4,
            background: "rgba(7, 11, 18, 0.85)",
            border: "1px solid rgba(148, 163, 184, 0.14)",
          }}
        >
          {well.label}
        </Html>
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
  const [property, setProperty] = useState<Property>("Porosity")
  const [kIndex, setKIndex] = useState(7)
  const [rotating, setRotating] = useState(true)
  const [cameraPreset, setCameraPreset] = useState<"ISO" | "Top" | "X-Section">(
    "ISO",
  )
  const [wellTrajectory, setWellTrajectory] = useState(false)
  const controlsRef = useRef<OrbitControlsInstance | null>(null)

  const emptyState = !studyId
  const { min, max, unit } = propertyRange(property)

  return (
    <div
      className="relative h-full w-full bg-[#070a10] overflow-hidden"
    >
      <Canvas
        camera={{ position: [28, 22, 32], fov: 60 }}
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
        <ambientLight intensity={0.5} />
        <directionalLight position={[10, 20, 10]} intensity={0.8} castShadow />
        <ReservoirGrid property={property} kIndex={kIndex} rotating={rotating} />
        {wellTrajectory && <WellTrajectories visible />}
      </Canvas>

      {/* ===== EMPTY STATE OVERLAY ===== */}
      {emptyState && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-muted-foreground">
          <div className="flex flex-col items-center gap-4">
            <Box className="h-16 w-16 text-muted-foreground/30" />
            <h3 className="text-sm font-semibold text-foreground">
              No field loaded
            </h3>
            <p className="text-xs text-muted-foreground text-center max-w-xs">
              Load the SPE9 demo field to begin 3D reservoir visualization.
            </p>
          </div>
        </div>
      )}

      {/* ===== TOP-LEFT HUD: property pills + camera presets ===== */}
      <div className="absolute top-4 left-4 z-20 flex flex-col gap-2">
        <div
          className={cn(
            "flex flex-col gap-1.5 rounded-lg border border-input bg-background/70 backdrop-blur-md px-3 py-2 shadow-xl shadow-black/40",
          )}
        >
          <CardHeader className="p-0 mb-1">
            <CardTitle className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              <SlidersHorizontal className="h-3 w-3" />
              Reservoir HUD
            </CardTitle>
          </CardHeader>
          <div className="grid grid-cols-2 gap-1.5">
            {["Porosity", "Permeability", "Water Saturation", "Pressure"].map(
              (p) => (
                <Button
                  key={p}
                  size="sm"
                  variant={property === p ? "default" : "outline"}
                  onClick={() => setProperty(p as Property)}
                  className="text-[10px] px-2 py-1"
                >
                  {p}
                </Button>
              ),
            )}
            <Button
              size="sm"
              variant={wellTrajectory ? "default" : "outline"}
              onClick={() => setWellTrajectory(!wellTrajectory)}
              className="text-[10px] px-2 py-1 col-span-2 flex items-center justify-center gap-1"
            >
              <RotateCcw className="h-3 w-3" />
              Well Trajectory
            </Button>
          </div>
          <div className="border-t border-input/50 mt-1.5 pt-1">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-mono text-muted-foreground">
                Camera
              </span>
              <div className="flex gap-0.5">
                {["ISO", "Top", "X-Section"].map((preset) => (
                  <Button
                    key={preset}
                    size="sm"
                    variant={cameraPreset === preset ? "default" : "outline"}
                    onClick={() => setCameraPreset(preset as any)}
                    className="text-[10px] px-1.5 py-1 min-w-[auto]"
                  >
                    {preset}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ===== BOTTOM HUD: play/pause timestep scrubber + K-layer slider ===== */}
      <div className="absolute bottom-4 left-4 right-4 z-20 flex flex-col gap-2">
        <div
          className={cn(
            "flex flex-col gap-1.5 rounded-lg border border-input bg-background/70 backdrop-blur-md px-3 py-2 shadow-xl shadow-black/40",
          )}
        >
          <CardHeader className="p-0 mb-1">
            <CardTitle className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              <CameraIcon className="h-3 w-3" />
              Timestep & K-Layer
            </CardTitle>
          </CardHeader>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setRotating(!rotating)}
              className="h-8 w-8"
            >
              {rotating ? <PauseIcon className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </Button>
            <div className="flex-1">
              <div className="flex items-center gap-1 text-[10px] text-muted-foreground mb-1">
                <span>Timestep</span>
                <span className="font-mono text-xs text-foreground">
                  {kIndex + 1} / {DIM}
                </span>
              </div>
              <input
                type="range"
                min="0"
                max={DIM - 1}
                value={kIndex}
                onChange={(e) => setKIndex(Number(e.target.value))}
                className="w-full h-1.5 bg-primary/20 rounded-lg appearance-none cursor-pointer accent-primary"
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <label className="text-[10px] font-medium text-muted-foreground w-20">
                K-layer slice
              </label>
              <span className="font-mono text-xs text-primary">K {kIndex}</span>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Droplets className="h-3 w-3" />
              <span className="font-mono">
                {DIM * DIM * (kIndex + 1)}
              </span>
              <Flame className="h-3 w-3" />
              <span>{property}</span>
            </div>
          </div>
        </div>
      </div>

      {/* ===== RIGHT HUD: vertical colorbar legend ===== */}
      <div className="absolute top-4 right-4 z-20 flex flex-col items-end gap-1">
        <div className="flex flex-col items-end gap-1">
          <span className="text-[10px] font-bold text-muted-foreground">
            {unit.toUpperCase()}
          </span>
          <div
            className="w-2 h-24 bg-gradient-to-b from-cyan-400 via-emerald-400 to-amber-400 rounded-sm border border-white/10 shadow-inner"
          />
          <span className="text-[10px] font-mono text-primary">
            {max.toLocaleString()}
          </span>
          <span className="text-[10px] font-mono text-muted-foreground">
            {min.toLocaleString()}
          </span>
        </div>
        <div className="flex items-end gap-1 px-1">
          <span className="text-[9px] text-muted-foreground">min ↔ max</span>
        </div>
      </div>
    </div>
  )
}
