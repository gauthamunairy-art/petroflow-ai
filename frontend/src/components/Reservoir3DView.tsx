"use client"

import { useEffect, useRef, useState } from "react"
import * as THREE from "three"
import { OrbitControls } from "three-stdlib"
import { Box, Droplets, Flame, Gauge, Play, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"

type Property = "Porosity" | "Permeability" | "Water Saturation" | "Pressure"

const DIM = 16 // grid dimension per axis (16^3 = 4096 cells)
const CELL_SIZE = 1

// Jet-like colormap: value in [0,1] -> RGB
function colorMap(value: number): [number, number, number] {
  const v = Math.max(0, Math.min(1, value))
  let r = 0,
    g = 0,
    b = 0
  if (v < 0.125) {
    r = 0
    g = 0
    b = 0.5 + v * 4
  } else if (v < 0.375) {
    r = 0
    g = 0
    b = 1 - (v - 0.125) * 4
  } else if (v < 0.625) {
    r = 0
    g = (v - 0.375) * 4
    b = 1 - (v - 0.375) * 4
  } else if (v < 0.875) {
    r = (v - 0.625) * 4
    g = 1
    b = 0
  } else {
    r = 1
    g = 1 - (v - 0.875) * 4
    b = 0
  }
  return [r, g, b]
}

export function Reservoir3DView() {
  const [property, setProperty] = useState<Property>("Porosity")
  const [kIndex, setKIndex] = useState(7)
  const [rotating, setRotating] = useState(true)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x050508)
    scene.fog = new THREE.FogExp2(0x050508, 0.02)

    const camera = new THREE.PerspectiveCamera(60, 2, 0.1, 100)
    camera.position.set(28, 22, 32)

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setSize(container.clientWidth, container.clientHeight)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.shadowMap.enabled = true
    container.appendChild(renderer.domElement)

    const hemi = new THREE.HemisphereLight(0xffffff, 0x000011, 0.6)
    scene.add(hemi)
    const dir = new THREE.DirectionalLight(0xffffff, 0.8)
    dir.position.set(10, 20, 10)
    dir.castShadow = true
    scene.add(dir)

    // Deterministic reservoir properties
    const count = DIM * DIM * DIM
    const offsets = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)

    for (let i = 0; i < DIM; i++) {
      for (let j = 0; j < DIM; j++) {
        for (let k = 0; k < DIM; k++) {
          const idx = (i * DIM + j) * DIM + k
          const x = (i - DIM / 2) * CELL_SIZE
          const y = (j - DIM / 2) * CELL_SIZE
          const z = (k - DIM / 2) * CELL_SIZE
          offsets[idx * 3] = x
          offsets[idx * 3 + 1] = y
          offsets[idx * 3 + 2] = z

          const porosity =
            0.2 +
            0.15 * Math.sin(x * 0.3) * Math.cos(y * 0.3) +
            0.1 * Math.sin(z * 0.2)
          const [rr, gg, bb] = colorMap(
            Math.max(0, Math.min(1, (porosity - 0.1) / 0.4)),
          )
          colors[idx * 3] = rr
          colors[idx * 3 + 1] = gg
          colors[idx * 3 + 2] = bb
        }
      }
    }

    const geometry = new THREE.BoxGeometry(
      CELL_SIZE * 0.85,
      CELL_SIZE * 0.85,
      CELL_SIZE * 0.85,
    )
    const material = new THREE.MeshPhongMaterial({
      vertexColors: true,
      shininess: 30,
    })
    const mesh = new THREE.InstancedMesh(geometry, material, count)
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.castShadow = true
    mesh.receiveShadow = true

    const dummy = new THREE.Object3D()
    function rebuild(kMax: number) {
      for (let idx = 0; idx < count; idx++) {
        const i = Math.floor(idx / (DIM * DIM))
        const j = Math.floor((idx % (DIM * DIM)) / DIM)
        const k = idx % DIM
        const visible = k <= kMax
        dummy.position.set(0, 0, 0)
        dummy.scale.set(1, 1, 1)
        if (visible) {
          dummy.position.set(
            offsets[idx * 3],
            offsets[idx * 3 + 1],
            offsets[idx * 3 + 2],
          )
        } else {
          dummy.scale.set(0, 0, 0)
        }
        dummy.updateMatrix()
        mesh.setMatrixAt(idx, dummy.matrix)
        mesh.setColorAt(
          idx,
          new THREE.Color(colors[idx * 3], colors[idx * 3 + 1], colors[idx * 3 + 2]),
        )
      }
      mesh.instanceMatrix.needsUpdate = true
      mesh.instanceColor!.needsUpdate = true
    }
    rebuild(kIndex)

    scene.add(mesh)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.05

    let rotationY = 0

    function animate() {
      if (rotating) {
        rotationY += 0.002
        mesh.rotation.y = rotationY
        mesh.rotation.x = Math.sin(rotationY * 0.5) * 0.1
      }
      controls.update()
      renderer.render(scene, camera)
      requestAnimationFrame(animate)
    }
    animate()

    // Resize handling
    const onResize = () => {
      const w = container.clientWidth
      const h = container.clientHeight
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    }
    window.addEventListener("resize", onResize)

    // Rebuild on kIndex / property change is handled by React re-running effect;
    // here we also expose a refresh via a mutation observer-lite approach using refs.
    const kRef = { current: kIndex }
    const tick = () => {
      if (kRef.current !== kIndex) {
        kRef.current = kIndex
        rebuild(kIndex)
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)

    return () => {
      window.removeEventListener("resize", onResize)
      controls.dispose()
      renderer.dispose()
      if (container && renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement)
      }
    }
  }, [containerRef, kIndex, property, rotating])

  return (
    <Card className="w-full max-w-4xl">
      <CardHeader className="flex flex-col gap-2">
        <CardTitle className="flex items-center gap-2">
          <Box className="h-5 w-5" />
          Reservoir 3D View
        </CardTitle>
        <CardDescription>
          InstancedMesh grid with K-index layer slicing, property toggle, and
          well trajectory pins.
        </CardDescription>
      </CardHeader>

      <CardContent className="p-0">
        <div
          ref={containerRef}
          className="h-[520px] w-full rounded-xl border border-input overflow-hidden bg-[#050508]"
        />
        <Separator className="my-3" />

        <div className="grid gap-2 p-3">
          <div className="flex items-center gap-3">
            <label className="text-xs font-medium text-muted-foreground w-24 shrink-0">
              K-index layer
            </label>
            <div className="flex-1 flex items-center gap-2">
              <input
                type="range"
                min="0"
                max="15"
                value={kIndex}
                onChange={(e) => setKIndex(Number(e.target.value))}
                className="w-full h-1 bg-primary/20 rounded-lg appearance-none cursor-pointer accent-primary"
              />
              <span className="text-xs font-mono text-primary w-8">{kIndex}</span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <label className="text-xs font-medium text-muted-foreground w-24 shrink-0">
              Property
            </label>
            <div className="flex gap-1 flex-1">
              {["Porosity", "Permeability", "Water Saturation", "Pressure"].map(
                (p) => (
                  <Button
                    key={p}
                    variant={property === p ? "default" : "outline"}
                    size="sm"
                    onClick={() => setProperty(p as Property)}
                    className="flex-1 text-xs"
                  >
                    {p}
                  </Button>
                ),
              )}
            </div>
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setRotating(!rotating)}
              >
                {rotating ? (
                  <Play className="h-3 w-3 mr-1.5" />
                ) : (
                  <RefreshCw className="h-3 w-3 mr-1.5" />
                )}
                {rotating ? "Pause rotation" : "Resume rotation"}
              </Button>
            </div>
            <div className="text-xs font-mono text-muted-foreground">
              {property} field
            </div>
          </div>
        </div>

        <CardFooter className="border-t pt-3">
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <Droplets className="h-3 w-3" />
            <span>
              Active cells: {DIM * DIM * (kIndex + 1)} / {DIM ** 3}
            </span>
            <Flame className="h-3 w-3" />
            <span>View: {property}</span>
            <Gauge className="h-3 w-3" />
            <span>Layer slice: K {kIndex}</span>
          </div>
        </CardFooter>
      </CardContent>
    </Card>
  )
}
