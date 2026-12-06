'use client';

import React, { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { NodalPayload, RigSchedulePayload, ScenariosPayload, UnitMode } from '@/lib/v2api';

function EChartCanvas({ option, height = 340 }: { option: echarts.EChartsCoreOption; height?: number | string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const inst = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, undefined, { renderer: 'canvas' });
    inst.current = chart;
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      chart.dispose();
      inst.current = null;
    };
  }, []);

  useEffect(() => {
    if (inst.current) {
      inst.current.setOption(option, { notMerge: true });
    }
  }, [option]);

  return <div ref={ref} style={{ width: '100%', height: typeof height === 'number' ? `${height}px` : height }} />;
}

const DARK_TOOLTIP = {
  backgroundColor: 'rgba(15, 23, 42, 0.94)',
  borderColor: 'rgba(148, 163, 184, 0.22)',
  textStyle: { color: '#F8FAFC', fontFamily: 'JetBrains Mono, monospace', fontSize: 11 },
};

const AXIS_COMMON = {
  axisLine: { lineStyle: { color: 'rgba(148,163,184,0.22)' } },
  axisLabel: { color: '#94A3B8', fontFamily: 'JetBrains Mono, monospace', fontSize: 11 },
  splitLine: { lineStyle: { color: 'rgba(148,163,184,0.09)' } },
};

/**
 * Screen B — Wellbore Nodal Analysis Chart matching PetroFlowAIAdvancedUIDesignBible.pdf Page 3 Figure 2:
 * Vogel IPR (#38BDF8) intersecting 3.5-in, 4.5-in, and 5.5-in Beggs & Brill VLP curves with glowing Operating Point.
 */
