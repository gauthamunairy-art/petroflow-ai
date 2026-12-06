'use client';

import React, { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { UnitMode } from '@/lib/v2api';

const SM3_TO_BBL = 1 / 0.158987294928;
const BAR_TO_PSI = 14.503773773;

function EChartCanvas({ option, height = 260 }: { option: echarts.EChartsOption; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const instRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    instRef.current = chart;
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
      instRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (instRef.current) {
      instRef.current.setOption(option, true);
    }
  }, [option]);

  return <div ref={ref} style={{ height, width: '100%' }} />;
}

const AXIS_LINE = { lineStyle: { color: 'rgba(148,163,184,0.22)' } };
const SPLIT_LINE = { lineStyle: { color: 'rgba(148,163,184,0.09)' } };
const AXIS_LABEL = { color: '#94A3B8', fontFamily: 'JetBrains Mono, monospace', fontSize: 10 };
const TOOLTIP_STYLE = {
  backgroundColor: 'rgba(10, 16, 28, 0.96)',
  borderColor: 'rgba(6, 182, 212, 0.35)',
  textStyle: { color: '#F1F5F9', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
};
const TOOLBOX: echarts.ToolboxComponentOption = {
  right: 6,
  top: 0,
  iconStyle: { borderColor: '#64748B' },
  emphasis: { iconStyle: { borderColor: '#06B6D4' } },
  feature: {
    restore: { title: 'Reset Zoom' },
    saveAsImage: { title: 'Export PNG', backgroundColor: '#0A0F1A' },
  },
};

export function ProductionForecastChart({
  baseTs,
  optTs,
  unitMode,
  height = 270,
}: {
  baseTs?: any;
  optTs?: any;
  unitMode: UnitMode;
  height?: number;
}) {
  if (!optTs?.days?.length && !baseTs?.days?.length) {
    return <div className="flex h-[240px] items-center justify-center text-xs text-slate-500">No production time-series available yet.</div>;
  }
  const src = optTs?.days?.length ? optTs : baseTs;
  const mult = unitMode === 'FIELD' ? SM3_TO_BBL : 1.0;
  const rateUnit = unitMode === 'FIELD' ? 'stb/d' : 'Sm³/d';
  const years = src.days.map((d: number) => +(d / 365.25).toFixed(2));
  const optOil = (optTs?.oil_rate_sm3d || []).map((v: number) => Math.round(v * mult));
  const baseOil = (baseTs?.oil_rate_sm3d || []).map((v: number) => Math.round(v * mult));
  const wct = (src.water_cut || []).map((v: number) => +(v * 100).toFixed(1));

  const option: echarts.EChartsOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', axisPointer: { type: 'cross' }, ...TOOLTIP_STYLE },
    toolbox: TOOLBOX,
    legend: { top: 2, left: 8, textStyle: { color: '#94A3B8', fontSize: 10 }, itemWidth: 12, itemHeight: 8 },
    grid: { left: 56, right: 50, top: 38, bottom: 54 },
    dataZoom: [
      { type: 'inside', xAxisIndex: 0 },
      { type: 'slider', height: 14, bottom: 6, borderColor: 'rgba(148,163,184,0.2)', fillerColor: 'rgba(6,182,212,0.18)', textStyle: { color: '#94A3B8', fontSize: 9 } },
    ],
    xAxis: { type: 'category', data: years, name: 'Years', nameLocation: 'middle', nameGap: 20, nameTextStyle: { color: '#64748B', fontSize: 10 }, axisLine: AXIS_LINE, axisLabel: AXIS_LABEL },
    yAxis: [
      { type: 'value', name: `Oil (${rateUnit})`, nameTextStyle: { color: '#94A3B8', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
      { type: 'value', name: 'WCT (%)', min: 0, max: 100, nameTextStyle: { color: '#94A3B8', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: { show: false }, axisLabel: AXIS_LABEL },
    ],
    series: [
      {
        name: 'AI Optimal Oil',
        type: 'line',
        smooth: true,
        showSymbol: false,
        data: optOil,
        lineStyle: { color: '#06B6D4', width: 2.5 },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: 'rgba(6,182,212,0.26)' },
            { offset: 1, color: 'rgba(6,182,212,0.0)' },
          ]),
        },
      },
      ...(baseOil.length
        ? [{ name: 'Base Case Oil', type: 'line' as const, smooth: true, showSymbol: false, data: baseOil, lineStyle: { color: '#94A3B8', width: 1.6, type: 'dashed' as const } }]
        : []),
      { name: 'Water Cut (%)', type: 'line', yAxisIndex: 1, smooth: true, showSymbol: false, data: wct, lineStyle: { color: '#F59E0B', width: 1.8 } },
    ],
  };
  return <EChartCanvas option={option} height={height} />;
}

