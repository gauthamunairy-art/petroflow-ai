'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import type { EChartsOption } from 'echarts';
import { ArrowUpRight, Plus, Play, Database, Trash2, FileDown } from 'lucide-react';
import { PetroFlowShell } from '@/components/pf/PetroFlowShell';
import { EChartBox, useChartPalette } from '@/components/pf/EChartBox';
import { Reservoir3DCanvas } from '@/components/pf/Reservoir3DCanvas';
import { AIExplainer } from '@/components/pf/AIExplainer';
import { MathFrac, MathSum, MathSym, MetricFormulaPopover, MetricVariableRow } from '@/components/pf/MetricFormulaPopover';
import { generateForecastSeries } from '@/lib/kestrelDemo';
import { usePFStore } from '@/lib/pfStore';
import { api, fmtCurrencyMM, fmtExactCurrencyMM, fmtExactVolume, fmtRate, fmtVolumeMM } from '@/lib/v2api';

function MiniSparkline({ points, color }: { points: number[]; color: string }) {
  const safe = points.length >= 2 ? points : [1, 2];
  const max = Math.max(...safe);
  const min = Math.min(...safe);
  const coords = safe
    .map((v, i) => {
      const x = (i / (safe.length - 1)) * 74;
      const y = 24 - ((v - min) / (max - min || 1)) * 20;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const fillPath = `M0,26 L${coords.replace(/ /g, ' L')} L74,26 Z`;
  return (
    <svg width="76" height="26" viewBox="0 0 76 26" className="shrink-0 overflow-visible" aria-hidden="true">
      <path d={fillPath} fill={color} fillOpacity="0.16" />
      <polyline points={coords} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function MissionControlScreen() {
  const [pdfBusy, setPdfBusy] = useState(false);
  const pal = useChartPalette();
  const unitMode = usePFStore((s) => s.unitMode);
  const liveStudies = usePFStore((s) => s.liveStudies);
  const publicDatasets = usePFStore((s) => s.publicDatasets);
  const activeStudy = usePFStore((s) => s.activeStudy);
  const activeStudyId = usePFStore((s) => s.activeStudyId);
  const activeGrid = usePFStore((s) => s.activeGrid);
  const activeRuns = usePFStore((s) => s.activeRuns);
  const messages = usePFStore((s) => s.messages);
  const selectStudy = usePFStore((s) => s.selectStudy);
  const deleteStudyById = usePFStore((s) => s.deleteStudyById);
  const setNewStudyModalOpen = usePFStore((s) => s.setNewStudyModalOpen);
  const launchActiveSimulation = usePFStore((s) => s.launchActiveSimulation);
  const backendOnline = usePFStore((s) => s.backendOnline);

  const summary = activeStudy?.summary;
  const optSim = activeStudy?.results?.optimization?.optimal_sim || activeStudy?.results?.simulation;
  const ts = optSim?.timeseries;
  const fallbackForecast = useMemo(() => generateForecastSeries('Base waterflood v3'), []);

  // Build real KPI cards from active backend study with smart K/M/B scaling & formula audit
  const ooipLabel = summary?.ooip_sm3 ? fmtVolumeMM(summary.ooip_sm3, unitMode) : '—';
  const ooipExact = summary?.ooip_sm3 ? fmtExactVolume(summary.ooip_sm3, unitMode) : undefined;
  const rfPct = summary?.recovery_factor != null ? `${(summary.recovery_factor * 100).toFixed(1)}%` : '—';
  const wcPct = summary?.final_water_cut != null ? `${(summary.final_water_cut * 100).toFixed(1)}% final WC` : 'Run simulation';
  const npvVal = summary?.npv_mmusd != null ? fmtCurrencyMM(summary.npv_mmusd) : '—';
  const npvExact = summary?.npv_mmusd != null ? fmtExactCurrencyMM(summary.npv_mmusd) : undefined;
  const speSub =
    summary?.p90_npv_mmusd != null && summary?.p10_npv_mmusd != null
      ? `P90 ${fmtCurrencyMM(summary.p90_npv_mmusd)} · P10 ${fmtCurrencyMM(summary.p10_npv_mmusd)}`
      : 'SPE-PRMS pending';
  const completedCount = liveStudies.filter((s) => s.status === 'COMPLETED').length;

  const assumpMap = useMemo(() => {
    const m: Record<string, number> = {};
    (activeStudy?.assumptions || []).forEach((a) => {
      m[a.key] = a.value;
    });
    return m;
  }, [activeStudy]);

  const optEcon = activeStudy?.results?.optimization?.economics;
  const gm = activeGrid?.grid_meta;

  // Derived live values for symbol-by-symbol formula transparency
  const lenFactor = unitMode === 'FIELD' ? 3.28084 : 1;
  const lenUnit = unitMode === 'FIELD' ? 'ft' : 'm';
  const dxDisp = gm ? (gm.dx_m * lenFactor).toFixed(1) : '—';
  const dyDisp = gm ? (gm.dy_m * lenFactor).toFixed(1) : '—';
  const dzDisp = gm ? (gm.dz_m * lenFactor).toFixed(1) : '—';
  const ntgVal = gm?.ntg_mean ?? 1.0;
  const actVal = gm?.actnum_frac ?? 1.0;
  const poroRaw = gm?.poro_raw_mean ?? (assumpMap.porosity ?? 0.2);
  const swiVal = assumpMap.swi ?? 0.22;
  const boiVal = assumpMap.bo_init ?? 1.25;
  const sorVal = assumpMap.sor ?? 0.22;
  const pvM3 = gm?.pore_vol_m3 ?? (summary?.ooip_sm3 ? (summary.ooip_sm3 * boiVal) / Math.max(0.05, 1 - swiVal) : 0);
  const cumOilSm3 = optSim?.metrics?.cum_oil_sm3 ?? (summary?.ooip_sm3 && summary?.recovery_factor ? summary.ooip_sm3 * summary.recovery_factor : 0);
  const lastOilRate = ts?.oil_rate_sm3d?.length ? ts.oil_rate_sm3d[ts.oil_rate_sm3d.length - 1] : 0;
  const lastWatRate = ts?.water_rate_sm3d?.length ? ts.water_rate_sm3d[ts.water_rate_sm3d.length - 1] : 0;
  const lastOilDisp = fmtRate(lastOilRate, unitMode);
  const lastWatDisp = fmtRate(lastWatRate, unitMode);

  const oilSpark: number[] = useMemo(() => {
    const arr: number[] = ts?.oil_rate_sm3d || [];
    if (arr.length < 4) return [4, 5, 6, 7, 6, 8];
    const step = Math.max(1, Math.floor(arr.length / 8));
    return arr.filter((_, i) => i % step === 0).slice(0, 8);
  }, [ts]);

  const kpis: {
    label: string;
    value: string;
    fullTitle: string;
    sub: string;
    spark: number[];
    formula: {
      meaning: string;
      formulaNode: React.ReactNode;
      pluggedIn?: string;
      exactValue?: string;
      unitNote?: string;
      variables: MetricVariableRow[];
      source: string;
    };
  }[] = [
    {
      label: 'Portfolio studies',
      value: `${liveStudies.length} ${liveStudies.length === 1 ? 'study' : 'studies'}`,
      fullTitle: `${liveStudies.length} studies (${completedCount} simulated, ${publicDatasets.length} public benchmarks)`,
      sub: `${completedCount} simulated · ${publicDatasets.length} datasets`,
      spark: [1, 2, 3, Math.max(3, completedCount), Math.max(4, liveStudies.length)],
      formula: {
        meaning: 'Total reservoir studies currently loaded in your PetroFlow SQLite workspace alongside ready-to-load public benchmarks.',
        formulaNode: (
          <span className="inline-flex items-center gap-1.5">
            <MathSym base="N" sub="studies" />
            <span>=</span>
            <MathSum lower="s = 1" upper="M" />
            <MathSym base="I" sub="active" />
            <span>(s)</span>
          </span>
        ),
        pluggedIn: `${liveStudies.length} loaded studies (${completedCount} completed simulations · ${publicDatasets.length} public datasets available)`,
        exactValue: `${liveStudies.length} studies (${completedCount} simulated)`,
        variables: [
          { symbol: <MathSym base="N" sub="studies" />, name: 'Total studies in SQLite store', value: `${liveStudies.length}` },
          { symbol: <MathSym base="N" sub="sim" />, name: 'Studies with completed 3D run', value: `${completedCount}` },
          { symbol: <MathSym base="N" sub="pub" />, name: 'Bundled public real-field datasets', value: `${publicDatasets.length}` },
          { symbol: <MathSym base="U" upright />, name: 'Active display unit system', value: unitMode === 'FIELD' ? 'FIELD (stb, psia, ft)' : 'METRIC (Sm³, bar, m)' },
        ],
        source: 'PetroFlow Workspace SQLite Store & Bundled Public Benchmarks (Volve, SPE1, SPE9, Norne, Egg Model, Draugen).',
      },
    },
    {
      label: 'Original oil in place',
      value: ooipLabel,
      fullTitle: ooipExact || ooipLabel,
      sub: `${(summary?.active_cells ?? gm?.active_cells ?? 0).toLocaleString()} cells · ${summary?.well_count ?? activeGrid?.wells.length ?? 0} wells`,
      spark: [20, 28, 35, 42, 48, 52],
      formula: {
        meaning: 'Original Oil In Place (OOIP / STOIIP) — total stock-tank oil volume trapped in active net reservoir pores prior to production.',
        formulaNode: (
          <span className="inline-flex items-center gap-1">
            <MathSym base="OOIP" upright />
            <span className="mx-1">=</span>
            <MathFrac
              num={
                <span className="inline-flex items-center gap-0.5">
                  <MathSum lower="i = 1" upper="N" />
                  <span>(</span>
                  <MathSym base="Δx" sub="i" />
                  <span>·</span>
                  <MathSym base="Δy" sub="i" />
                  <span>·</span>
                  <MathSym base="Δz" sub="i" />
                  <span>·</span>
                  <MathSym base="ACTNUM" sub="i" upright />
                  <span>·</span>
                  <MathSym base="NTG" sub="i" upright />
                  <span>·</span>
                  <MathSym base="φ" sub="i" />
                  <span>·(1 − </span>
                  <MathSym base="S" sub="wi" />
                  <span>))</span>
                </span>
              }
              den={<MathSym base="B" sub="oi" />}
            />
          </span>
        ),
        pluggedIn:
          pvM3 > 0
            ? `Pore Vol (${fmtVolumeMM(pvM3, unitMode).replace('stb', 'rb').replace('Sm³', 'rm³')}) × (1 − ${swiVal.toFixed(2)}) ÷ ${boiVal.toFixed(2)} = ${ooipLabel}`
            : undefined,
        exactValue: ooipExact,
        unitNote:
          unitMode === 'FIELD'
            ? 'Units: stb = stock-tank barrels · Mstb = Thousand · MMstb = Million · Bstb = Billion (1 Sm³ = 6.28981 stb).'
            : 'Units: Sm³ = standard cubic meters · kSm³ = Thousand · MMSm³ = Million · BSm³ = Billion.',
        variables: [
          {
            symbol: <MathSym base="N" />,
            name: 'Simulation grid blocks',
            value: gm
              ? `${gm.active_cells.toLocaleString()} (${gm.nx}×${gm.ny}×${gm.nz}${gm.orig_dims && gm.orig_dims[0] !== gm.nx ? ` from ${gm.orig_dims.join('×')}` : ''})`
              : '—',
          },
          { symbol: <MathSym base="Δx, Δy, Δz" />, name: 'Upscaled block size', value: gm ? `${dxDisp} × ${dyDisp} × ${dzDisp} ${lenUnit}` : '—' },
          { symbol: <MathSym base="ACTNUM" upright />, name: 'Active rock cell fraction', value: `${actVal.toFixed(3)} (${(actVal * 100).toFixed(1)}%)` },
          { symbol: <MathSym base="NTG" upright />, name: 'Mean Net-to-Gross ratio', value: `${ntgVal.toFixed(3)} (${(ntgVal * 100).toFixed(1)}%)` },
          { symbol: <MathSym base="φ" />, name: 'Mean rock porosity', value: `${poroRaw.toFixed(3)} (${(poroRaw * 100).toFixed(1)}%)` },
          { symbol: <MathSym base="S" sub="wi" />, name: 'Initial water saturation', value: `${swiVal.toFixed(3)} (oil sat = ${(1 - swiVal).toFixed(3)})` },
          { symbol: <MathSym base="B" sub="oi" />, name: 'Oil formation volume factor', value: `${boiVal.toFixed(2)} ${unitMode === 'FIELD' ? 'rb/stb' : 'rm³/Sm³'}` },
          ...(gm?.owc_m ? [{ symbol: <MathSym base="OWC" upright />, name: 'Oil-Water Contact depth', value: `${(gm.owc_m * lenFactor).toFixed(0)} ${lenUnit}${gm.goc_m ? ` (GOC ${(gm.goc_m * lenFactor).toFixed(0)} ${lenUnit})` : ''}` }] : []),
        ],
        source: 'Volumetric Material Balance on 3D Corner-Point / Cartesian Grid (honoring COORD/ZCORN, ACTNUM, NTG & EQUIL contacts).',
      },
    },
    {
      label: 'Recovery factor',
      value: rfPct,
      fullTitle: `${rfPct} recovery factor (${wcPct})`,
      sub: wcPct,
      spark: oilSpark,
      formula: {
        meaning: 'Fraction of Original Oil In Place (OOIP) recovered over the simulated field life. Final WC is the water cut (% water in total produced liquid) at end of forecast.',
        formulaNode: (
          <span className="inline-flex flex-wrap items-center justify-center gap-3">
            <span className="inline-flex items-center">
              <MathSym base="RF" upright />
              <span className="mx-1">=</span>
              <MathFrac num={<MathSym base="N" sub="p" />} den={<MathSym base="OOIP" upright />} />
              <span className="ml-1">× 100%</span>
            </span>
            <span className="text-slate text-xs">|</span>
            <span className="inline-flex items-center">
              <MathSym base="WC" upright />
              <span className="mx-1">=</span>
              <MathFrac
                num={<MathSym base="q" sub="w" />}
                den={
                  <span>
                    <MathSym base="q" sub="o" /> + <MathSym base="q" sub="w" />
                  </span>
                }
              />
              <span className="ml-1">× 100%</span>
            </span>
          </span>
        ),
        pluggedIn:
          summary?.ooip_sm3 && cumOilSm3
            ? `(${fmtVolumeMM(cumOilSm3, unitMode)} ÷ ${ooipLabel}) × 100% = ${rfPct}`
            : undefined,
        exactValue: summary?.recovery_factor != null ? `${(summary.recovery_factor * 100).toFixed(2)}% (Final WC: ${((summary.final_water_cut ?? 0) * 100).toFixed(1)}%)` : undefined,
        unitNote: 'Units: % of OOIP recovered. Typical waterflood recovery ranges from 20% to 55% depending on permeability heterogeneity & mobility ratio.',
        variables: [
          { symbol: <MathSym base="N" sub="p" />, name: 'Cumulative oil produced', value: cumOilSm3 ? fmtVolumeMM(cumOilSm3, unitMode) : '—' },
          { symbol: <MathSym base="OOIP" upright />, name: 'Original oil in place', value: ooipLabel },
          { symbol: <MathSym base="q" sub="o" />, name: 'End-of-run oil rate', value: `${lastOilDisp.val.toLocaleString()} ${lastOilDisp.unit}` },
          { symbol: <MathSym base="q" sub="w" />, name: 'End-of-run water rate', value: `${lastWatDisp.val.toLocaleString()} ${lastWatDisp.unit}` },
          { symbol: <MathSym base="S" sub="or" />, name: 'Residual oil saturation', value: `${sorVal.toFixed(3)} (${(sorVal * 100).toFixed(1)}%)` },
          { symbol: <MathSym base="μ" sub="o" />, name: 'Oil / Water viscosity', value: `${(assumpMap.oil_visc_cp ?? 1.2).toFixed(2)} cP / ${(assumpMap.water_visc_cp ?? 0.45).toFixed(2)} cP` },
        ],
        source: '3D Two-Phase Darcy Finite-Volume Simulator (TPFA + CFL-adaptive IMPES + Peaceman Well Index).',
      },
    },
    {
      label: 'After-tax NPV (P50)',
      value: npvVal,
      fullTitle: `${npvExact || npvVal} · ${speSub}`,
      sub: speSub,
      spark: [summary?.p90_npv_mmusd ?? 100, summary?.p50_npv_mmusd ?? 180, summary?.npv_mmusd ?? 200, summary?.p10_npv_mmusd ?? 260],
      formula: {
        meaning: 'After-tax Net Present Value (discounted annual net cashflow) with SPE-PRMS P90/P10 uncertainty bounds and §2.1.3 Economic Limit shut-in.',
        formulaNode: (
          <span className="inline-flex items-center gap-0.5">
            <MathSym base="NPV" upright />
            <span className="mx-1">= −</span>
            <MathSym base="CAPEX" sub="0" upright />
            <span className="mx-1">+</span>
            <MathSum lower="t = 1" upper="T" />
            <MathFrac
              num={
                <span>
                  [(<MathSym base="Q" sub="o,t" /><MathSym base="P" sub="o" /> + <MathSym base="Q" sub="g,t" /><MathSym base="P" sub="g" />)(1 − <MathSym base="R" />) − <MathSym base="OPEX" sub="t" upright />](1 − <MathSym base="τ" />)
                </span>
              }
              den={
                <span>
                  (1 + <MathSym base="r" />)<sup>t</sup>
                </span>
              }
            />
          </span>
        ),
        pluggedIn: `Discounted @ ${((assumpMap.discount_rate ?? 0.1) * 100).toFixed(0)}%/yr · Oil $${(assumpMap.oil_price_usd_bbl ?? 75).toFixed(0)}/bbl · Royalty ${((assumpMap.royalty_rate ?? 0.125) * 100).toFixed(1)}% · Tax ${((assumpMap.tax_rate ?? 0.3) * 100).toFixed(0)}% → ${npvVal}`,
        exactValue: npvExact,
        unitNote: 'Units: USD · $K = Thousands · $M = Millions · $B = Billions. P90 = 90% confidence floor; P50 = median; P10 = upside.',
        variables: [
          { symbol: <MathSym base="CAPEX" sub="0" upright />, name: 'Upfront drilling / facilities CAPEX', value: optEcon?.capex_mmusd != null ? fmtCurrencyMM(optEcon.capex_mmusd) : fmtCurrencyMM(assumpMap.well_capex_mmusd ?? 12) },
          { symbol: <MathSym base="P" sub="o" />, name: 'Brent / Crude oil price', value: `$${(assumpMap.oil_price_usd_bbl ?? 75).toFixed(2)}/bbl` },
          { symbol: <MathSym base="P" sub="g" />, name: 'Sales gas price', value: `$${(assumpMap.gas_price_usd_mscf ?? 4.5).toFixed(2)}/Mscf` },
          { symbol: <MathSym base="R" />, name: 'Royalty rate', value: `${(assumpMap.royalty_rate ?? 0.125).toFixed(3)} (${((assumpMap.royalty_rate ?? 0.125) * 100).toFixed(1)}%)` },
          { symbol: <MathSym base="τ" />, name: 'Corporate income tax rate', value: `${(assumpMap.tax_rate ?? 0.3).toFixed(2)} (${((assumpMap.tax_rate ?? 0.3) * 100).toFixed(0)}%)` },
          { symbol: <MathSym base="r" />, name: 'Annual discount rate (WACC)', value: `${(assumpMap.discount_rate ?? 0.1).toFixed(2)} (${((assumpMap.discount_rate ?? 0.1) * 100).toFixed(0)}%/yr)` },
          { symbol: <MathSym base="OPEX" upright />, name: 'Fixed + variable lifting cost', value: `$${(assumpMap.fixed_opex_mmusd_yr ?? 8).toFixed(1)}M/yr + $${(assumpMap.var_oil_opex_usd_bbl ?? 7.5).toFixed(1)}/bbl oil` },
          { symbol: <MathSym base="T" />, name: 'Economic producing horizon', value: optEcon?.economic_limit_yr ? `${optEcon.economic_limit_yr} yr (ELT shut-in)` : `${optEcon?.annual?.length ?? 8} yr` },
        ],
        source: 'SPE-PRMS 2018 Discounted Cashflow & Economic Limit Test (§2.1.3) + 500-Run Monte Carlo Uncertainty.',
      },
    },
  ];

  // Production Snapshot chart: REAL backend timeseries when available!
  const prodOption: EChartsOption = useMemo(() => {
    if (ts && Array.isArray(ts.days) && ts.days.length > 0) {
      const labels = ts.days.map((d: number) => `${Math.round(d / 30.4)}m`);
      const oilSeries = (ts.oil_rate_sm3d || []).map((v: number) => fmtRate(v, unitMode).val);
      const waterSeries = (ts.water_rate_sm3d || []).map((v: number) => fmtRate(v, unitMode).val);
      const rateUnit = unitMode === 'FIELD' ? 'stb/d' : 'Sm³/d';
      return {
        backgroundColor: 'transparent',
        grid: { left: 54, right: 16, top: 28, bottom: 28 },
        tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 11 } },
        legend: { left: 54, top: 0, textStyle: { color: pal.slate, fontSize: 10 } },
        xAxis: {
          type: 'category',
          data: labels,
          axisLine: { lineStyle: { color: pal.grid } },
          axisLabel: { color: pal.slate, fontSize: 10 },
        },
        yAxis: {
          type: 'value',
          name: rateUnit,
          nameTextStyle: { color: pal.slate, fontSize: 10 },
          axisLabel: { color: pal.slate, fontSize: 10 },
          splitLine: { lineStyle: { color: pal.grid } },
        },
        dataZoom: [{ type: 'inside' }],
        series: [
          {
            name: `Oil rate (${rateUnit})`,
            type: 'line',
            data: oilSeries,
            smooth: true,
            symbol: 'none',
            lineStyle: { color: pal.flow, width: 2.4 },
            areaStyle: { color: pal.bandFill },
          },
          {
            name: `Water rate (${rateUnit})`,
            type: 'line',
            data: waterSeries,
            smooth: true,
            symbol: 'none',
            lineStyle: { color: pal.water, width: 1.8 },
          },
        ],
      };
    }

    // Offline synthetic fallback
    return {
      backgroundColor: 'transparent',
      grid: { left: 48, right: 16, top: 28, bottom: 28 },
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 11 } },
      legend: { left: 48, top: 0, textStyle: { color: pal.slate, fontSize: 10 } },
      xAxis: { type: 'category', data: fallbackForecast.months, axisLabel: { color: pal.slate, fontSize: 10, interval: 19 } },
      yAxis: { type: 'value', axisLabel: { color: pal.slate, fontSize: 10 }, splitLine: { lineStyle: { color: pal.grid } } },
      series: [
        { name: 'P50 forecast', type: 'line', data: fallbackForecast.p50, smooth: true, symbol: 'none', lineStyle: { color: pal.flow, width: 2.2 } },
      ],
    };
  }, [ts, unitMode, pal, fallbackForecast]);

  const latestRun = activeRuns[0];
  const activityItems = useMemo(() => {
    const runEvents = (latestRun?.steps || []).map((st) => ({
      time: `${st.duration_s.toFixed(1)}s`,
      text: `${st.label} — ${st.detail || st.status}`,
      tone: st.status === 'DONE' ? ('done' as const) : st.status === 'FAILED' ? ('warn' as const) : ('run' as const),
    }));
    const agentEvents = messages
      .filter((m) => m.role === 'agent')
      .slice(-4)
      .map((m) => ({
        time: m.source ? m.source.split(' ')[0] : 'Agent',
        text: (m.text || '').replace(/[#*`]/g, '').slice(0, 110),
        tone: 'done' as const,
      }));
    return [...runEvents, ...agentEvents].slice(0, 7);
  }, [latestRun, messages]);

  return (
    <PetroFlowShell screen="mission">
      <div className="space-y-4 max-w-[1440px] mx-auto">
        {/* Clean Real Engineering Header (Zero hardcoded persona name) */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-[24px] font-bold tracking-[-0.02em] text-ink leading-tight">
              {activeStudy ? activeStudy.name : 'Mission Control'}
            </h1>
            <p className="text-[12.5px] text-slate mt-0.5">
              {activeStudy
                ? `Field: ${activeStudy.field_name || 'Unassigned'} · Status: ${activeStudy.status} · Solver: ${activeStudy.solver_tier || 'pending'} · Units: ${unitMode}`
                : backendOnline
                ? 'Select a study below or click + New Study to upload field data or load an Equinor Volve / SPE9 / SPE1 / Norne benchmark.'
                : 'Offline preview mode — start FastAPI backend to load live studies and run 3D simulations.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setNewStudyModalOpen(true)}
              className="pf-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Study / Upload Data</span>
            </button>
            {activeStudy?.results && (
              <button
                type="button"
                disabled={pdfBusy}
                onClick={async () => {
                  setPdfBusy(true);
                  try {
                    await api.downloadFullPdfReport(activeStudy.id, activeStudy.name);
                  } finally {
                    setPdfBusy(false);
                  }
                }}
                className="pf-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs border-gold/50 text-gold hover:bg-gold hover:text-on-flow disabled:opacity-50"
                title="Download complete executive & technical PDF report (3D models, charts, history match, OPM & Agent decisions)"
              >
                <FileDown className={`h-3.5 w-3.5 ${pdfBusy ? 'pf-breathe' : ''}`} />
                <span>{pdfBusy ? 'Generating Report...' : 'Export Full Report (PDF)'}</span>
              </button>
            )}
            {activeStudy && activeStudy.qc?.is_complete && (
              <button
                type="button"
                onClick={() => launchActiveSimulation('full_fdp')}
                className="pf-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Run 3D Simulation</span>
              </button>
            )}
          </div>
        </div>

        {/* 4 Live Study KPI Cards — uniform font, complete units, zero truncation, clickable fx formula audit */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {kpis.map((kpi) => (
            <div key={kpi.label} className="pf-card px-4 py-3.5 flex flex-col justify-between gap-1.5" title={kpi.fullTitle}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate">{kpi.label}</span>
                <MetricFormulaPopover
                  title={kpi.label}
                  meaning={kpi.formula.meaning}
                  formulaNode={kpi.formula.formulaNode}
                  pluggedIn={kpi.formula.pluggedIn}
                  exactValue={kpi.formula.exactValue}
                  unitNote={kpi.formula.unitNote}
                  variables={kpi.formula.variables}
                  source={kpi.formula.source}
                  screen="mission"
                />
              </div>
              <div className="flex items-end justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-display text-[20px] sm:text-[21px] font-bold tracking-[-0.02em] text-flow-soft tabular-nums leading-tight whitespace-nowrap">
                    {kpi.value}
                  </div>
                  <div className="text-[10.5px] text-slate mt-1 leading-snug">{kpi.sub}</div>
                </div>
                <MiniSparkline points={kpi.spark} color={pal.gold} />
              </div>
            </div>
          ))}
        </div>

        {/* Row 1: Real 3D Reservoir Overview + Real Production Snapshot */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="pf-card p-3.5 flex flex-col">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-[13px] font-semibold text-ink truncate">
                  {activeStudy ? `${activeStudy.field_name || activeStudy.name} — 3D reservoir model` : '3D reservoir overview'}
                </h2>
                <AIExplainer
                  title="3D Reservoir Model Overview"
                  whatItIs="Live 3D finite-volume corner-point grid showing structural elevation, porosity distribution, fault offsets, and active producer/injector trajectories."
                  howItHelps="Helps subsurface teams visually identify un-swept oil pockets, fault compartmentalization, and injector-to-producer spacing before committing infill CAPEX."
                  screen="mission"
                  contextSummary={{
                    study: activeStudy?.name || 'Demo',
                    grid: activeGrid ? `${activeGrid.grid_meta.nx}x${activeGrid.grid_meta.ny}x${activeGrid.grid_meta.nz}` : 'Preview',
                    wells: activeGrid?.wells.length ?? summary?.well_count ?? 0,
                    ooip: ooipLabel,
                  }}
                />
                <Link
                  href="/workspace/model-3d"
                  className="inline-flex items-center gap-0.5 text-[11px] text-slate hover:text-flow-soft shrink-0"
                >
                  <span>Full 3D</span>
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>
              <span
                className="rounded-full px-2.5 py-0.5 text-[10px] font-mono font-medium shrink-0"
                style={{ backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }}
              >
                {activeGrid ? `${activeGrid.grid_meta.nx}×${activeGrid.grid_meta.ny}×${activeGrid.grid_meta.nz}` : 'Porosity'}
              </span>
            </div>
            <div className="h-[268px] w-full rounded-[10px] overflow-hidden border border-line">
              <Reservoir3DCanvas liveGrid={activeGrid} property="porosity" compact autoRotate stageMode="theme-adaptive" />
            </div>
          </div>

          <div className="pf-card p-3.5">
            <EChartBox
              title={ts ? 'Simulated field oil & water rates' : 'Production snapshot'}
              option={prodOption}
              height={268}
              toolbar
              explainScreen="mission"
              explainer={{
                whatItIs: 'Simulated field oil production and water breakthrough rates generated by the 3D TPFA-IMPES black-oil reservoir engine.',
                howItHelps: 'Reveals peak rate sustainability, decline steepness, and waterflood breakthrough timing so engineers can optimize injection balance and infill timing.',
                contextSummary: {
                  study: activeStudy?.name || 'Demo',
                  recovery_factor: rfPct,
                  final_water_cut: wcPct,
                  npv_p50: npvVal,
                },
              }}
              explainPrompt={`Explain the simulated oil and water production profile for "${activeStudy?.name || 'this study'}" and recommend actions to improve recovery.`}
            />
          </div>
        </div>

        {/* Row 2: Live Portfolio Studies Table + Real Run & Agent Activity Feed */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="pf-card p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <h2 className="text-[13px] font-semibold text-ink">Active studies (SQLite store)</h2>
                <AIExplainer
                  title="Study Portfolio Table"
                  whatItIs="All live reservoir & field development studies persisted in the PetroFlow SQLite backend, including real benchmarks (Volve, SPE9, SPE1, Norne) and uploaded decks."
                  howItHelps="Click any study row to switch the entire workstation (3D grid, charts, well logs, economics, and persistent Agent memory) to that asset."
                  screen="mission"
                  contextSummary={{ total_studies: liveStudies.length, completed: completedCount }}
                />
              </div>
              <button
                type="button"
                onClick={() => setNewStudyModalOpen(true)}
                className="text-[11px] font-semibold text-flow-soft hover:underline"
              >
                + New / Benchmark
              </button>
            </div>

            {liveStudies.length === 0 ? (
              <div className="rounded-[10px] border border-dashed border-line-strong p-5 text-center space-y-2">
                <Database className="mx-auto h-5 w-5 text-slate" />
                <div className="text-xs text-ink font-medium">No studies in workspace yet</div>
                <button
                  type="button"
                  onClick={() => setNewStudyModalOpen(true)}
                  className="pf-btn-primary px-4 py-1.5 text-xs"
                >
                  Upload Files or Load Equinor Volve / SPE9
                </button>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
                {liveStudies.map((st) => {
                  const selected = st.id === activeStudyId;
                  return (
                    <div
                      key={st.id}
                      className={`flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 transition-colors ${
                        selected ? 'bg-raised border border-flow/40' : 'hover:bg-raised/70 border border-transparent'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectStudy(st.id)}
                        className="flex-1 min-w-0 text-left"
                      >
                        <div className="text-xs font-semibold text-ink truncate">{st.name}</div>
                        <div className="text-[10px] text-slate truncate font-mono">
                          {st.field_name || st.data_kind} · {st.summary?.well_count ?? 0} wells ·{' '}
                          {st.summary?.npv_mmusd != null ? `NPV ${fmtCurrencyMM(st.summary.npv_mmusd)}` : 'Not simulated'}
                        </div>
                      </button>

                      <span
                        className="rounded-full px-2 py-0.5 text-[9px] font-mono font-semibold shrink-0"
                        style={
                          st.status === 'COMPLETED'
                            ? { backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }
                            : st.status === 'BLOCKED'
                            ? { backgroundColor: 'var(--c-chip-err-bg)', color: 'var(--c-chip-err-fg)' }
                            : { backgroundColor: 'var(--c-chip-warn-bg)', color: 'var(--c-chip-warn-fg)' }
                        }
                      >
                        {st.status}
                      </span>

                      <button
                        type="button"
                        onClick={() => deleteStudyById(st.id)}
                        aria-label={`Delete study ${st.name}`}
                        title="Delete study"
                        className="p-1 text-slate hover:text-fault transition-colors shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Live Run & Agent Activity Feed */}
          <div className="pf-card p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <h2 className="text-[13px] font-semibold text-ink">Execution &amp; Agent Audit Trail</h2>
                <AIExplainer
                  title="Execution & Agent Audit Trail"
                  whatItIs="Live chronological trace of workflow stages (Ingest, QC, Physics, 3D Solver, Optimization) and verified Agent tool actions for the active study."
                  howItHelps="Provides full SPE-PRMS auditability so every simulation run and AI decision can be traced to its exact inputs."
                  screen="mission"
                  contextSummary={{ active_study: activeStudy?.name || 'None', run_status: latestRun?.status || 'NONE' }}
                />
              </div>
              <Link href="/workspace/agent-plan" className="text-[11px] text-flow-soft hover:underline">
                View full plan
              </Link>
            </div>
            <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
              {activityItems.length === 0 ? (
                <div className="text-xs text-slate py-4">
                  No workflow executions recorded for this study yet. Click <strong>Run 3D Simulation</strong> or ask PetroFlow Agent to take charge.
                </div>
              ) : (
                activityItems.map((item, idx) => (
                  <div key={idx} className="flex items-start gap-2.5">
                    <span
                      className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                      style={{
                        backgroundColor:
                          item.tone === 'warn' ? 'var(--c-fault)' : item.tone === 'run' ? 'var(--c-gold)' : 'var(--c-flow)',
                      }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="font-mono text-[10px] text-slate">{item.time}</div>
                      <div className="text-[12px] text-ink leading-snug">{item.text}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </PetroFlowShell>
  );
}
