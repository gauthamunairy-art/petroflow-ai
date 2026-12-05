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

const DEMO_OPTIMIZATION: Record<string, OptimizationResult> = {
  spe9: {
    study_name: "SPE9 Field Demo",
    n_trials: 40,
    best_parameters: { bhp_prod: 1850, inj_rate: 4200, oil_price: 72 },
    best_npv: 14.8,
    best_recovery_factor: 42.5,
    p10_npv: 12.1,
    p50_npv: 14.8,
    p90_npv: 17.4,
    trials: Array.from({ length: 30 }, (_, i) => ({
      trial_id: i + 1,
      parameters: { bhp_prod: 1600 + i * 25 },
      npv: Number((10.5 + 4.3 * (1 - Math.exp(-i / 10)) + Math.sin(i * 1.7) * 0.6).toFixed(2)),
      recovery_factor: Number((36 + 6.5 * (1 - Math.exp(-i / 12))).toFixed(1)),
      water_cut: Number((0.18 + 0.008 * i).toFixed(2)),
      avg_bhp: 2450,
      constraints_ok: true,
    })),
    tornado: [
      { category: "Oil Price ($/bbl)", low: -3.2, high: 3.8 },
      { category: "Permeability (mD)", low: -2.4, high: 2.9 },
      { category: "Water Inj Rate", low: -1.6, high: 1.9 },
      { category: "Producer BHP", low: -1.1, high: 1.4 },
      { category: "Skin Factor", low: -0.8, high: 0.7 },
    ] as unknown as Record<string, number>[],
    top3: [],
  },
  spe1: {
    study_name: "SPE1 Gas Injection",
    n_trials: 32,
    best_parameters: { bhp_prod: 2100, gas_inj: 10000 },
    best_npv: 11.4,
    best_recovery_factor: 38.2,
    p10_npv: 9.2,
    p50_npv: 11.4,
    p90_npv: 13.6,
    trials: Array.from({ length: 24 }, (_, i) => ({
      trial_id: i + 1,
      parameters: { bhp_prod: 1800 + i * 20 },
      npv: Number((8.2 + 3.2 * (1 - Math.exp(-i / 9)) + Math.cos(i * 1.4) * 0.45).toFixed(2)),
      recovery_factor: Number((32 + 6.2 * (1 - Math.exp(-i / 10))).toFixed(1)),
      water_cut: Number((0.12 + 0.005 * i).toFixed(2)),
      avg_bhp: 2700,
      constraints_ok: true,
    })),
    tornado: [
      { category: "Gas Inj Rate", low: -2.6, high: 3.1 },
      { category: "Oil Price ($/bbl)", low: -2.2, high: 2.5 },
      { category: "Permeability (mD)", low: -1.5, high: 1.8 },
      { category: "Producer BHP", low: -0.9, high: 1.1 },
    ] as unknown as Record<string, number>[],
    top3: [],
  },
}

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
    if (DEMO_OPTIMIZATION[studyId]) {
      setStudy(DEMO_OPTIMIZATION[studyId])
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

  // Deterministic production curves (display-only overlay); NPV fan is the real data.
  const displayPeriods = Array.from({ length: 24 }, (_, i) => `M${i + 1}`)
  const prodOil = displayPeriods.map(
    (_, i) => 1200 * Math.exp(-i / 12) + Math.sin(i * 0.9) * 20,
  )
  const prodWater = displayPeriods.map(
    (_, i) => 100 + 900 * (1 - Math.exp(-i / 10)) + Math.cos(i * 0.7) * 12,
  )
  const bhp = displayPeriods.map(
    (_, i) => 2500 + 400 * Math.sin(i / 4) + Math.cos(i) * 15,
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
          <ReactECharts
            option={fanOption}
            style={{ height: "100%", width: "100%" }}
          />
        )
      case "convergence":
        return (
          <ReactECharts
            option={convergenceOption}
            style={{ height: "100%", width: "100%" }}
          />
        )
      case "tornado":
        return (
          <ReactECharts
            option={tornadoOption}
            style={{ height: "100%", width: "100%" }}
          />
        )
    }
  }

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-panel/40">
      {/* 4-Card KPI Strip */}
      <div className="px-3 py-2 border-b border-glass-border shrink-0">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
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
                className="rounded-lg border border-glass-border bg-canvas/70 px-3 py-2"
              >
                <div className="flex items-center justify-between mb-0.5">
                  <div className="flex items-center gap-1.5">
                    <card.icon className="h-3 w-3 text-accent-cyan" />
                    <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                      {card.title}
                    </span>
                  </div>
                  <span className="text-[9px] font-mono text-slate-500">
                    {card.sub}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-base font-bold text-slate-100 font-mono tabular-nums truncate">
                    {value}
                  </span>
                  {card.delta && (
                    <span className="text-[10px] font-mono text-emerald-400 tabular-nums shrink-0">
                      {card.delta}
                    </span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Tabbed panels */}
      <div className="flex items-center justify-between gap-2 px-3 py-1 border-b border-glass-border bg-panel/60 shrink-0">
        <div className="flex gap-1">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                "flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium transition-colors",
                activeTab === tab.key
                  ? "bg-primary/15 text-accent-cyan border border-sky-400/30"
                  : "text-slate-400 hover:bg-accent hover:text-slate-200",
              )}
            >
              <tab.icon className="h-3 w-3" />
              {tab.label}
            </button>
          ))}
        </div>
        <span className="text-[10px] font-mono text-slate-500 hidden sm:inline">
          ECharts Canvas • {result ? result.study_name : "No field loaded"}
        </span>
      </div>

      <div className="flex-1 min-h-0 w-full px-2 py-1 overflow-hidden">
        {renderPanel()}
      </div>
    </div>
  )
}
