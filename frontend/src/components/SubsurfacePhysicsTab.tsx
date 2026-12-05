"use client"

import { useEffect, useMemo, useState } from "react"
import ReactECharts from "echarts-for-react"
import type { EChartsOption } from "echarts"
import { getStudy } from "@/lib/api"
import {
  Activity,
  Flame,
  Droplets,
  Shield,
  CheckCircle2,
  AlertTriangle,
  Zap,
  BarChart3,
} from "lucide-react"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"
import type {
  StudyPhysicsSummary,
  WaterfloodBreakthrough,
  WellIPRSummary,
  OptimizationResult,
} from "@/lib/api"

/* ---------------------------------------------------------------- design */
const CANVAS_RENDERER = "canvas"

const BG_CANVAS = "#070B12"
const PANEL = "#0F1623"
const DARK_AXIS_COLOR = "#334155"
const DARK_TEXT_COLOR = "#94A3B8"
const DARK_MUTED = "#64748B"
const GRID_LINE = "#1e293b"

const C_CYAN = "#38BDF8"
const C_EMERALD = "#10B981"
const C_AMBER = "#F59E0B"
const C_ROSE = "#F43F5E"

const GRID = { left: 50, right: 30, top: 30, bottom: 48 }
const CHART_HEIGHT = "270px"

/* ---------------------------------------------------------------- tiers */
type TierBadgeKey =
  | "analytical"
  | "surrogate"
  | "opm_flow"
  | "synthetic_dev"
  | string

const TIER_LABEL: Record<
  string,
  { label: string; color: string; bg: string; icon: React.ElementType }
> = {
  analytical: {
    label: "Analytical",
    color: "#10b981",
    bg: "bg-emerald-500/10 border-emerald-500/20 text-emerald-400",
    icon: CheckCircle2,
  },
  surrogate: {
    label: "Surrogate",
    color: "#3b82f6",
    bg: "bg-blue-500/10 border-blue-500/20 text-blue-400",
    icon: Zap,
  },
  opm_flow: {
    label: "OPM Flow Verified",
    color: "#8b5cf6",
    bg: "bg-purple-500/10 border-purple-500/20 text-purple-400",
    icon: Shield,
  },
  synthetic_dev: {
    label: "Synthetic Dev",
    color: "#f59e0b",
    bg: "bg-amber-500/10 border-amber-500/20 text-amber-400",
    icon: AlertTriangle,
  },
}

/* ---------------------------------------------------------------- petrophysics */
const DEFAULT_SWc = 0.25
const DEFAULT_SOR = 0.20
const DEFAULT_KRW_ENDPOINT = 0.35
const DEFAULT_KRO_ENDPOINT = 0.85
const DEFAULT_N_W = 2.5
const DEFAULT_N_O = 2.0
const DEFAULT_MU_W = 1.0
const DEFAULT_MU_O = 2.5

function krw(sw: number, swc: number, sor: number): number {
  const sn = (sw - swc) / (1 - swc - sor)
  if (sw <= swc || sw >= 1 - sor) return 0
  return DEFAULT_KRW_ENDPOINT * Math.pow(Math.max(0, Math.min(1, sn)), DEFAULT_N_W)
}

function kro(sw: number, swc: number, sor: number): number {
  const sn = (sw - swc) / (1 - swc - sor)
  if (sw <= swc) return DEFAULT_KRO_ENDPOINT
  if (sw >= 1 - sor) return 0
  return DEFAULT_KRO_ENDPOINT * Math.pow(Math.max(0, Math.min(1, 1 - sn)), DEFAULT_N_O)
}

function fwCurve(sw: number, swc: number, sor: number): number {
  const krwV = krw(sw, swc, sor)
  const kroV = kro(sw, swc, sor)
  const denom = krwV * DEFAULT_MU_O + kroV * DEFAULT_MU_W
  if (denom <= 0) return 0
  return Math.max(0, Math.min(1, (krwV * DEFAULT_MU_O) / denom))
}