export function WellHistoryChart({
  series,
  wellName,
  unitMode,
  height = 280,
}: {
  series?: { dates: string[]; oil_rate: number[]; water_rate: number[]; water_inj_rate: number[] };
  wellName: string;
  unitMode: UnitMode;
  height?: number;
}) {
  if (!series?.dates?.length) {
    return <div className="flex h-[240px] items-center justify-center text-xs text-slate-500">Select a well with historical production records.</div>;
  }
  const mult = unitMode === 'FIELD' ? SM3_TO_BBL : 1.0;
  const u = unitMode === 'FIELD' ? 'stb/d' : 'Sm³/d';

  const option: echarts.EChartsOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', axisPointer: { type: 'cross' }, ...TOOLTIP_STYLE },
    toolbox: TOOLBOX,
    legend: { top: 2, left: 8, textStyle: { color: '#94A3B8', fontSize: 10 } },
    grid: { left: 56, right: 24, top: 38, bottom: 54 },
    dataZoom: [
      { type: 'inside' },
      { type: 'slider', height: 14, bottom: 6, borderColor: 'rgba(148,163,184,0.2)', fillerColor: 'rgba(16,185,129,0.18)', textStyle: { color: '#94A3B8', fontSize: 9 } },
    ],
    xAxis: { type: 'category', data: series.dates, axisLine: AXIS_LINE, axisLabel: AXIS_LABEL },
    yAxis: { type: 'value', name: `${wellName} (${u})`, nameTextStyle: { color: '#94A3B8', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    series: [
      { name: 'Oil Rate', type: 'line', smooth: true, showSymbol: false, data: series.oil_rate.map((v) => Math.round(v * mult)), lineStyle: { color: '#10B981', width: 2.2 }, areaStyle: { color: 'rgba(16,185,129,0.15)' } },
      { name: 'Water Rate', type: 'line', smooth: true, showSymbol: false, data: series.water_rate.map((v) => Math.round(v * mult)), lineStyle: { color: '#38BDF8', width: 1.8 } },
      { name: 'Water Inj', type: 'line', smooth: true, showSymbol: false, data: series.water_inj_rate.map((v) => Math.round(v * mult)), lineStyle: { color: '#F59E0B', width: 1.8, type: 'dashed' } },
    ],
  };
  return <EChartCanvas option={option} height={height} />;
}

export function VariogramChart({ variogram, height = 210 }: { variogram?: any; height?: number }) {
  if (!variogram?.lag_distance_m?.length) return <div className="flex h-[200px] items-center justify-center text-xs text-slate-500">No variogram computed yet.</div>;
  const expPts = variogram.lag_distance_m.map((h: number, i: number) => [h, variogram.experimental[i]]);
  const modPts = variogram.lag_distance_m.map((h: number, i: number) => [h, variogram.spherical_model[i]]);

  const option: echarts.EChartsOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', ...TOOLTIP_STYLE },
    legend: { top: 2, right: 8, textStyle: { color: '#94A3B8', fontSize: 10 } },
    grid: { left: 54, right: 16, top: 28, bottom: 32 },
    xAxis: { type: 'value', name: 'Lag Distance (m)', nameLocation: 'middle', nameGap: 20, nameTextStyle: { color: '#64748B', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    yAxis: { type: 'value', name: 'Semivariance γ(h)', nameTextStyle: { color: '#94A3B8', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    series: [
      { name: 'Experimental', type: 'scatter', symbolSize: 7, data: expPts, itemStyle: { color: '#38BDF8' } },
      { name: 'Spherical Model', type: 'line', smooth: true, showSymbol: false, data: modPts, lineStyle: { color: '#F59E0B', width: 2 } },
    ],
  };
  return <EChartCanvas option={option} height={height} />;
}

export function PropertyHistogramChart({
  stats,
  title,
  color = '#06B6D4',
  height = 210,
}: {
  stats?: { bins: number[]; counts: number[] };
  title: string;
  color?: string;
  height?: number;
}) {
  if (!stats?.bins?.length) return <div className="flex h-[200px] items-center justify-center text-xs text-slate-500">No distribution data.</div>;
  const option: echarts.EChartsOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, ...TOOLTIP_STYLE },
    grid: { left: 42, right: 14, top: 22, bottom: 30 },
    xAxis: { type: 'category', data: stats.bins.map((b) => (b >= 10 ? Math.round(b) : b.toFixed(2))), name: title, nameLocation: 'middle', nameGap: 18, nameTextStyle: { color: '#64748B', fontSize: 10 }, axisLine: AXIS_LINE, axisLabel: AXIS_LABEL },
    yAxis: { type: 'value', axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    series: [{ type: 'bar', data: stats.counts, itemStyle: { color, borderRadius: [3, 3, 0, 0] }, barCategoryGap: '15%' }],
  };
  return <EChartCanvas option={option} height={height} />;
}

export function BlackOilPVTChart({ pvt, unitMode, height = 270 }: { pvt?: any; unitMode: UnitMode; height?: number }) {
  if (!pvt?.pressure_bar?.length) return <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">No PVT table available.</div>;
  const pAxis = unitMode === 'FIELD' ? pvt.pressure_psia : pvt.pressure_bar;
  const pUnit = unitMode === 'FIELD' ? 'psia' : 'bar';

  const option: echarts.EChartsOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', axisPointer: { type: 'cross' }, ...TOOLTIP_STYLE },
    toolbox: TOOLBOX,
    legend: { top: 2, left: 8, textStyle: { color: '#94A3B8', fontSize: 10 } },
    grid: { left: 54, right: 54, top: 36, bottom: 34 },
    xAxis: { type: 'category', data: pAxis, name: `Pressure (${pUnit})`, nameLocation: 'middle', nameGap: 22, nameTextStyle: { color: '#64748B', fontSize: 10 }, axisLine: AXIS_LINE, axisLabel: AXIS_LABEL },
    yAxis: [
      { type: 'value', name: 'Rs (scf/stb)', nameTextStyle: { color: '#06B6D4', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
      { type: 'value', name: 'Bo / μo', nameTextStyle: { color: '#F59E0B', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: { show: false }, axisLabel: AXIS_LABEL },
    ],
    series: [
      { name: 'Solution GOR (Rs)', type: 'line', smooth: true, showSymbol: false, data: pvt.rs_scf_stb, lineStyle: { color: '#06B6D4', width: 2.3 } },
      { name: 'Oil FVF (Bo)', type: 'line', yAxisIndex: 1, smooth: true, showSymbol: false, data: pvt.bo_rb_stb, lineStyle: { color: '#10B981', width: 2.2 } },
      { name: 'Oil Viscosity (cP)', type: 'line', yAxisIndex: 1, smooth: true, showSymbol: false, data: pvt.mu_o_cp, lineStyle: { color: '#F59E0B', width: 2.0, type: 'dashed' } },
    ],
  };
  return <EChartCanvas option={option} height={height} />;
}

export function NodalAnalysisChart({ nodal, unitMode, height = 270 }: { nodal?: any; unitMode: UnitMode; height?: number }) {
  if (!nodal?.rates_sm3d?.length) return <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">No Nodal Analysis data.</div>;
  const qMult = unitMode === 'FIELD' ? SM3_TO_BBL : 1.0;
  const pMult = unitMode === 'FIELD' ? BAR_TO_PSI : 1.0;
  const qUnit = unitMode === 'FIELD' ? 'stb/d' : 'Sm³/d';
  const pUnit = unitMode === 'FIELD' ? 'psia' : 'bar';

  const iprPts = nodal.rates_sm3d.map((q: number, i: number) => [Math.round(q * qMult), +(nodal.ipr_pwf_bar[i] * pMult).toFixed(1)]);
  const vlpPts = nodal.rates_sm3d.map((q: number, i: number) => [Math.round(q * qMult), +(nodal.vlp_pwf_bar[i] * pMult).toFixed(1)]);
  const opPt = nodal.natural_flow
    ? [[Math.round(nodal.operating_rate_sm3d * qMult), +(nodal.operating_pwf_bar * pMult).toFixed(1)]]
    : [];

  const option: echarts.EChartsOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'item', ...TOOLTIP_STYLE },
    toolbox: TOOLBOX,
    legend: { top: 2, left: 8, textStyle: { color: '#94A3B8', fontSize: 10 } },
    grid: { left: 56, right: 20, top: 36, bottom: 34 },
    xAxis: { type: 'value', name: `Oil Rate (${qUnit})`, nameLocation: 'middle', nameGap: 22, nameTextStyle: { color: '#64748B', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    yAxis: { type: 'value', name: `BHP (${pUnit})`, nameTextStyle: { color: '#94A3B8', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    series: [
      { name: 'Vogel IPR', type: 'line', smooth: true, showSymbol: false, data: iprPts, lineStyle: { color: '#10B981', width: 2.5 } },
      { name: 'Tubing VLP (Beggs-Brill)', type: 'line', smooth: true, showSymbol: false, data: vlpPts, lineStyle: { color: '#06B6D4', width: 2.5 } },
      ...(opPt.length ? [{ name: 'Operating Point', type: 'scatter' as const, symbolSize: 12, data: opPt, itemStyle: { color: '#F59E0B', borderColor: '#070B12', borderWidth: 2 } }] : []),
    ],
  };
  return <EChartCanvas option={option} height={height} />;
}

export function HavlenaOdehChart({ mbe, height = 270 }: { mbe?: any; height?: number }) {
  if (!mbe?.available) return <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">No Material Balance data.</div>;
  const pts = mbe.et_rm3_sm3.map((e: number, i: number) => [e, mbe.f_mmrm3[i]]);
  const option: echarts.EChartsOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', ...TOOLTIP_STYLE },
    toolbox: TOOLBOX,
    grid: { left: 56, right: 20, top: 32, bottom: 34 },
    xAxis: { type: 'value', name: 'Total Expansion Et (rm³/Sm³)', nameLocation: 'middle', nameGap: 22, nameTextStyle: { color: '#64748B', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    yAxis: { type: 'value', name: 'Withdrawal F (MM rm³)', nameTextStyle: { color: '#94A3B8', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    series: [
      { name: 'Havlena-Odeh F vs Et', type: 'line', smooth: true, symbolSize: 5, data: pts, lineStyle: { color: '#06B6D4', width: 2.2 }, itemStyle: { color: '#38BDF8' } },
    ],
  };
  return <EChartCanvas option={option} height={height} />;
}

export function BuckleyLeverettChart({ bl, height = 270 }: { bl?: any; height?: number }) {
  if (!bl?.sw?.length) return <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">No Buckley-Leverett data.</div>;
  const curve = bl.sw.map((s: number, i: number) => [s, bl.fw[i]]);
  const tangent = bl.tangent_line.x.map((x: number, i: number) => [x, bl.tangent_line.y[i]]);
  const option: echarts.EChartsOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', axisPointer: { type: 'cross' }, ...TOOLTIP_STYLE },
    toolbox: TOOLBOX,
    legend: { top: 2, left: 8, textStyle: { color: '#94A3B8', fontSize: 10 } },
    grid: { left: 48, right: 20, top: 34, bottom: 34 },
    xAxis: { type: 'value', name: 'Water Saturation (Sw)', nameLocation: 'middle', nameGap: 22, min: 0, max: 1, nameTextStyle: { color: '#64748B', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    yAxis: { type: 'value', name: 'fw', min: 0, max: 1, nameTextStyle: { color: '#94A3B8', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    series: [
      { name: 'Fractional Flow (fw)', type: 'line', smooth: true, showSymbol: false, data: curve, lineStyle: { color: '#06B6D4', width: 2.5 } },
      { name: `Welge Tangent (Swf=${bl.sw_front})`, type: 'line', showSymbol: true, symbolSize: 6, data: tangent, lineStyle: { color: '#10B981', width: 1.8, type: 'dashed' }, itemStyle: { color: '#10B981' } },
    ],
  };
  return <EChartCanvas option={option} height={height} />;
}

export function VogelIPRChart({ ipr, unitMode, height = 270 }: { ipr?: any; unitMode: UnitMode; height?: number }) {
  if (!ipr?.pwf_bar?.length) return <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">No IPR data.</div>;
  const pMult = unitMode === 'FIELD' ? BAR_TO_PSI : 1.0;
  const qMult = unitMode === 'FIELD' ? SM3_TO_BBL : 1.0;
  const pUnit = unitMode === 'FIELD' ? 'psia' : 'bar';
  const qUnit = unitMode === 'FIELD' ? 'stb/d' : 'Sm³/d';

  const pts = ipr.pwf_bar.map((p: number, i: number) => [+(p * pMult).toFixed(1), Math.round(ipr.oil_rate_sm3d[i] * qMult)]);
  const op = ipr.operating_point ? [[+(ipr.operating_point.pwf_bar * pMult).toFixed(1), Math.round(ipr.operating_point.oil_rate_sm3d * qMult)]] : [];

  const option: echarts.EChartsOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'item', ...TOOLTIP_STYLE },
    toolbox: TOOLBOX,
    legend: { top: 2, left: 8, textStyle: { color: '#94A3B8', fontSize: 10 } },
    grid: { left: 56, right: 20, top: 34, bottom: 34 },
    xAxis: { type: 'value', name: `Flowing BHP (${pUnit})`, nameLocation: 'middle', nameGap: 22, nameTextStyle: { color: '#64748B', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    yAxis: { type: 'value', name: `Oil Rate (${qUnit})`, nameTextStyle: { color: '#94A3B8', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    series: [
      { name: 'Vogel IPR', type: 'line', smooth: true, showSymbol: false, data: pts, lineStyle: { color: '#10B981', width: 2.5 }, areaStyle: { color: 'rgba(16,185,129,0.12)' } },
      { name: 'Operating Point', type: 'scatter', symbolSize: 10, data: op, itemStyle: { color: '#F59E0B', borderColor: '#070B12', borderWidth: 2 } },
    ],
  };
  return <EChartCanvas option={option} height={height} />;
}

export function ArpsDeclineChart({ dca, unitMode, height = 270 }: { dca?: any; unitMode: UnitMode; height?: number }) {
  if (!dca?.fitted) return <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">Insufficient decline points to fit Arps model.</div>;
  const qMult = unitMode === 'FIELD' ? SM3_TO_BBL : 1.0;
  const qUnit = unitMode === 'FIELD' ? 'stb/d' : 'Sm³/d';

  const hist = dca.history.days.map((d: number, i: number) => [+(d / 365.25).toFixed(2), Math.max(1, Math.round(dca.history.oil_rate_sm3d[i] * qMult))]);
  const fcP50 = dca.forecast.days.map((d: number, i: number) => [+(d / 365.25).toFixed(2), Math.max(1, Math.round(dca.forecast.p50_sm3d[i] * qMult))]);
  const fcP10 = dca.forecast.days.map((d: number, i: number) => [+(d / 365.25).toFixed(2), Math.max(1, Math.round(dca.forecast.p10_sm3d[i] * qMult))]);
  const fcP90 = dca.forecast.days.map((d: number, i: number) => [+(d / 365.25).toFixed(2), Math.max(1, Math.round(dca.forecast.p90_sm3d[i] * qMult))]);

  const option: echarts.EChartsOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', axisPointer: { type: 'cross' }, ...TOOLTIP_STYLE },
    toolbox: TOOLBOX,
    legend: { top: 2, left: 8, textStyle: { color: '#94A3B8', fontSize: 10 } },
    grid: { left: 56, right: 20, top: 38, bottom: 52 },
    dataZoom: [
      { type: 'inside' },
      { type: 'slider', height: 14, bottom: 6, borderColor: 'rgba(148,163,184,0.2)', fillerColor: 'rgba(6,182,212,0.18)', textStyle: { color: '#94A3B8', fontSize: 9 } },
    ],
    xAxis: { type: 'value', name: 'Time (Years)', nameLocation: 'middle', nameGap: 20, nameTextStyle: { color: '#64748B', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    yAxis: { type: 'log', name: `Log Rate (${qUnit})`, nameTextStyle: { color: '#94A3B8', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    series: [
      { name: 'Historical', type: 'scatter', symbolSize: 5, data: hist, itemStyle: { color: '#F59E0B' } },
      { name: 'P50 Forecast', type: 'line', smooth: true, showSymbol: false, data: fcP50, lineStyle: { color: '#06B6D4', width: 2.3 } },
      { name: 'P10 High', type: 'line', smooth: true, showSymbol: false, data: fcP10, lineStyle: { color: '#10B981', width: 1.3, type: 'dashed' } },
      { name: 'P90 Low', type: 'line', smooth: true, showSymbol: false, data: fcP90, lineStyle: { color: '#F43F5E', width: 1.3, type: 'dashed' } },
    ],
  };
  return <EChartCanvas option={option} height={height} />;
}

export function TornadoSensitivityChart({ tornado, height = 270 }: { tornado?: any[]; height?: number }) {
  if (!tornado?.length) return <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">No tornado sensitivity data.</div>;
  const rev = [...tornado].reverse();
  const option: echarts.EChartsOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, ...TOOLTIP_STYLE },
    toolbox: TOOLBOX,
    legend: { top: 2, left: 8, textStyle: { color: '#94A3B8', fontSize: 10 } },
    grid: { left: 165, right: 20, top: 34, bottom: 32 },
    xAxis: { type: 'value', name: 'NPV Delta ($MM)', nameLocation: 'middle', nameGap: 20, nameTextStyle: { color: '#64748B', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    yAxis: { type: 'category', data: rev.map((d) => d.driver), axisLine: AXIS_LINE, axisLabel: { color: '#CBD5E1', fontSize: 10 } },
    series: [
      { name: 'Downside', type: 'bar', stack: 'tornado', data: rev.map((d) => d.low_delta_mmusd), itemStyle: { color: '#F43F5E', borderRadius: [3, 0, 0, 3] }, barMaxWidth: 16 },
      { name: 'Upside', type: 'bar', stack: 'tornado', data: rev.map((d) => d.high_delta_mmusd), itemStyle: { color: '#06B6D4', borderRadius: [0, 3, 3, 0] }, barMaxWidth: 16 },
    ],
  };
  return <EChartCanvas option={option} height={height} />;
}

export function OptimizationConvergenceChart({ convergence, height = 270 }: { convergence?: any[]; height?: number }) {
  if (!convergence?.length) return <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">No optimization convergence data.</div>;
  const option: echarts.EChartsOption = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', ...TOOLTIP_STYLE },
    toolbox: TOOLBOX,
    legend: { top: 2, left: 8, textStyle: { color: '#94A3B8', fontSize: 10 } },
    grid: { left: 56, right: 20, top: 34, bottom: 34 },
    xAxis: { type: 'category', data: convergence.map((c) => c.iter), name: 'Evaluation', nameLocation: 'middle', nameGap: 22, nameTextStyle: { color: '#64748B', fontSize: 10 }, axisLine: AXIS_LINE, axisLabel: AXIS_LABEL },
    yAxis: { type: 'value', name: 'NPV ($MM)', nameTextStyle: { color: '#94A3B8', fontSize: 10 }, axisLine: AXIS_LINE, splitLine: SPLIT_LINE, axisLabel: AXIS_LABEL },
    series: [
      { name: 'Candidate NPV', type: 'scatter', symbolSize: 9, data: convergence.map((c) => c.npv_mmusd), itemStyle: { color: '#38BDF8' } },
      { name: 'Best Envelope', type: 'line', step: 'end', showSymbol: false, data: convergence.map((c) => c.best_npv_mmusd), lineStyle: { color: '#F59E0B', width: 2.3 } },
    ],
  };
  return <EChartCanvas option={option} height={height} />;
}
