"use client"

import { useMemo } from "react"
import ReactECharts from "echarts-for-react"
import type { EChartsOption } from "echarts"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { TrendingUp, BarChart, PieChart, Activity } from "lucide-react"

const CANVAS_RENDERER = "canvas"

export function EconomicsCharts() {
  // Mock P10/P50/P90 fan chart data (NPV distribution over time)
  const periods = Array.from({ length: 24 }, (_, i) => `M${i + 1}`)
  const p10 = periods.map((_, i) => 40 + i * 2.5 + Math.sin(i / 3) * 3)
  const p50 = periods.map((_, i) => 65 + i * 3.5 + Math.sin(i / 3) * 2)
  const p90 = periods.map((_, i) => 90 + i * 4.5 + Math.sin(i / 3) * 4)

  // Tornado sensitivity bars
  const tornadoCategories = [
    "Oil price",
    "CAPEX",
    "Permeability",
    "Water handling cost",
    "Royalty rate",
    "Initial water cut",
  ]
  const tornadoLow = [12, 9, 7, 5, 4, 3]
  const tornadoHigh = [28, 22, 19, 14, 10, 8]

  // NPV convergence curve (BO iterations)
  const iterations = Array.from({ length: 200 }, (_, i) => i + 1)
  const npvBest = iterations.map(
    (i) => 50 + 40 * (1 - Math.exp(-i / 60)) + Math.random() * 2,
  )
  const npvMean = iterations.map((i) => 45 + 30 * (1 - Math.exp(-i / 50)))

  // Production / water-cut curves
  const prodOil = periods.map((_, i) => 1200 * Math.exp(-i / 12) + Math.random() * 40)
  const prodWater = periods.map((_, i) => 100 + 900 * (1 - Math.exp(-i / 10)) + Math.random() * 20)
  const waterCut = periods.map((_, i) => Math.min(95, 5 + i * 4 + Math.random() * 3))

  const fanOption: EChartsOption = {
    renderer: CANVAS_RENDERER,
    backgroundColor: "transparent",
    tooltip: { trigger: "axis", axisPointer: { type: "cross" } },
    legend: {
      data: ["P10 (Conservative)", "P50 (Base)", "P90 (Optimistic)"],
      textStyle: { color: "#94a3b8" },
      bottom: 0,
    },
    grid: { left: 60, right: 60, top: 40, bottom: 60 },
    xAxis: { type: "category", data: periods, axisLine: { lineStyle: { color: "#334155" } } },
    yAxis: { type: "value", axisLine: { lineStyle: { color: "#334155" } }, name: "NPV ($MM)" },
    series: [
      {
        name: "P10 (Conservative)",
        type: "line",
        data: p10,
        areaStyle: { color: "rgba(59, 130, 246, 0.15)" },
        itemStyle: { color: "#3b82f6" },
        lineStyle: { color: "#3b82f6" },
        smooth: true,
      },
      {
        name: "P50 (Base)",
        type: "line",
        data: p50,
        areaStyle: { color: "rgba(16, 185, 129, 0.15)" },
        itemStyle: { color: "#10b981" },
        lineStyle: { color: "#10b981" },
        smooth: true,
      },
      {
        name: "P90 (Optimistic)",
        type: "line",
        data: p90,
        areaStyle: { color: "rgba(236, 72, 153, 0.15)" },
        itemStyle: { color: "#ec4899" },
        lineStyle: { color: "#ec4899" },
        smooth: true,
      },
    ],
  }

  const tornadoOption: EChartsOption = {
    renderer: CANVAS_RENDERER,
    backgroundColor: "transparent",
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
    grid: { left: 120, right: 60, top: 40, bottom: 60 },
    xAxis: {
      type: "value",
      axisLine: { lineStyle: { color: "#334155" } },
      name: "NPV impact ($MM)",
    },
    yAxis: {
      type: "category",
      data: tornadoCategories,
      axisLine: { lineStyle: { color: "#334155" } },
      inverse: true,
    },
    series: [
      {
        name: "Low",
        type: "bar",
        stack: "a",
        data: tornadoLow.map((v) => -v),
        itemStyle: { color: "#64748b" },
        barWidth: "40%",
      },
      {
        name: "High",
        type: "bar",
        stack: "a",
        data: tornadoHigh,
        itemStyle: { color: "#3b82f6" },
        barWidth: "40%",
      },
    ],
  }

  const convergenceOption: EChartsOption = {
    renderer: CANVAS_RENDERER,
    backgroundColor: "transparent",
    tooltip: { trigger: "axis" },
    grid: { left: 60, right: 60, top: 40, bottom: 40 },
    xAxis: { type: "value", name: "BO iteration", axisLine: { lineStyle: { color: "#334155" } } },
    yAxis: { type: "value", name: "NPV ($MM)", axisLine: { lineStyle: { color: "#334155" } } },
    series: [
      {
        name: "Best NPV",
        type: "line",
        data: npvBest,
        itemStyle: { color: "#10b981" },
        lineStyle: { color: "#10b981" },
        smooth: true,
      },
      {
        name: "Mean NPV",
        type: "line",
        data: npvMean,
        itemStyle: { color: "#3b82f6" },
        lineStyle: { color: "#3b82f6" },
        smooth: true,
      },
    ],
  }

  const productionOption: EChartsOption = {
    renderer: CANVAS_RENDERER,
    backgroundColor: "transparent",
    tooltip: { trigger: "axis" },
    grid: { left: 60, right: 60, top: 40, bottom: 60 },
    xAxis: { type: "category", data: periods, axisLine: { lineStyle: { color: "#334155" } } },
    yAxis: [
      { type: "value", name: "Rate (bbl/d)", axisLine: { lineStyle: { color: "#334155" } } },
      { type: "value", name: "Water cut (%)", axisLine: { lineStyle: { color: "#334155" } } },
    ],
    series: [
      {
        name: "Oil rate",
        type: "line",
        data: prodOil,
        yAxisIndex: 0,
        itemStyle: { color: "#f59e0b" },
        lineStyle: { color: "#f59e0b" },
        smooth: true,
      },
      {
        name: "Water rate",
        type: "line",
        data: prodWater,
        yAxisIndex: 0,
        itemStyle: { color: "#3b82f6" },
        lineStyle: { color: "#3b82f6" },
        smooth: true,
      },
      {
        name: "Water cut",
        type: "line",
        data: waterCut,
        yAxisIndex: 1,
        itemStyle: { color: "#ef4444" },
        lineStyle: { color: "#ef4444", type: "dashed" },
        smooth: true,
      },
    ],
  }

  return (
    <Card className="w-full">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <div className="flex items-center gap-2">
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5" />
            Economics & Uncertainty
          </CardTitle>
          <CardDescription className="text-xs">
            Canvas-rendered ECharts • P10/P50/P90 • Tornado • Convergence
          </CardDescription>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline">
            <BarChart className="h-3 w-3 mr-1.5" />
            Tornado
          </Button>
          <Button size="sm" variant="outline">
            <Activity className="h-3 w-3 mr-1.5" />
            Production
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        <Separator />

        {/* Fan chart */}
        <div className="grid md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              <span>NPV Uncertainty Fan (P10/P50/P90)</span>
              <PieChart className="h-4 w-4" />
            </div>
            <div className="h-200 w-full">
              <ReactECharts option={fanOption} style={{ height: "100%", width: "100%" }} />
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              <span>Tornado Sensitivity</span>
              <BarChart className="h-4 w-4" />
            </div>
            <div className="h-200 w-full">
              <ReactECharts option={tornadoOption} style={{ height: "100%", width: "100%" }} />
            </div>
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              <span>NPV Convergence (Bayesian Opt)</span>
              <Activity className="h-4 w-4" />
            </div>
            <div className="h-200 w-full">
              <ReactECharts option={convergenceOption} style={{ height: "100%", width: "100%" }} />
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              <span>Production & Water Cut</span>
              <TrendingUp className="h-4 w-4" />
            </div>
            <div className="h-200 w-full">
              <ReactECharts option={productionOption} style={{ height: "100%", width: "100%" }} />
            </div>
          </div>
        </div>
      </CardContent>

      <CardFooter className="border-t pt-3">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Renderer: canvas (WebGL-free, large-data safe)</span>
          <span>Unit system: METRIC (sm³/d, bara, m)</span>
        </div>
      </CardFooter>
    </Card>
  )
}