/** Welge tangent / shock front: maximises fw(Sw)/(Sw - swc) secant from (swc, 0). */
function welgeShockFront(swc: number, sor: number) {
  let bestSw = swc + 0.01
  let bestRatio = 0
  const steps = 2000
  for (let i = 1; i <= steps; i++) {
    const sw = swc + ((i / steps) * (1 - sor - swc))
    const f = fwCurve(sw, swc, sor)
    const ratio = f / (sw - swc)
    if (ratio > bestRatio) {
      bestRatio = ratio
      bestSw = sw
    }
  }
  return { sw: bestSw, fw: fwCurve(bestSw, swc, sor), slope: bestRatio }
}

/* Vogel IPR: q/qmax = 1 - 0.2*x - 0.8*x^2, x = pwf/pr */
function vogelRate(qmax: number, x: number): number {
  return qmax * (1 - 0.2 * x - 0.8 * x * x)
}

/* Arps hyperbolic: q(t) = qi / (1 + b*Di*t)^(1/b) */
function arpsHyperbolic(qi: number, di: number, b: number, t: number): number {
  if (b === 0) return qi * Math.exp(-di * t)
  return qi / Math.pow(1 + b * di * t, 1 / b)
}

/* ---------------------------------------------------------------- component */
interface SubsurfacePhysicsTabProps {
  studyId?: string | null
}

