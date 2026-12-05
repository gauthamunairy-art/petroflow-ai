"use client"

import { useMemo } from "react"
import { AlertTriangle, Clock3, ChevronRight } from "lucide-react"

import { cn, fmtPct } from "@/lib/utils"
import type { TimeseriesResult } from "@/lib/api/types"

const COLOURS = {
  oil: "#66d49a",
  water: "#38bdf8",
  gas: "#fb923c",
  pressure: "#a78bfa",
} as const

type SeriesKey = "fopr" | "fwpr" | "fwct" | "fgpr"

interface SeriesDef {
  readonly key: SeriesKey
  readonly label: string
  readonly unit: string
  readonly colour: string
}

const SERIES: ReadonlyArray<SeriesDef> = [
  { key: "fopr", label: "FOPR", unit: "stb/d", colour: COLOURS.oil },
  { key: "fwpr", label: "FWPR", unit: "stb/d", colour: COLOURS.water },
  { key: "fwct", label: "FWCT", unit: "fraction", colour: COLOURS.gas },
  { key: "fgpr", label: "FGPR", unit: "Mscf/d", colour: COLOURS.pressure },
]

interface Extent { readonly min: number; readonly max: number }

export default function ProductionChart({
  timeseries,
}: {
  timeseries: TimeseriesResult | null
}) {
  const points = timeseries?.points ?? []

  // Empty state — nothing fabricated, just a clear message naming the missing endpoint
  if (!timeseries || points.length === 0) {
    return (
      <div className="panel-card viewport-panel" style={{ borderRadius: 13, minHeight: 260 }}>
        <div className="viewport-empty">
          <div className="viewport-empty-icon" aria-hidden="true">
            <AlertTriangle size={30} />
          </div>
          <strong style={{ marginTop: 20, fontSize: 13 }}>No production time series</strong>
          <p style={{ maxWidth: 440 }}>
            Production vectors appear here once OPM Flow completes and the
            backend exposes the /timeseries endpoint for this study.
          </p>
        </div>
      </div>
    )
  }

  const firstDay = points[0]!.day
  const lastDay  = points[points.length - 1]!.day

  const extents = useMemo<Extent[]>(() =>
    SERIES.map((s) => {
      const vals = points
        .map((p) => p[s.key])
        .filter((v): v is number => v != null)
      if (vals.length === 0) return { min: 0, max: 1 }
      const min = Math.min(...vals)
      const max = Math.max(...vals)
      const pad = (max - min) * 0.12 || 1
      return { min: min - pad, max: max + pad }
    }),
    [points],
  )

  // Pair each series with its extent so we never index `extents` by an unverified integer
  const seriesWithExtent = SERIES.map((s, si) => ({ s, ext: extents[si]! }))

  const width = 640
  const height = 220
  const margin = { top: 28, right: 70, bottom: 34, left: 56 }
  const plotW = width - margin.left - margin.right
  const plotH = height - margin.top - margin.bottom

  const xScale = (day: number) =>
    margin.left + ((day - firstDay) / (lastDay - firstDay || 1)) * plotW

  const svgPath = (key: SeriesKey, extent: Extent) => {
    const pts = points
      .map((p) => {
        const v = p[key]
        if (v == null) return null
        const y = margin.top + plotH - ((v - extent.min) / (extent.max - extent.min || 1)) * plotH
        return { x: xScale(p.day), y }
      })
      .filter((p): p is { x: number; y: number } => p != null)
    if (pts.length < 2) return ""
    return pts.map((p, i) => (i === 0 ? `M${p.x},${p.y}` : `L${p.x},${p.y}`)).join(" ")
  }

  const formatVal = (key: SeriesKey, v: number | null | undefined) => {
    if (v == null) return "—"
    if (key === "fwct") return fmtPct(v)
    return Math.abs(v) < 0.01 ? `${v}` : `${Math.round(v * 100) / 100}`
  }

  const lastValue = (key: SeriesKey): number | null =>
    points
      .map((p) => p[key])
      .filter((v): v is number => v != null)
      .pop() ?? null

  return (
    <div className="panel-card viewport-panel" style={{ borderRadius: 13, minHeight: 260 }}>
      <div className="panel-header">
        <div>
          <span className="eyebrow">Field production — {timeseries.unit_system}</span>
          <h2>Rate &amp; water cut over time</h2>
        </div>
        <span className={cn("tier-chip", "simulator")}>
          <Clock3 size={11} /> OPM {timeseries.run_id.slice(0, 12)}
        </span>
      </div>

      <div style={{ position: "relative", width: "100%", height: 280 }}>
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Field production rates over time"
        >
          {/* Gridlines (drawn once per series extent) */}
          {seriesWithExtent.map(({ s, ext }) => (
            <g key={s.key} opacity={0.15}>
              {Array.from({ length: 5 }).map((_, i) => {
                const v = ext.min + (i / 4) * (ext.max - ext.min)
                const y = margin.top + plotH - ((v - ext.min) / (ext.max - ext.min || 1)) * plotH
                return (
                  <line
                    key={i}
                    x1={margin.left}
                    x2={width - margin.right}
                    y1={y}
                    y2={y}
                    stroke="#ffffff"
                    strokeWidth={1}
                  />
                )
              })}
            </g>
          ))}

          {/* Lines */}
          {seriesWithExtent.map(({ s, ext }) => (
            <path
              key={s.key}
              d={svgPath(s.key, ext)}
              fill="none"
              stroke={s.colour}
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="hover:stroke-brightness-110 transition-stroke"
            />
          ))}

          {/* Final value dots */}
          {seriesWithExtent.map(({ s, ext }) => {
            const v = lastValue(s.key)
            if (v == null) return null
            const y = margin.top + plotH - ((v - ext.min) / (ext.max - ext.min || 1)) * plotH
            return (
              <circle
                key={s.key}
                cx={xScale(points[points.length - 1]!.day)}
                cy={y}
                r={4}
                fill={s.colour}
                stroke="#06090e"
                strokeWidth={2}
              />
            )
          })}
        </svg>

        {/* Legend / last-value readout */}
        <div
          style={{
            position: "absolute",
            bottom: 8,
            left: 0,
            right: 0,
            display: "flex",
            gap: 16,
            overflowX: "auto",
            paddingBottom: 10,
            fontFamily: "var(--font-jetbrains-mono, monospace)",
            fontSize: 10,
          }}
        >
          {seriesWithExtent.map(({ s, ext }) => {
            const v = lastValue(s.key)
            return (
              <div
                key={s.key}
                style={{ display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}
              >
                <span
                  style={{
                    display: "inline-block",
                    width: 10,
                    height: 2,
                    background: s.colour,
                    borderRadius: 1,
                    flexShrink: 0,
                  }}
                />
                <span style={{ color: "#94a3b8" }}>{s.label}</span>
                <span style={{ color: "var(--muted)", marginLeft: 2 }}>≈</span>
                <span style={{ color: s.colour, fontWeight: 600 }}>{formatVal(s.key, v)}</span>
                <span style={{ color: "var(--quiet)" }}>{s.unit}</span>
              </div>
            )
          })}
          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ color: "var(--quiet)", fontSize: 9 }}>{fmtPct(0)}</span>
            <ChevronRight size={10} style={{ color: "var(--quiet)" }} />
          </div>
        </div>

        {/* X-axis day labels */}
        <div
          style={{
            position: "absolute",
            bottom: 30,
            left: margin.left,
            right: margin.right,
            display: "flex",
            justifyContent: "space-between",
            fontFamily: "var(--font-jetbrains-mono, monospace)",
            fontSize: 9,
            color: "var(--quiet)",
          }}
        >
          <span>{firstDay} d</span>
          <span>{((firstDay + lastDay) / 2).toFixed(0)} d</span>
          <span>{lastDay} d</span>
        </div>
      </div>
    </div>
  )
}