export function NodalMultiTubingChart({ data }: { data: NodalPayload }) {
  const opRate = data.kpis.operating_rate_stbd;
  const opBhp = data.kpis.flowing_bhp_psia;

  const option: echarts.EChartsCoreOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', ...DARK_TOOLTIP },
    legend: {
      top: 6,
      right: 12,
      orient: 'vertical',
      backgroundColor: 'rgba(15, 23, 42, 0.84)',
      borderColor: 'rgba(148, 163, 184, 0.16)',
      borderWidth: 1,
      borderRadius: 6,
      padding: [8, 10],
      textStyle: { color: '#CBD5E1', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
    },
    grid: { left: 62, right: 24, top: 24, bottom: 48 },
    xAxis: {
      type: 'value',
      name: 'Flowrate (stb/d)',
      nameLocation: 'middle',
      nameGap: 30,
      nameTextStyle: { color: '#94A3B8', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
      ...AXIS_COMMON,
    },
    yAxis: {
      type: 'value',
      name: 'Pressure (psia)',
      nameLocation: 'middle',
      nameGap: 46,
      nameTextStyle: { color: '#94A3B8', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
      ...AXIS_COMMON,
    },
    series: [
      {
        name: 'Vogel IPR',
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { color: '#38BDF8', width: 2.5 },
        itemStyle: { color: '#38BDF8' },
        data: data.curves.rates_stbd.map((q, i) => [q, data.curves.ipr_psia[i]]),
      },
      {
        name: 'Beggs & Brill VLP: 3.5-in',
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { color: '#F43F5E', width: 2 },
        itemStyle: { color: '#F43F5E' },
        data: data.curves.rates_stbd.map((q, i) => [q, data.curves.vlp_3_5_psia[i]]),
      },
      {
        name: 'Beggs & Brill VLP: 4.5-in',
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { color: '#F59E0B', width: 2.2 },
        itemStyle: { color: '#F59E0B' },
        data: data.curves.rates_stbd.map((q, i) => [q, data.curves.vlp_4_5_psia[i]]),
      },
      {
        name: 'Beggs & Brill VLP: 5.5-in',
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { color: '#10B981', width: 2 },
        itemStyle: { color: '#10B981' },
        data: data.curves.rates_stbd.map((q, i) => [q, data.curves.vlp_5_5_psia[i]]),
      },
      ...(opRate > 0 && opBhp > 0
        ? [
            {
              name: 'Operating Point',
              type: 'effectScatter',
              symbolSize: 13,
              rippleEffect: { scale: 2.8, brushType: 'stroke' },
              itemStyle: { color: '#38BDF8', shadowBlur: 14, shadowColor: '#38BDF8' },
              label: {
                show: true,
                position: 'right',
                distance: 10,
                backgroundColor: 'rgba(15, 23, 42, 0.88)',
                borderColor: 'rgba(56, 189, 248, 0.45)',
                borderWidth: 1,
                borderRadius: 6,
                padding: [5, 8],
                formatter: `Operating Point\n${opRate.toLocaleString()} stb/d @ ${opBhp.toLocaleString()} psia`,
                color: '#F8FAFC',
                fontFamily: 'JetBrains Mono, monospace',
                fontSize: 11,
                lineHeight: 15,
              },
              data: [[opRate, opBhp]],
            },
          ]
        : []),
    ],
  };

  return <EChartCanvas option={option} height={420} />;
}

/**
 * Screen C — Monthly Capex Bars (#F59E0B) vs Cumulative Discounted Cashflow (#10B981)
 * matching PetroFlowAIAdvancedUIDesignBible.pdf Page 4 Figure 3.
 */
export function RigCapexCashflowChart({ data }: { data: RigSchedulePayload }) {
  const be = data.summary.breakeven_month;
  const option: echarts.EChartsCoreOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', ...DARK_TOOLTIP },
    legend: {
      top: 2,
      textStyle: { color: '#CBD5E1', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
    },
    grid: { left: 56, right: 64, top: 34, bottom: 42 },
    xAxis: {
      type: 'category',
      data: data.cashflow.months.map((m) => `M${m}`),
      name: be ? `Breakeven: Month ${be}` : 'Project Month',
      nameLocation: 'middle',
      nameGap: 26,
      nameTextStyle: { color: '#10B981', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
      ...AXIS_COMMON,
    },
    yAxis: [
      {
        type: 'value',
        name: 'Monthly Capex ($M)',
        nameTextStyle: { color: '#F59E0B', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' },
        ...AXIS_COMMON,
      },
      {
        type: 'value',
        name: 'Cum. DCF ($M)',
        nameTextStyle: { color: '#10B981', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' },
        ...AXIS_COMMON,
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: 'Monthly Capex',
        type: 'bar',
        yAxisIndex: 0,
        barMaxWidth: 16,
        itemStyle: { color: '#F59E0B', borderRadius: [3, 3, 0, 0] },
        data: data.cashflow.monthly_capex_mmusd,
      },
      {
        name: 'Cumulative Discounted Cashflow',
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        showSymbol: false,
        lineStyle: { color: '#10B981', width: 2.6 },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: 'rgba(16, 185, 129, 0.25)' },
            { offset: 1, color: 'rgba(16, 185, 129, 0.01)' },
          ]),
        },
        markLine: be
          ? {
              silent: true,
              symbol: 'none',
              lineStyle: { color: '#10B981', type: 'dashed', width: 1.5 },
              label: {
                formatter: `Breakeven M${be}`,
                color: '#10B981',
                fontFamily: 'JetBrains Mono, monospace',
                fontSize: 10,
              },
              data: [{ xAxis: `M${be}` }, { yAxis: 0 }],
            }
          : undefined,
        data: data.cashflow.cum_discounted_cashflow_mmusd,
      },
    ],
  };

  return <EChartCanvas option={option} height={270} />;
}

/**
 * Screen D — 5-Axis ECharts Radar Chart matching PetroFlowAIAdvancedUIDesignBible.pdf Page 5 Figure 4.
 */
export function ScenarioRadarChart({ data }: { data: ScenariosPayload }) {
  const palette = ['#94A3B8', '#38BDF8', '#10B981', '#F59E0B'];
  const option: echarts.EChartsCoreOption = {
    backgroundColor: 'transparent',
    tooltip: { ...DARK_TOOLTIP },
    legend: {
      right: 4,
      top: 6,
      orient: 'vertical',
      textStyle: { color: '#CBD5E1', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
    },
    radar: {
      center: ['43%', '55%'],
      radius: '64%',
      indicator: data.radar_axes.map((name) => ({ name, max: 100 })),
      axisName: { color: '#CBD5E1', fontSize: 11, fontFamily: 'Plus Jakarta Sans, sans-serif' },
      splitLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.14)' } },
      splitArea: { areaStyle: { color: ['rgba(15, 23, 42, 0.25)', 'rgba(19, 28, 46, 0.35)'] } },
      axisLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.18)' } },
    },
    series: [
      {
        type: 'radar',
        data: data.radar_series.map((s, idx) => ({
          name: s.name,
          value: s.values,
          symbolSize: 5,
          lineStyle: { color: palette[idx % palette.length], width: idx === 2 ? 2.4 : 1.7 },
          itemStyle: { color: palette[idx % palette.length] },
          areaStyle: { color: palette[idx % palette.length], opacity: idx === 2 ? 0.24 : 0.11 },
        })),
      },
    ],
  };

  return <EChartCanvas option={option} height={310} />;
}

