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
  Calendar,
  Zap,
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
} from "@/lib/api"

const CANVAS_RENDERER = "canvas"

const DARK_AXIS_COLOR = "#334155"
const DARK_TEXT_COLOR = "#94a3b8"
const GRID = { left: 55, right: 40, top: 35, bottom: 50 }

type TierBadge =
  | "analytical"
  | "surrogate"
  | "opm_flow"
  | "synthetic_dev"
  | string

const TIER_LABEL: Record<string, { label: string; color: string; icon: React.ElementType }> = {
  analytical: { label: "Analytical", color: "#10b981", icon: CheckCircle2 },
  surrogate: { label: "Surrogate", color: "#3b82f6", icon: Zap },
  opm_flow: { label: "OPM Flow", color: "#8b5cf6", icon: Shield },
  synthetic_dev: { label: "Synthetic Dev", color: "#f59e0b", icon: AlertTriangle },
}

const DEFAULT_SWc = 0.25
const DEFAULT_SOR = 0.20
const DEFAULT_KRW_ENDPOINT = 0.35
const DEFAULT_KRO_ENDPOINT = 0.85
const DEFAULT_N_W = 2.5
const DEFAULT_N_O = 2.0
const DEFAULT_MU_W = 1.0
const DEFAULT_MU_O = 2.5

// Corey relative permeability + fractional flow (mirrors app/physics/buckley_leverett.py)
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

function fw(sw: number, swc: number, sor: number): number {
  const krwV = krw(sw, swc, sor)
  const kroV = kro(sw, swc, sor)
  const denom = krwV * DEFAULT_MU_O + kroV * DEFAULT_MU_W
  if (denom <= 0) return 0
  return Math.max(0, Math.min(1, (krwV * DEFAULT_MU_O) / denom))
}

// Vogel IPR: q/qmax = 1 - 0.2*x - 0.8*x^2, x = pwf/pr
function vogelRate(qmax: number, x: number): number {
  return qmax * (1 - 0.2 * x - 0.8 * x * x)
}

// Arps hyperbolic: q(t) = qi / (1 + b*Di*t)^(1/b)
function arpsHyperbolic(qi: number, di: number, b: number, t: number): number {
  if (b === 0) return qi * Math.exp(-di * t)
  return qi / Math.pow(1 + b * di * t, 1 / b)
}

interface SubsurfacePhysicsProps {
  studyId?: string | null
}

