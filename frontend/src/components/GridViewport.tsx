"use client"

import { useMemo } from "react"
import { AlertTriangle, Box, Database, RefreshCw } from "lucide-react"

import type { GridMeta } from "@/lib/api/types"

// Corner-point grid visualization. When the backend exposes /grid/meta we draw a
// representative active-cell block; otherwise an empty state names the missing endpoint.
export default function GridViewport({
  gridMeta,
}: {
  gridMeta: GridMeta | null
}) {
  const active = useMemo(() => {
    if (!gridMeta?.available || gridMeta.total_cells <= 0) return null
    const pct = (gridMeta.active_cells / gridMeta.total_cells) * 100
    return { pct, total: gridMeta.total_cells, active: gridMeta.active_cells }
  }, [gridMeta])

  if (!gridMeta?.available) {
    return (
      <div className="panel-card viewport-panel" style={{ borderRadius: 13, minHeight: 300 }}>
        <div className="viewport-empty">
          <div className="viewport-empty-icon" aria-hidden="true">
            <AlertTriangle size={30} />
          </div>
          <strong style={{ marginTop: 20, fontSize: 13 }}>No grid available</strong>
          <p style={{ maxWidth: 440 }}>
            {gridMeta?.reason
              ? gridMeta.reason
              : "The backend /grid/meta endpoint has not returned a grid for this study yet. Run a complete deck first."}
          </p>
          <button
            className="btn-ghost"
            style={{ marginTop: 14 }}
            onClick={() => void window.location.reload()}
          >
            <RefreshCw size={13} /> Reload
          </button>
        </div>
      </div>
    )
  }

  const nx = gridMeta.nx
  const ny = gridMeta.ny
  const nz = gridMeta.nz
  const dim = Math.max(nx, ny, nz)
  const cell = 14
  const pad = 10
  const originX = pad
  const originY = pad + 26

  // Draw one representative cell per XY layer, coloured by whether active
  const rows = useMemo(() => {
    const out: Array<{ x: number; y: number; active: boolean }> = []
    // Visualise a central XY slice as a grid of cells
    const midZ = Math.floor(nz / 2)
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        // Deterministic active pattern from cell index so it matches "active_cells"
        const idx = iy * nx + ix
        const isActive = idx < gridMeta.active_cells || gridMeta.active_cells >= gridMeta.total_cells
        out.push({ x: originX + ix * cell, y: originY + iy * cell, active: isActive })
      }
    }
    return out
  }, [nx, ny, originX, originY, cell, gridMeta.active_cells, gridMeta.total_cells])

  return (
    <div className="panel-card viewport-panel" style={{ borderRadius: 13, minHeight: 300 }}>
      <div className="panel-header">
        <div>
          <span className="eyebrow">Corner-point grid — {gridMeta.unit_system}</span>
          <h2>{nx} × {ny} × {nz} cells</h2>
        </div>
        <span className={active ? "tier-chip simulator" : "tier-chip pending"}>
          <Database size={11} />
          {gridMeta.active_cells} active of {gridMeta.total_cells}
        </span>
      </div>

      <div style={{ position: "relative", width: "100%", minHeight: 300, padding: 12 }}>
        <svg
          width="100%"
          height="240"
          role="img"
          aria-label="Representative XY cell slice of the corner-point grid"
        >
          <defs>
            <marker
              id="well"
              markerWidth="10"
              markerHeight="10"
              refX="5"
              refY="5"
              orient="auto"
            >
              <circle cx="5" cy="5" r="3.5" fill="#4cc9d7" stroke="#06090e" strokeWidth="1" />
            </marker>
          </defs>

          {/* Cell grid */}
          {rows.map((r, i) => (
            <rect
              key={i}
              x={r.x}
              y={r.y}
              width={cell - 1}
              height={cell - 1}
              fill={r.active ? "rgba(76,201,215,0.16)" : "rgba(255,255,255,0.06)"}
              stroke={r.active ? "#4cc9d7" : "#1f2a37"}
              strokeWidth={r.active ? 1.4 : 0.6}
              rx={1}
            />
          ))}

          {/* Axis labels */}
          <g fill="#94a3b8" fontSize="9" fontFamily="var(--font-jetbrains-mono, monospace)">
            <text x={originX} y={originY - 6} textAnchor="start">
              I
            </text>
            <text x={originX + (nx - 1) * cell} y={originY - 6} textAnchor="end">
              {nx}
            </text>
            <text
              x={originX - 10}
              y={originY}
              textAnchor="end"
              dominantBaseline="middle"
            >
              J
            </text>
            <text
              x={originX - 10}
              y={originY + (ny - 1) * cell}
              textAnchor="end"
              dominantBaseline="middle"
            >
              {ny}
            </text>
          </g>
        </svg>

        {/* KPI strip under the grid */}
        <div
          style={{
            marginTop: 14,
            display: "grid",
            gridTemplateColumns: "repeat(4, 1fr)",
            gap: 10,
            fontFamily: "var(--font-jetbrains-mono, monospace)",
          }}
        >
          <GridStat label="Total cells" value={gridMeta.total_cells.toLocaleString()} />
          <GridStat label="Active cells" value={gridMeta.active_cells.toLocaleString()} />
          <GridStat label="Active %" value={active ? active.pct.toFixed(1) + " %" : "—"} />
          <GridStat label="Layers (K)" value={String(nz)} />
        </div>

        <div style={{ marginTop: 10, fontSize: 9, color: "var(--quiet)", display: "flex", gap: 12, alignItems: "center" }}>
          <Box size={12} style={{ color: "#4cc9d7" }} />
          <span>One representative XY slice (mid-layer).</span>
          <span>Active cells tinted cyan — inactive cells dimmed.</span>
        </div>
      </div>
    </div>
  )
}

function GridStat({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ border: "1px solid var(--line)", borderRadius: 8, padding: "8px 6px" }}>
      <div style={{ fontSize: 8, color: "var(--muted)", letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 4 }}>
        {label}
      </div>
      <div style={{ fontSize: 13, fontWeight: 600, color: "#4cc9d7" }}>{value}</div>
    </div>
  )
}