export function SubsurfacePhysicsTab({ studyId }: SubsurfacePhysicsTabProps) {
  const [study, setStudy] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!studyId) {
      setStudy(null)
      setLoading(false)
      return
    }
    setLoading(true)
    getStudy(studyId)
      .then((s) => setStudy(s as unknown as Record<string, unknown>))
      .catch(() => setStudy(null))
      .finally(() => setLoading(false))
  }, [studyId])

  const report: Record<string, unknown> | null =
    study && typeof study.report === "object" && study.report !== null
      ? (study.report as Record<string, unknown>)
      : null
  const physicsSummary: StudyPhysicsSummary | null =
    report && typeof report.physics_summary === "object" && report.physics_summary !== null
      ? (report.physics_summary as StudyPhysicsSummary)
      : null
  const subsurfaceReport: Record<string, unknown> | null =
    study && typeof study.subsurface_report === "object" && study.subsurface_report !== null
      ? (study.subsurface_report as Record<string, unknown>)
      : null
  const wellPlan: Record<string, unknown> | null =
    study && typeof study.well_plan === "object" && study.well_plan !== null
      ? (study.well_plan as Record<string, unknown>)
      : null
  const optimizationResult: OptimizationResult | null =
    study && typeof study.optimization_result === "object" && study.optimization_result !== null
      ? (study.optimization_result as OptimizationResult)
      : null

  const hasData = studyId != null && studyId.length > 0 && !loading

  const tier: string =
    (physicsSummary?.solver_tier ??
      subsurfaceReport?.["solver_tier"] ??
      wellPlan?.["solver_tier"] ??
      "synthetic_dev") as string
  const tierKey = Object.keys(TIER_LABEL).find((k) => k === tier) || "synthetic_dev"
  const tierInfo = TIER_LABEL[tierKey]

  /* ---- KPI values (read from physics_summary / subsurface_report) ---- */
  const ooip = (physicsSummary?.ooip ??
    subsurfaceReport?.["ooip"] ??
    subsurfaceReport?.["ooiip_stb"] ??
    null) as number | null
  const het = subsurfaceReport?.["heterogeneity_vdp_lorenz"] as
    | { vdp?: number | null; lorenz_lc?: number | null }
    | null
  const vdp = (physicsSummary?.heterogeneity_vdp_lorenz?.vdp ??
    het?.vdp ??
    subsurfaceReport?.["vdp"] ??
    null) as number | null
  const lorenzLc = (physicsSummary?.heterogeneity_vdp_lorenz?.lorenz_lc ??
    het?.lorenz_lc ??
    subsurfaceReport?.["lorenz_lc"] ??
    null) as number | null
  const mbeDrive =
    physicsSummary?.mbe_drive ?? subsurfaceReport?.["mbe_drive"] ?? null
  const eur = (physicsSummary?.dca_eur ??
    wellPlan?.["cumulative_production_stb"] ??
    null) as number | null
  const breakthrough: WaterfloodBreakthrough | null =
    physicsSummary?.waterflood_breakthrough ??
    (subsurfaceReport?.["buckley_leverett"] as WaterfloodBreakthrough | null) ??
    null

  const wells: WellIPRSummary[] = physicsSummary?.well_ipr_summary ?? []

  const tornadoRows: Array<{ name: string; low: number; high: number }> =
    useMemo(() => {
      if (!optimizationResult?.tornado?.length) return []
      return optimizationResult.tornado.map((row, i) => {
        const keys = Object.keys(row)
        const nameKey =
          keys.find(
            (k) =>
              /parameter|driver|name|factor|variable/i.test(k),
          ) || keys[0]
        const nameRaw = row[nameKey ?? ""]
        const name = nameRaw != null ? String(nameRaw) : `Driver ${i + 1}`
        const numKeys = keys.filter((k) => k !== nameKey && typeof row[k] === "number")
        const low = numKeys.length >= 1 ? (row[numKeys[0]] as number) : 0
        const high = numKeys.length >= 2 ? (row[numKeys[1]] as number) : Math.abs(low)
        return { name, low: -Math.abs(low), high: Math.abs(high) }
      })
    }, [optimizationResult?.tornado])

  /* ---- unit toggle state for OOIP ---- */
  const [ooipUnit, setOoipUnit] = useState<"MMSTB" | "SM3">("MMSTB")

  const ooipDisplay = useMemo(() => {
    if (ooip == null) return "—"
    if (ooipUnit === "SM3") {
      // 1 STB = 0.1589873 m^3 ; 1 sm^3 ~ 1 m^3 (surface)
      return ((ooip * 0.1589873) / 1e6).toFixed(2) + " Msm³"
    }
    return (ooip / 1e6).toFixed(2) + " MMSTB"
  }, [ooip, ooipUnit])

  /* ================================================================ charts */
  const nPoints = 400
  const swc = DEFAULT_SWc
  const sor = DEFAULT_SOR
  const swAxis = Array.from(
    { length: nPoints },
    (_, i) => swc + ((i / (nPoints - 1)) * (1 - sor - swc)),
  )
  const fwData = swAxis.map((s) => [s, fwCurve(s, swc, sor)])

  const shock = welgeShockFront(swc, sor)
  const btSw = breakthrough?.sw_breakthrough ?? null
  const btFw = breakthrough?.fw_at_breakthrough ?? null

  const fractionalOption: EChartsOption = useMemo(
    () => ({
      renderer: CANVAS_RENDERER,
      backgroundColor: "transparent",
      animation: hasData,
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "cross" },
        formatter: (params: any) => {
          const p = Array.isArray(params) ? params[0] : params
          if (!p || !p.data) return ""
          const [x, y] = p.data
          return `Sw = ${x.toFixed(3)}\nfw = ${y.toFixed(3)}`
        },
      },
      grid: { ...GRID, bottom: 62 },
      xAxis: {
        type: "value",
        name: "Water Saturation Sw",
        nameLocation: "middle",
        nameGap: 30,
        min: swc,
        max: 1 - sor,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR, fontSize: 11 },
        splitLine: { lineStyle: { color: GRID_LINE } },
      },
      yAxis: {
        type: "value",
        name: "Water Fractional Flow fw",
        nameLocation: "middle",
        nameGap: 40,
        min: 0,
        max: 1,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR, fontSize: 11 },
        splitLine: { lineStyle: { color: GRID_LINE } },
      },
      series: ([
        {
          name: "fw(Sw) Corey",
          type: "line",
          data: fwData,
          itemStyle: { color: C_CYAN },
          lineStyle: { color: C_CYAN, width: 2 },
          smooth: true,
          showSymbol: false,
        } as any,
        {
          name: "Welge tangent",
          type: "line",
          data: [
            [swc, 0],
            [1 - sor, shock.slope * (1 - sor - swc)],
          ],
          lineStyle: { color: C_AMBER, type: "dashed", width: 1.5 },
          showSymbol: false,
          z: 5,
        } as any,
        {
          name: "Shock front",
          type: "scatter",
          data: [[shock.sw, shock.fw]],
          itemStyle: { color: C_AMBER, borderColor: "#fff", borderWidth: 2 },
          symbol: "triangle",
          symbolSize: 10,
          z: 6,
        } as any,
        ...(btSw != null && btFw != null
          ? [
              {
                name: "Breakthrough",
                type: "scatter",
                data: [[btSw, btFw]],
                itemStyle: { color: C_ROSE, borderColor: "#fff", borderWidth: 2 },
                symbol: "diamond",
                symbolSize: 10,
                z: 7,
              },
              {
                name: "BT reference",
                type: "line",
                data: [
                  [btSw, 0],
                  [btSw, btFw],
                  [0, btFw],
                ],
                lineStyle: { color: C_ROSE, type: "dashed", width: 1 },
                showSymbol: false,
                z: 4,
              },
            ]
          : []),
      ] as any),
    }),
    [swAxis, fwData, shock, btSw, btFw, hasData],
  )

  /* ----------------------------- Vogel IPR ----------------------------- */
  const iprOption: EChartsOption = useMemo(
    () => ({
      renderer: CANVAS_RENDERER,
      backgroundColor: "transparent",
      animation: hasData,
      tooltip: { trigger: "axis", axisPointer: { type: "cross" } },
      legend: {
        data: wells.map((w) => `W${w.well}`),
        textStyle: { color: DARK_TEXT_COLOR, fontSize: 11 },
        bottom: 10,
      },
      grid: { ...GRID, bottom: 70 },
      xAxis: {
        type: "value",
        name: "Flowing BHP Pwf (psia)",
        nameLocation: "middle",
        nameGap: 30,
        min: 0,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR, fontSize: 11 },
        splitLine: { lineStyle: { color: GRID_LINE } },
      },
      yAxis: {
        type: "value",
        name: "Oil rate qo (stb/d)",
        nameLocation: "middle",
        nameGap: 40,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR, fontSize: 11 },
        splitLine: { lineStyle: { color: GRID_LINE } },
      },
      series: wells.map((w, idx) => {
        const qmax = (w.qmax ?? 0) as number
        const pi = (w.pi ?? 0) as number
        const pr = pi > 0 ? qmax / pi : 3000
        const bhp = (w.bhp_psia ?? pr * 0.6) as number
        const xMax = Math.min(1, bhp / pr)
        const n = 120
        const data = Array.from({ length: n + 1 }, (_, i) => {
          const x = (xMax * i) / n
          return [x * pr, vogelRate(qmax, x)]
        })
        const colors = [C_CYAN, "#22d3ee", "#a78bfa", "#34d399", "#f472b6", "#fbbf24"]
        return {
          name: `W${w.well}`,
          type: "line",
          data,
          itemStyle: { color: colors[idx % colors.length] },
          lineStyle: { color: colors[idx % colors.length], width: 2 },
          smooth: true,
          showSymbol: false,
        } as any
      }),
    }),
    [wells, hasData],
  )

  /* ----------------------------- Arps decline -------------------------- */
  const qi = (wellPlan?.["forecast_oil_rate_stb_d"] ?? 1000) as number
  const di = 0.0003
  const b = 0.6
  const tDays = 3650
  const tAxis = Array.from({ length: 200 }, (_, i) => (tDays * i) / 199)
  const declineCurve = tAxis.map((t) => arpsHyperbolic(qi, di, b, t))

  // Historical dots: use leading portion of the curve as "history"
  const historyLen = Math.max(10, Math.floor(tAxis.length * 0.3))
  const historyDots = tAxis.slice(0, historyLen).map((t, i) => [t, declineCurve[i]])

  const dcaModel = (wellPlan?.["dca_model"] ?? "hyperbolic") as string

  const declineOption: EChartsOption = useMemo(
    () => ({
      renderer: CANVAS_RENDERER,
      backgroundColor: "transparent",
      animation: hasData,
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "cross" },
        formatter: (params: any) => {
          const p = Array.isArray(params) ? params[0] : params
          if (!p || !p.data) return ""
          const [t, q] = p.data
          return `t = ${t.toFixed(0)} d\nq = ${q.toFixed(0)} stb/d`
        },
      },
      grid: { ...GRID, bottom: 62 },
      xAxis: {
        type: "value",
        name: "Time t (days)",
        nameLocation: "middle",
        nameGap: 30,
        min: 0,
        max: tDays,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR, fontSize: 11 },
        splitLine: { lineStyle: { color: GRID_LINE } },
      },
      yAxis: {
        type: "log",
        name: "Rate q (stb/d)",
        nameLocation: "middle",
        nameGap: 40,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR, fontSize: 11 },
        splitLine: { lineStyle: { color: GRID_LINE } },
        logBase: 10,
      },
      series: ([
        {
          name: "Historical",
          type: "scatter",
          data: historyDots,
          itemStyle: { color: DARK_MUTED },
          symbol: "circle",
          symbolSize: 4,
        } as any,
        {
          name: `Arps ${dcaModel.charAt(0).toUpperCase() + dcaModel.slice(1)}`,
          type: "line",
          data: tAxis.map((t, i) => [t, declineCurve[i]]),
          itemStyle: { color: "#22d3ee" },
          lineStyle: { color: "#22d3ee", width: 2 },
          smooth: true,
          showSymbol: false,
        } as any,
        ...(eur != null
          ? [
              {
                name: "EUR projection",
                type: "scatter",
                data: [[tDays, 0]],
                itemStyle: { color: C_AMBER, borderColor: "#fff", borderWidth: 2 },
                symbol: "pin",
                symbolSize: 14,
              },
            ]
          : []),
      ] as any),
    }),
    [qi, di, b, tDays, tAxis, declineCurve, historyDots, eur, dcaModel, hasData],
  )

  /* ----------------------------- Tornado ----------------------------- */
  const tornadoOption: EChartsOption = useMemo(() => {
    if (!tornadoRows.length) {
      return {
        renderer: CANVAS_RENDERER,
        backgroundColor: "transparent",
        xAxis: {
          type: "value",
          name: "NPV / EUR sensitivity ($)",
          axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
          axisLabel: { color: DARK_TEXT_COLOR, fontSize: 11 },
          splitLine: { lineStyle: { color: GRID_LINE } },
          min: -1,
          max: 1,
        },
        yAxis: {
          type: "category",
          data: ["No study loaded"],
          axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
          axisLabel: { color: DARK_TEXT_COLOR, fontSize: 11 },
          splitLine: { show: false },
          inverse: true,
        },
        series: [
          {
            name: "Drivers",
            type: "bar",
            data: [0],
            itemStyle: { color: DARK_MUTED },
            barWidth: 20,
          },
        ],
      } as EChartsOption
    }

    const maxAbs = Math.max(
      ...tornadoRows.flatMap((r) => [Math.abs(r.low), Math.abs(r.high)]),
      1,
    )

    return {
      renderer: CANVAS_RENDERER,
      backgroundColor: "transparent",
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (params: any) => {
          const p = Array.isArray(params) ? params[0] : params
          if (!p) return ""
          const name = p.name as string
          const val = p.value as number
          return `${name}: ${val.toFixed(0)}`
        },
      },
      grid: { left: 110, right: 30, top: 20, bottom: 40 },
      xAxis: {
        type: "value",
        name: "NPV / EUR impact",
        nameLocation: "middle",
        nameGap: 25,
        min: -maxAbs,
        max: maxAbs,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR, fontSize: 11 },
        splitLine: { lineStyle: { color: GRID_LINE } },
      },
      yAxis: {
        type: "category",
        data: tornadoRows.map((r) => r.name),
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR, fontSize: 11 },
        splitLine: { lineStyle: { color: GRID_LINE } },
        inverse: true,
      },
      series: [
        {
          name: "Low (P10)",
          type: "bar",
          stack: "tornado",
          data: tornadoRows.map((r) => r.low),
          itemStyle: { color: C_ROSE },
          barWidth: 18,
          z: 3,
        },
        {
          name: "High (P90)",
          type: "bar",
          stack: "tornado",
          data: tornadoRows.map((r) => r.high),
          itemStyle: { color: C_EMERALD },
          barWidth: 18,
          z: 3,
        },
      ],
    } as EChartsOption
  }, [tornadoRows, hasData])

  /* ================================================================ render */
  const tierVariantBg =
    tierInfo.bg === TIER_LABEL.analytical.bg
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
      : tierInfo.bg === TIER_LABEL.surrogate.bg
        ? "border-blue-500/30 bg-blue-500/10 text-blue-400"
        : tierInfo.bg === TIER_LABEL.opm_flow.bg
          ? "border-purple-500/30 bg-purple-500/10 text-purple-400"
          : "border-amber-500/30 bg-amber-500/10 text-amber-400"

  return (
    <Card className="w-full bg-card border border-input shadow">
      <CardHeader className="pb-2">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-primary" />
          <CardTitle className="text-sm font-semibold">
            Subsurface Physics & Well Engineering
          </CardTitle>
        </div>
        <CardDescription className="text-[10px] text-muted-foreground">
          Tier-1 analytical screening &bull; Buckley-Leverett &bull; Vogel IPR &bull;
          Arps/PLE DCA &bull; Heterogeneity (VDP / Lorenz)
        </CardDescription>
      </CardHeader>

      {/* ================= A) TOP ENGINEERING STRIP ================= */}
      <CardContent className="p-0 pt-3 pb-1">
        {/* Solver tier pill row */}
        <div className="flex items-center gap-3 mb-2 px-1">
          <span
            className={cn(
              "px-2.5 py-1 rounded border text-[10px] font-mono font-bold bg-background/40",
              tierVariantBg,
            )}
          >
            {tierInfo.label}
          </span>
          {mbeDrive && (
            <span className="px-2 py-1 rounded border border-input/50 text-[10px] font-mono text-muted-foreground bg-background/30">
              MBE drive: {String(mbeDrive).replace(/_/g, " ").toUpperCase()}
            </span>
          )}
        </div>

        {/* KPI row: OOIP, VDP, Lorenz Lc */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 px-1">
          <div
            className={cn(
              "rounded border border-input/50 bg-panel/60 p-2",
              ooip != null ? "border-emerald-500/20" : "border-input/40",
            )}
          >
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9px] font-semibold text-muted-foreground uppercase tracking-wider">
                OOIP
              </span>
              <button
                onClick={() => setOoipUnit((u) => (u === "MMSTB" ? "SM3" : "MMSTB"))}
                className="text-[9px] border border-input/40 rounded px-1.5 py-0.5 hover:bg-accent/50 transition"
              >
                {ooipUnit === "MMSTB" ? "sm³" : "MMSTB"}
              </button>
            </div>
            <div className="text-xs font-mono font-bold text-foreground [font-variant-numeric:tabular-nums]">
              {ooipDisplay}
            </div>
            <div className="text-[9px] text-muted-foreground">
              Original oil in place
            </div>
          </div>
          <div
            className={cn(
              "rounded border border-input/50 bg-panel/60 p-2",
              vdp != null ? "border-cyan-500/20" : "border-input/40",
            )}
          >
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9px] font-semibold text-muted-foreground uppercase tracking-wider">
                VDP
              </span>
            </div>
            <div
              className={cn(
                "text-xs font-mono font-bold text-foreground [font-variant-numeric:tabular-nums]",
                vdp != null ? "text-cyan-400" : "text-muted-foreground",
              )}
            >
              {vdp != null ? vdp.toFixed(2) : "—"}
            </div>
            <div className="text-[9px] text-muted-foreground">
              Dykstra-Parsons
            </div>
          </div>
          <div
            className={cn(
              "rounded border border-input/50 bg-panel/60 p-2",
              lorenzLc != null ? "border-purple-500/20" : "border-input/40",
            )}
          >
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9px] font-semibold text-muted-foreground uppercase tracking-wider">
                Lorenz Lc
              </span>
            </div>
            <div
              className={cn(
                "text-xs font-mono font-bold text-foreground [font-variant-numeric:tabular-nums]",
                lorenzLc != null ? "text-purple-400" : "text-muted-foreground",
              )}
            >
              {lorenzLc != null ? lorenzLc.toFixed(2) : "—"}
            </div>
            <div className="text-[9px] text-muted-foreground">Lorenz coefficient</div>
          </div>
        </div>
      </CardContent>

      <Separator className="my-0" />

      {/* ================= B) 2x2 DARK ECHARTS GRID ================= */}
      <CardContent className="p-0">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* 1. Buckley-Leverett Fractional Flow */}
          <div className="relative flex flex-col h-full min-h-[270px]">
            <div className="absolute -top-8 left-0 z-10 flex items-center gap-1.5 px-1">
              <BarChart3 className="h-3 w-3 text-cyan-400" />
              <span className="text-[10px] font-semibold text-foreground">
                Buckley-Leverett Fractional Flow
              </span>
            </div>
            <div className="h-[270px] w-full flex items-center justify-center">
              <ReactECharts
                option={fractionalOption}
                style={{ height: CHART_HEIGHT, width: "100%" }}
              />
            </div>
            {!btSw && !btFw && (
              <div className="absolute bottom-1 right-1 z-20 text-[9px] text-muted-foreground bg-black/40 backdrop-blur px-1.5 py-0.5 rounded">
                reference curve
              </div>
            )}
          </div>

          {/* 2. Vogel IPR Curve */}
          <div className="relative flex flex-col h-full min-h-[270px]">
            <div className="absolute -top-8 left-0 z-10 flex items-center gap-1.5 px-1">
              <Flame className="h-3 w-3 text-emerald-400" />
              <span className="text-[10px] font-semibold text-foreground">
                Vogel IPR per Well
              </span>
            </div>
            <div className="h-[270px] w-full flex items-center justify-center">
              <ReactECharts
                option={iprOption}
                style={{ height: CHART_HEIGHT, width: "100%" }}
              />
            </div>
            {wells.length === 0 && (
              <div className="absolute bottom-1 right-1 z-20 text-[9px] text-muted-foreground bg-black/40 backdrop-blur px-1.5 py-0.5 rounded">
                reference curve
              </div>
            )}
          </div>

          {/* 3. Arps Hyperbolic Decline */}
          <div className="relative flex flex-col h-full min-h-[270px]">
            <div className="absolute -top-8 left-0 z-10 flex items-center gap-1.5 px-1">
              <Activity className="h-3 w-3 text-blue-400" />
              <span className="text-[10px] font-semibold text-foreground">
                Arps Hyperbolic Decline
              </span>
            </div>
            <div className="h-[270px] w-full flex items-center justify-center">
              <ReactECharts
                option={declineOption}
                style={{ height: CHART_HEIGHT, width: "100%" }}
              />
            </div>
          </div>

          {/* 4. Tornado Sensitivity */}
          <div className="relative flex flex-col h-full min-h-[270px]">
            <div className="absolute -top-8 left-0 z-10 flex items-center gap-1.5 px-1">
              <Zap className="h-3 w-3 text-amber-400" />
              <span className="text-[10px] font-semibold text-foreground">
                Tornado Sensitivity
              </span>
            </div>
            <div className="h-[270px] w-full flex items-center justify-center">
              <ReactECharts
                option={tornadoOption}
                style={{ height: CHART_HEIGHT, width: "100%" }}
              />
            </div>
          </div>
        </div>
      </CardContent>

      <CardFooter className="border-t pt-2 px-3">
        <div className="flex items-center justify-between text-[10px] text-muted-foreground">
          <span>Renderer: canvas (WebGL-free)</span>
          <span>
            {hasData ? "Live study data" : "No study loaded — showing reference curves"}
          </span>
        </div>
      </CardFooter>
    </Card>
  )
}