/** Compact inline SVG sparkline for Screen D Scenario Cards */
export function MiniSparkline({ values, color = '#38BDF8' }: { values: number[]; color?: string }) {
  if (!values.length) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1e-6, max - min);
  const w = 108;
  const h = 34;
  const pts = values
    .map((v, i) => {
      const x = (i / Math.max(1, values.length - 1)) * w;
      const y = h - 4 - ((v - min) / span) * (h - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="overflow-visible">
      <polyline fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={pts} />
    </svg>
  );
}

/**
 * Screen 1 — P10/P50/P90 Production Decline & Water-Cut Fan Chart matching PetroFlowAIUIDesignSpec.pdf Page 2 Figure 1.
 */
export function P10P50P90FanChart({
  days,
  oilBase,
  oilOpt,
  waterCutPct,
  unitMode,
}: {
  days: number[];
  oilBase: number[];
  oilOpt: number[];
  waterCutPct: number[];
  unitMode: UnitMode;
}) {
  const mult = unitMode === 'FIELD' ? 1 / 0.158987294928 : 1;
  const unit = unitMode === 'FIELD' ? 'stb/d' : 'Sm³/d';
  const labels = days.map((d) => `${(d / 365).toFixed(1)}y`);
  const p50 = oilOpt.map((v) => Math.round(v * mult));
  const p10 = oilOpt.map((v) => Math.round(v * mult * 1.18));
  const p90 = oilOpt.map((v) => Math.round(v * mult * 0.82));
  const base = oilBase.map((v) => Math.round(v * mult));

  const option: echarts.EChartsCoreOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', ...DARK_TOOLTIP },
    legend: {
      top: 0,
      left: 'center',
      itemWidth: 14,
      itemHeight: 8,
      textStyle: { color: '#94A3B8', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' },
    },
    grid: { left: 56, right: 48, top: 38, bottom: 26 },
    xAxis: { type: 'category', data: labels, ...AXIS_COMMON },
    yAxis: [
      {
        type: 'value',
        name: unit,
        nameTextStyle: { color: '#38BDF8', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' },
        ...AXIS_COMMON,
      },
      {
        type: 'value',
        name: 'WCT %',
        min: 0,
        max: 100,
        nameTextStyle: { color: '#F59E0B', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' },
        ...AXIS_COMMON,
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: 'P10 High',
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { color: 'rgba(56, 189, 248, 0.35)', width: 1, type: 'dashed' },
        areaStyle: { color: 'rgba(56, 189, 248, 0.10)' },
        data: p10,
      },
      {
        name: 'P50 AI Optimal',
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { color: '#38BDF8', width: 2.3 },
        data: p50,
      },
      {
        name: 'P90 Low',
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { color: 'rgba(56, 189, 248, 0.35)', width: 1, type: 'dashed' },
        data: p90,
      },
      {
        name: 'Base Plan',
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { color: '#64748B', width: 1.5, type: 'dotted' },
        data: base,
      },
      {
        name: 'Water Cut %',
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        showSymbol: false,
        lineStyle: { color: '#F59E0B', width: 1.8 },
        data: waterCutPct.map((w) => Number(w.toFixed(1))),
      },
    ],
  };

  return <EChartCanvas option={option} height={215} />;
}