export function SubsurfacePhysics({ studyId }: SubsurfacePhysicsProps) {
  const [activeChart, setActiveChart] = useState<"fractional" | "ipr" | "decline">(
    "fractional",
  )
  const [study, setStudy] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(false)

  // Fetch the study report so the tab shows real Tier-1 physics data when a
  // study is selected, falling back to reference curves otherwise.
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

  const hasData = studyId != null && studyId.length > 0 && !loading
  const tier: string =
    (physicsSummary?.solver_tier ??
      subsurfaceReport?.["solver_tier"] ??
      wellPlan?.["solver_tier"] ??
      "synthetic_dev") as string
  const tierKey = Object.keys(TIER_LABEL).find((k) => k === tier) || "synthetic_dev"
  const tierInfo = TIER_LABEL[tierKey]

  // ---- KPI values ----
  const ooip = (physicsSummary?.ooip ??
    subsurfaceReport?.["ooiip_stb"] ??
    null) as number | null
  const vdp = (physicsSummary?.heterogeneity_vdp_lorenz?.vdp ??
    subsurfaceReport?.["vdp"] ??
    null) as number | null
  const lorenzLc = (physicsSummary?.heterogeneity_vdp_lorenz?.lorenz_lc ??
    subsurfaceReport?.["lorenz_lc"] ??
    null) as number | null
  const mbeDrive = physicsSummary?.mbe_drive ?? subsurfaceReport?.["mbe_drive"] ?? null
  const eur = (physicsSummary?.dca_eur ??
    wellPlan?.["cumulative_production_stb"] ??
    null) as number | null
  const breakthrough: WaterfloodBreakthrough | null =
    physicsSummary?.waterflood_breakthrough ??
    (subsurfaceReport?.["buckley_leverett"] as WaterfloodBreakthrough | null) ??
    null

  const wells: WellIPRSummary[] = physicsSummary?.well_ipr_summary ?? []

  const kpiPills = [
    {
      label: "OOIP",
      value: ooip != null ? (ooip / 1e6).toFixed(2) + " MMstb" : "—",
      sub: "Original oil in place",
      icon: Flame,
      color: "text-orange-400",
    },
    {
      label: "VDP",
      value: vdp != null ? vdp.toFixed(2) : "—",
      sub: "Dykstra-Parsons",
      icon: Droplets,
      color: "text-cyan-400",
    },
    {
      label: "Lorenz Lc",
      value: lorenzLc != null ? lorenzLc.toFixed(2) : "—",
      sub: "Heterogeneity",
      icon: Activity,
      color: "text-purple-400",
    },
    {
      label: "EUR",
      value: eur != null ? (eur / 1e6).toFixed(2) + " MMstb" : "—",
      sub: "DCA cumulative",
      icon: Calendar,
      color: "text-emerald-400",
    },
  ] as const

  // ---- Buckley-Leverett fractional flow chart ----
  const nPoints = 400
  const swc = DEFAULT_SWc
  const sor = DEFAULT_SOR
  const swAxis = Array.from({ length: nPoints }, (_, i) => swc + ((i / (nPoints - 1)) * (1 - sor - swc)))
  const fwCurve = swAxis.map((s) => fw(s, swc, sor))

  const btSw = breakthrough?.sw_breakthrough ?? null
  const btFw = breakthrough?.fw_at_breakthrough ?? null

  const fractionalOption: EChartsOption = useMemo(
    () => ({
      renderer: CANVAS_RENDERER,
      backgroundColor: "transparent",
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "cross" },
        formatter: (params: any) => {
          const p = Array.isArray(params) ? params[0] : params
          if (!p) return ""
          return `Sw = ${p.data?.[0]?.toFixed(3)}\nfw = ${p.data?.[1]?.toFixed(3)}`
        },
      },
      grid: { ...GRID, bottom: 70 },
      xAxis: {
        type: "value",
        name: "Water Saturation Sw",
        nameLocation: "middle",
        nameGap: 30,
        min: swc,
        max: 1 - sor,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR },
        splitLine: { lineStyle: { color: "#1e293b" } },
      },
      yAxis: {
        type: "value",
        name: "Water Fractional Flow fw",
        nameLocation: "middle",
        nameGap: 45,
        min: 0,
        max: 1,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR },
        splitLine: { lineStyle: { color: "#1e293b" } },
      },
      series: ([
        {
          name: "fw(Sw) Corey",
          type: "line",
          data: swAxis.map((s, i) => [s, fwCurve[i]]),
          itemStyle: { color: "#38bdf8" },
          lineStyle: { color: "#38bdf8", width: 2 },
          smooth: true,
          showSymbol: false,
        },
        ...(btSw != null && btFw != null
          ? [
              {
                name: "Breakthrough",
                type: "scatter",
                data: [[btSw, btFw]],
                itemStyle: { color: "#f59e0b", borderColor: "#fff", borderWidth: 2 },
                symbol: "diamond",
                symbolSize: 10,
              },
              {
                name: "BT reference",
                type: "line",
                data: [
                  [btSw, 0],
                  [btSw, btFw],
                  [0, btFw],
                ],
                lineStyle: { color: "#f59e0b", type: "dashed", width: 1 },
                showSymbol: false,
              },
            ]
          : []),
      ] as any),
    }),
    [swAxis, fwCurve, btSw, btFw],
  )

  // ---- Vogel IPR chart (one curve per well) ----
  const iprOption: EChartsOption = useMemo(
    () => ({
      renderer: CANVAS_RENDERER,
      backgroundColor: "transparent",
      tooltip: { trigger: "axis", axisPointer: { type: "cross" } },
      legend: {
        data: wells.map((w) => `W${w.well}`),
        textStyle: { color: DARK_TEXT_COLOR },
        bottom: 10,
      },
      grid: { ...GRID, bottom: 70 },
      xAxis: {
        type: "value",
        name: "Flowing BHP pwf (psia)",
        nameLocation: "middle",
        nameGap: 30,
        min: 0,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR },
        splitLine: { lineStyle: { color: "#1e293b" } },
      },
      yAxis: {
        type: "value",
        name: "Rate q (stb/d)",
        nameLocation: "middle",
        nameGap: 45,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR },
        splitLine: { lineStyle: { color: "#1e293b" } },
      },
      series: wells.map((w, idx) => {
        const qmax = w.qmax ?? 0
        const pi = w.pi ?? 0
        const pr = pi > 0 ? qmax / pi : 3000
        const bhp = w.bhp_psia ?? pr * 0.6
        const rate = w.rate_stb_d ?? 0
        const xMax = Math.min(1, bhp / pr)
        const n = 120
        const data = Array.from({ length: n + 1 }, (_, i) => {
          const x = (xMax * i) / n
          return [x * pr, vogelRate(qmax, x)]
        })
        const colors = ["#38bdf8", "#22d3ee", "#a78bfa", "#34d399", "#f472b6", "#fbbf24"]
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
    [wells],
  )

  // ---- Arps/PLE decline curve ----
  const qi = (wellPlan?.["forecast_oil_rate_stb_d"] ?? 1000) as number
  const di = 0.0003
  const b = 0.6
  const tDays = 3650
  const tAxis = Array.from({ length: 200 }, (_, i) => (tDays * i) / 199)
  const declineCurve = tAxis.map((t) => arpsHyperbolic(qi, di, b, t))
  const eurAnnot = eur != null ? eur : wellPlan?.["cumulative_production_stb"] ?? null

  const dcaModel = (wellPlan?.["dca_model"] ?? "hyperbolic") as string

  const declineOption: EChartsOption = useMemo(
    () => ({
      renderer: CANVAS_RENDERER,
      backgroundColor: "transparent",
      tooltip: { trigger: "axis", axisPointer: { type: "cross" } },
      grid: { ...GRID, bottom: 70 },
      xAxis: {
        type: "value",
        name: "Time t (days)",
        nameLocation: "middle",
        nameGap: 30,
        min: 0,
        max: tDays,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR },
        splitLine: { lineStyle: { color: "#1e293b" } },
      },
      yAxis: {
        type: "value",
        name: "Rate q (stb/d)",
        nameLocation: "middle",
        nameGap: 45,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR },
        splitLine: { lineStyle: { color: "#1e293b" } },
      },
      series: ([
        {
          name: `Arps ${dcaModel.charAt(0).toUpperCase() + dcaModel.slice(1)}`,
          type: "line",
          data: tAxis.map((t, i) => [t, declineCurve[i]]),
          itemStyle: { color: "#22d3ee" },
          lineStyle: { color: "#22d3ee", width: 2 },
          smooth: true,
          showSymbol: false,
        },
        ...(eurAnnot != null
          ? [
              {
                name: "EUR",
                type: "scatter",
                data: [[tDays, 0]],
                itemStyle: { color: "#f59e0b", borderColor: "#fff", borderWidth: 2 },
                symbol: "pin",
                symbolSize: 14,
              },
            ]
          : []),
      ] as any),
    }),
    [qi, di, b, tDays, tAxis, declineCurve, eurAnnot, wellPlan?.["dca_model"]],
  )

  const renderChart = () => {
    const height = "300px"
    switch (activeChart) {
      case "fractional":
        return (
          <div className={`h-[${height}] w-full`}>
            <ReactECharts option={fractionalOption} style={{ height, width: "100%" }} />
          </div>
        )
      case "ipr":
        return (
          <div className={`h-[${height}] w-full`}>
            <ReactECharts option={iprOption} style={{ height, width: "100%" }} />
          </div>
        )
      case "decline":
        return (
          <div className={`h-[${height}] w-full`}>
            <ReactECharts option={declineOption} style={{ height, width: "100%" }} />
          </div>
        )
    }
  }

  const tierVariant = tierInfo.color === "#10b981" ? "text-emerald-400" : tierInfo.color === "#3b82f6" ? "text-blue-400" : tierInfo.color === "#8b5cf6" ? "text-purple-400" : "text-amber-400"

  return (
    <Card className="w-full bg-card border border-input shadow">
      <CardHeader className="pb-2">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-primary" />
          <CardTitle className="text-sm font-semibold">Subsurface Physics &amp; Well Engineering</CardTitle>
        </div>
        <CardDescription className="text-[10px] text-muted-foreground">
          Tier-1 analytical screening • Buckley-Leverett • Vogel IPR • Arps/PLE DCA • Heterogeneity
        </CardDescription>
      </CardHeader>

      <CardContent className="p-3 border-b border-input">
        {/* Solver Tier badge + KPI pills */}
        <div className="flex items-center gap-3 mb-2">
          <span className={`px-2.5 py-1 rounded border border-input/50 text-[10px] font-mono font-bold ${tierVariant} bg-background/40`}>
            {tierInfo.label}
          </span>
          {mbeDrive && (
            <span className="px-2 py-1 rounded border border-input/50 text-[10px] font-mono text-muted-foreground bg-background/30">
              MBE drive: {String(mbeDrive).replace(/_/g, " ").toUpperCase()}
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
          {kpiPills.map((pill) => (
            <div
              key={pill.label}
              className={cn(
                "rounded border border-input/50 bg-background/40 p-2",
                pill.color,
              )}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="text-[9px] font-semibold text-muted-foreground uppercase tracking-wider">
                  {pill.label}
                </span>
                <pill.icon className="h-3 w-3" />
              </div>
              <div className="text-xs font-mono font-bold text-foreground">{pill.value}</div>
              <div className="text-[9px] text-muted-foreground">{pill.sub}</div>
            </div>
          ))}
        </div>
      </CardContent>

      <Separator className="my-0" />

      <CardContent className="p-0">
        {/* Chart toggle */}
        <div className="flex gap-1 px-3 py-1.5 border-b border-input bg-muted/50">
          {[
            { key: "fractional" as const, label: "Fractional Flow", icon: Droplets },
            { key: "ipr" as const, label: "Vogel IPR per Well", icon: Flame },
            { key: "decline" as const, label: "Decline Curve (EUR)", icon: Activity },
          ].map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveChart(tab.key)}
              className={cn(
                "flex items-center gap-1 px-3 py-1 rounded-md text-xs font-medium transition-colors",
                activeChart === tab.key
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              )}
            >
              <tab.icon className="h-3 w-3" />
              {tab.label}
            </button>
          ))}
        </div>

        <div className="h-[320px] overflow-hidden relative">{renderChart()}</div>

        <CardFooter className="border-t pt-2 px-3">
          <div className="flex items-center justify-between text-[10px] text-muted-foreground">
            <span>Renderer: canvas (WebGL-free)</span>
            <span>
              {hasData ? "Live study data" : "No study loaded — showing reference curves"}
            </span>
          </div>
        </CardFooter>
      </CardContent>
    </Card>
  )
}
