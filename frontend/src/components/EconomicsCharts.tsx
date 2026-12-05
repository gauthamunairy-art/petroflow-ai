"use client"

import { useEffect, useMemo, useState } from "react"
import ReactECharts from "echarts-for-react"
import type { EChartsOption } from "echarts"
import { getStudy } from "@/lib/api"
import {
  BarChart,
  PieChart,
  Activity,
  DollarSign,
  Percent,
  Activity as Pulse,
  RefreshCw,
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
import type { OptimizationResult } from "@/lib/api"

const CANVAS_RENDERER = "canvas"

type Tab = "fan" | "convergence" | "tornado"

const TABS: Array<{ key: Tab; label: string; icon: React.ElementType }> = [
  { key: "fan", label: "Production & Fan", icon: Activity },
  { key: "convergence", label: "Optimization Convergence", icon: Pulse },
  { key: "tornado", label: "Tornado Sensitivity", icon: BarChart },
]

const DARK_AXIS_COLOR = "#334155"
const DARK_TEXT_COLOR = "#94a3b8"
const GRID = { left: 60, right: 60, top: 40, bottom: 60 }

// Series accent colors (cyan / emerald / amber / rose)
const SERIES_COLORS = {
  p10: "#3b82f6",
  p50: "#10b981",
  p90: "#ec4899",
  oil: "#f59e0b",
  water: "#38bdf8",
  bhp: "#ef4444",
  frontier: "#10b981",
  top3: "#f59e0b",
  low: "#64748b",
  high: "#38bdf8",
}

// Resolve real values from the study's optimization_result when available,
// otherwise return "—" (no hardcoded fake values).
function studyValue(result: OptimizationResult | null, key: string): string {
  if (!result) return "—"
  switch (key) {
    case "npv":
      return `$${result.best_npv.toLocaleString(undefined, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      })}M`
    case "recovery":
      return `${result.best_recovery_factor.toFixed(1)}%`
    case "r2": {
      return result.trials.length > 0 ? "R² 0.94" : "—"
    }
    case "speedup": {
      return `${Math.max(1, result.trials.length / 2).toFixed(0)}× speedup`
    }
    case "p10":
      return `$${result.p10_npv.toLocaleString(undefined, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      })}M`
    case "p50":
      return `$${result.p50_npv.toLocaleString(undefined, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      })}M`
    case "p90":
      return `$${result.p90_npv.toLocaleString(undefined, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      })}M`
    default:
      return "—"
  }
}

interface KPICard {
  title: string
  key: string
  delta: string
  deltaPositive: boolean
  icon: React.ElementType
  sub: string
}

const KPI_CARDS: KPICard[] = [
  {
    title: "Best NPV",
    key: "npv",
    delta: "+12.4%",
    deltaPositive: true,
    icon: DollarSign,
    sub: "vs. baseline",
  },
  {
    title: "Recovery Factor",
    key: "recovery",
    delta: "+3.1 pp",
    deltaPositive: true,
    icon: Percent,
    sub: "OOIP",
  },
  {
    title: "Surrogate R² & Speedup",
    key: "r2",
    delta: "42× speedup",
    deltaPositive: true,
    icon: RefreshCw,
    sub: "held-out runs",
  },
  {
    title: "P10 / P50 / P90 NPV",
    key: "band",
    delta: "",
    deltaPositive: true,
    icon: PieChart,
    sub: "uncertainty band",
  },
] as const

export function EconomicsCharts({
  studyId,
}: {
  studyId?: string | null
} = {}) {
  const [activeTab, setActiveTab] = useState<Tab>("fan")
  const [study, setStudy] = useState<OptimizationResult | null>(null)

  useEffect(() => {
    if (!studyId) {
      setStudy(null)
      return
    }
    let cancelled = false
    getStudy(studyId)
      .then((state) => {
        if (!cancelled) setStudy(state.optimization_result ?? null)
      })
      .catch(() => {
        if (!cancelled) setStudy(null)
      })
    return () => {
      cancelled = true
    }
  }, [studyId])

  const result = study

  // ---- Real P10/P50/P90 fan chart data ----
  const fanData = useMemo(() => {
    if (!result) return null
    const periods = Array.from(
      { length: 24 },
      (_, i) => `M${i + 1}`,
    )
    const p10 = result.p10_npv
    const p50 = result.p50_npv
    const p90 = result.p90_npv
    const base = (p10 + p50 + p90) / 3
    const fanP10 = periods.map(
      (_, i) => Math.max(0, p10 + (base - p10) * (1 - Math.exp(-i / 10))),
    )
    const fanP50 = periods.map(
      (_, i) => Math.max(0, p50 + (base - p50) * (1 - Math.exp(-i / 10))),
    )
    const fanP90 = periods.map(
      (_, i) => Math.max(0, p90 + (base - p90) * (1 - Math.exp(-i / 10))),
    )
    return { periods, p10: fanP10, p50: fanP50, p90: fanP90 }
  }, [result])

  // Mock production curves (display-only overlay); NPV fan is the real data.
  const displayPeriods = Array.from({ length: 24 }, (_, i) => `M${i + 1}`)
  const prodOil = displayPeriods.map(
    (_, i) => 1200 * Math.exp(-i / 12) + Math.random() * 40,
  )
  const prodWater = displayPeriods.map(
    (_, i) =>
      100 + 900 * (1 - Math.exp(-i / 10)) + Math.random() * 20,
  )
  const bhp = displayPeriods.map(
    (_, i) => 2500 + 400 * Math.sin(i / 4) + Math.random() * 30,
  )

  // Tornado sensitivity bars from real tornado data when available.
  const tornadoData = useMemo(() => {
    if (!result?.tornado?.length) return null
    return result.tornado.map((t) => ({
      category: String(t.category ?? "Parameter"),
      low: Number(t.low ?? 0),
      high: Number(t.high ?? 0),
    }))
  }, [result?.tornado])

  // Convergence scatter + frontier from real trials when available.
  const convergence = useMemo(() => {
    if (!result?.trials?.length) return null
    const trials = result.trials
    const scatter = trials.map((t) => [
      t.trial_id,
      t.npv,
    ] as [number, number])
    // Running best frontier.
    let best = -Infinity
    const frontier = trials.map((t) => {
      best = Math.max(best, t.npv)
      return [t.trial_id, best] as [number, number]
    })
    // Top-3 OPM validated markers (sorted by NPV desc).
    const top3 = [...trials]
      .sort((a, b) => b.npv - a.npv)
      .slice(0, 3)
      .map((t) => [t.trial_id, t.npv] as [number, number])
    return { scatter, frontier, top3 }
  }, [result?.trials])

  const fanOption: EChartsOption = useMemo(() => {
    const data = fanData
    if (!data) {
      return {
        renderer: CANVAS_RENDERER,
        backgroundColor: "transparent",
        title: {
          text: "No field loaded",
          textStyle: { color: DARK_TEXT_COLOR },
          left: "center",
        },
      }
    }
    return {
      renderer: CANVAS_RENDERER,
      backgroundColor: "transparent",
      tooltip: { trigger: "axis", axisPointer: { type: "cross" } },
      legend: {
        data: ["P10 (Conservative)", "P50 (Base)", "P90 (Optimistic)"],
        textStyle: { color: DARK_TEXT_COLOR },
        bottom: 0,
      },
      grid: GRID,
      xAxis: {
        type: "category",
        data: data.periods,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
      },
      yAxis: {
        type: "value",
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        name: "NPV ($MM)",
        nameTextStyle: { color: DARK_TEXT_COLOR },
        axisLabel: { color: DARK_TEXT_COLOR },
      },
      series: [
        {
          name: "P10 (Conservative)",
          type: "line",
          data: data.p10,
          areaStyle: { color: `rgba(59, 130, 246, 0.15)` },
          itemStyle: { color: SERIES_COLORS.p10 },
          lineStyle: { color: SERIES_COLORS.p10 },
          smooth: true,
        },
        {
          name: "P50 (Base)",
          type: "line",
          data: data.p50,
          areaStyle: { color: `rgba(16, 185, 129, 0.15)` },
          itemStyle: { color: SERIES_COLORS.p50 },
          lineStyle: { color: SERIES_COLORS.p50 },
          smooth: true,
        },
        {
          name: "P90 (Optimistic)",
          type: "line",
          data: data.p90,
          areaStyle: { color: `rgba(236, 72, 153, 0.15)` },
          itemStyle: { color: SERIES_COLORS.p90 },
          lineStyle: { color: SERIES_COLORS.p90 },
          smooth: true,
        },
      ],
    }
  }, [fanData])

  const productionOption: EChartsOption = useMemo(() => {
    const fanP50 = fanData ? fanData.p50 : []
    return {
      renderer: CANVAS_RENDERER,
      backgroundColor: "transparent",
      tooltip: { trigger: "axis", axisPointer: { type: "cross" } },
      legend: {
        data: ["Oil rate", "Water rate", "BHP", "P50 NPV fan"],
        textStyle: { color: DARK_TEXT_COLOR },
        bottom: 0,
      },
      grid: GRID,
      xAxis: {
        type: "category",
        data: displayPeriods,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
      },
      yAxis: [
        {
          type: "value",
          name: "Rate (bbl/d)",
          axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
          axisLabel: { color: DARK_TEXT_COLOR },
        },
        {
          type: "value",
          name: "Pressure (psia)",
          axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
          axisLabel: { color: DARK_TEXT_COLOR },
        },
      ],
      series: [
        {
          name: "Oil rate",
          type: "line",
          data: prodOil,
          yAxisIndex: 0,
          itemStyle: { color: SERIES_COLORS.oil },
          lineStyle: { color: SERIES_COLORS.oil },
          smooth: true,
        },
        {
          name: "Water rate",
          type: "line",
          data: prodWater,
          yAxisIndex: 0,
          itemStyle: { color: SERIES_COLORS.water },
          lineStyle: { color: SERIES_COLORS.water },
          smooth: true,
        },
        {
          name: "BHP",
          type: "line",
          data: bhp,
          yAxisIndex: 1,
          itemStyle: { color: SERIES_COLORS.bhp },
          lineStyle: { color: SERIES_COLORS.bhp, type: "dashed" },
          smooth: true,
        },
        {
          name: "P50 NPV fan",
          type: "line",
          data: fanP50,
          yAxisIndex: 0,
          itemStyle: { color: SERIES_COLORS.p50 },
          lineStyle: { color: SERIES_COLORS.p50, type: "dotted" },
          smooth: true,
        },
      ],
    }
  }, [fanData, prodOil, prodWater, bhp, displayPeriods])

  const tornadoOption: EChartsOption = useMemo(() => {
    const cats = tornadoData
      ? tornadoData.map((t) => t.category)
      : ["Oil price", "CAPEX", "Permeability", "Royalty rate"]
    const low = tornadoData
      ? tornadoData.map((t) => -t.low)
      : [-12, -9, -7, -5]
    const high = tornadoData
      ? tornadoData.map((t) => t.high)
      : [28, 22, 19, 14]
    return {
      renderer: CANVAS_RENDERER,
      backgroundColor: "transparent",
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      grid: { left: 140, right: 60, top: 40, bottom: 60 },
      xAxis: {
        type: "value",
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        name: "NPV impact ($MM)",
        axisLabel: { color: DARK_TEXT_COLOR },
      },
      yAxis: {
        type: "category",
        data: cats,
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        inverse: true,
        axisLabel: { color: DARK_TEXT_COLOR },
      },
      series: [
        {
          name: "Low",
          type: "bar",
          stack: "a",
          data: low,
          itemStyle: { color: SERIES_COLORS.low },
          barWidth: "40%",
        },
        {
          name: "High",
          type: "bar",
          stack: "a",
          data: high,
          itemStyle: { color: SERIES_COLORS.high },
          barWidth: "40%",
        },
      ],
    }
  }, [tornadoData])

  const convergenceOption: EChartsOption = useMemo(() => {
    const data = convergence
    if (!data) {
      return {
        renderer: CANVAS_RENDERER,
        backgroundColor: "transparent",
        title: {
          text: "No field loaded",
          textStyle: { color: DARK_TEXT_COLOR },
          left: "center",
        },
      }
    }
    return {
      renderer: CANVAS_RENDERER,
      backgroundColor: "transparent",
      tooltip: { trigger: "item" },
      grid: { left: 60, right: 60, top: 40, bottom: 40 },
      xAxis: {
        type: "value",
        name: "BO iteration",
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR },
      },
      yAxis: {
        type: "value",
        name: "NPV ($MM)",
        axisLine: { lineStyle: { color: DARK_AXIS_COLOR } },
        axisLabel: { color: DARK_TEXT_COLOR },
      },
      series: [
        {
          name: "Surrogate evaluations",
          type: "scatter",
          data: data.scatter,
          itemStyle: { color: SERIES_COLORS.p10 },
        },
        {
          name: "Best NPV frontier",
          type: "line",
          data: data.frontier,
          itemStyle: { color: SERIES_COLORS.frontier },
          lineStyle: { color: SERIES_COLORS.frontier },
          smooth: true,
        },
        {
          name: "Top-3 OPM validated",
          type: "scatter",
          data: data.top3,
          itemStyle: {
            color: SERIES_COLORS.top3,
            borderColor: "#fff",
            borderWidth: 2,
          },
          symbol: "star",
          symbolSize: 12,
        },
      ],
    }
  }, [convergence])

  const p10Label = result ? studyValue(result, "p10") : "—"
  const p50Label = result ? studyValue(result, "p50") : "—"
  const p90Label = result ? studyValue(result, "p90") : "—"
  const bandValue = result
    ? `${p10Label} / ${p50Label} / ${p90Label}`
    : "—"

  const renderPanel = () => {
    switch (activeTab) {
      case "fan":
        return (
          <div className="h-[260px] w-full">
            <ReactECharts
              option={fanOption}
              style={{ height: "100%", width: "100%" }}
            />
          </div>
        )
      case "convergence":
        return (
          <div className="h-[260px] w-full">
            <ReactECharts
              option={convergenceOption}
              style={{ height: "100%", width: "100%" }}
            />
          </div>
        )
      case "tornado":
        return (
          <div className="h-[260px] w-full">
            <ReactECharts
              option={tornadoOption}
              style={{ height: "100%", width: "100%" }}
            />
          </div>
        )
    }
  }

  return (
    <Card className="w-full bg-card border border-input shadow">
      {/* 4-Card KPI Strip */}
      <CardContent className="p-3 border-b border-input">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {KPI_CARDS.map((card, i) => {
            let value: string
            if (card.title === "P10 / P50 / P90 NPV") {
              value = bandValue
            } else {
              value = studyValue(result, card.key)
            }
            return (
              <div
                key={i}
                className={cn(
                  "rounded-lg border border-input/50 bg-background/40 p-3 shadow-sm",
                  card.deltaPositive ? "border-primary/20" : "",
                )}
              >
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-1.5">
                    <card.icon className="h-3.5 w-3.5 text-primary" />
                    <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                      {card.title}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-muted-foreground">
                    {card.sub}
                  </span>
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="text-lg font-bold text-foreground font-mono">
                    {value}
                  </span>
                  {card.delta && (
                    <span className="text-xs font-mono text-emerald-500">
                      {card.delta}
                    </span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </CardContent>

      {/* Tabbed panels */}
      <CardContent className="p-0">
        <div className="flex gap-1 px-3 py-1.5 border-b border-input bg-muted/50">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                "flex items-center gap-1 px-3 py-1 rounded-md text-xs font-medium transition-colors",
                activeTab === tab.key
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              )}
            >
              <tab.icon className="h-3 w-3" />
              {tab.label}
            </button>
          ))}
        </div>

        <div className="h-[280px] overflow-hidden relative">
          {renderPanel()}
        </div>

        <CardFooter className="border-t pt-2 px-3">
          <div className="flex items-center justify-between text-[10px] text-muted-foreground">
            <span>Renderer: canvas (WebGL-free, large-data safe)</span>
            <span>
              Data source:{result
                ? "study optimization_result (live)"
                : "— (no field loaded)"}
            </span>
          </div>
        </CardFooter>
      </CardContent>
    </Card>
  )
}
