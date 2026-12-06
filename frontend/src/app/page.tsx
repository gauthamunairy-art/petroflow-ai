'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  CheckCircle2,
  Sun,
  Moon,
  Send,
  Upload,
  Database,
  ShieldCheck,
  Brain,
  Box,
  Layers,
  Sparkles,
} from 'lucide-react';
import { StrataBackdrop, StrataLogo } from '@/components/pf/StrataLogo';
import { GridProperty, Reservoir3DCanvas } from '@/components/pf/Reservoir3DCanvas';
import { NewStudyModal } from '@/components/pf/NewStudyModal';
import { usePFStore } from '@/lib/pfStore';
import { api } from '@/lib/v2api';

const BENCHMARK_CARDS = [
  {
    id: 'opm_spe9',
    name: 'SPE9 Waterflood Benchmark',
    region: '26 Wells · 9,000 Cells · ECLIPSE .DATA',
    detail: 'Classic dipping heterogeneous black-oil waterflood with 25 producers and 1 corner injector.',
  },
  {
    id: 'volve_excel',
    name: 'Equinor Volve Field (North Sea)',
    region: 'Real Offshore Daily Production · Excel',
    detail: 'Actual Norwegian Continental Shelf production history with DCA, CRM, and infill screening.',
  },
  {
    id: 'opm_spe1',
    name: 'SPE1 Gas Injection Benchmark',
    region: '3-Layer Black-Oil · Gas Cap Drive',
    detail: 'Live gas injection and dissolved gas-oil ratio (Rs) dynamics under high pressure.',
  },
  {
    id: 'opm_norne',
    name: 'Norne Field Model',
    region: 'Norwegian Sea · Real Corner-Point Grid',
    detail: 'Multi-fault offshore oil & gas sector model from Equinor open subsurface release.',
  },
];

const AGENT_STARTER_QUESTIONS = [
  'Explain what is happening in this 3D model and bring the live 3D reservoir & production graph here.',
  'Compare Do-Nothing Base, Waterflood Infill, ESP Lift, and CO2-EOR Hybrid FDP scenarios.',
  'Run Nodal Analysis & ESP Artificial Lift screening and explain operating BHP.',
  'Search the web for SPE-PRMS 2018 P90/P50/P10 reserves classification standards.',
];

export default function LandingPage() {
  const router = useRouter();
  const theme = usePFStore((s) => s.theme);
  const toggleTheme = usePFStore((s) => s.toggleTheme);
  const bootstrapBackend = usePFStore((s) => s.bootstrapBackend);
  const backendOnline = usePFStore((s) => s.backendOnline);
  const liveStudies = usePFStore((s) => s.liveStudies);
  const activeGrid = usePFStore((s) => s.activeGrid);
  const activeStudy = usePFStore((s) => s.activeStudy);
  const setNewStudyModalOpen = usePFStore((s) => s.setNewStudyModalOpen);
  const loadLiveStudies = usePFStore((s) => s.loadLiveStudies);
  const selectStudy = usePFStore((s) => s.selectStudy);
  const setAgentExpanded = usePFStore((s) => s.setAgentExpanded);
  const sendMessage = usePFStore((s) => s.sendMessage);

  const isLight = theme === 'light';

  const [heroProp, setHeroProp] = useState<GridProperty>('sw');
  const [selectedDecision, setSelectedDecision] = useState(0);
  const [quickPrompt, setQuickPrompt] = useState('');
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);

  useEffect(() => {
    bootstrapBackend();
  }, [bootstrapBackend]);

  const handleLaunchBenchmark = async (datasetId: string) => {
    if (!backendOnline) {
      router.push('/workspace');
      return;
    }
    setLaunchingId(datasetId);
    setLaunchError(null);
    try {
      const res = await api.createFromDataset(datasetId, true);
      await loadLiveStudies();
      await selectStudy(res.study.id);
      router.push('/workspace');
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : 'Unable to launch benchmark');
    } finally {
      setLaunchingId(null);
    }
  };

  const handleAskInStudio = async (promptText: string) => {
    const q = promptText.trim();
    if (!q) return;
    setAgentExpanded(true);
    router.push('/workspace');
    setTimeout(() => {
      sendMessage('mission', q);
    }, 350);
  };

  const decisionOptions = [
    'Compare 4 FDP Scenarios (Base vs Infill vs ESP vs CO2-EOR)',
    'Run Nodal Analysis & ESP Artificial Lift Screening',
    'Stress-test after-tax NPV if Brent crude drops to $55/bbl',
  ];

  return (
    <div
      className={`min-h-screen transition-colors duration-300 ${
        isLight
          ? 'bg-[#FFFFFF] text-[#0E1B14] selection:bg-[#009A44]/20 selection:text-[#00562C]'
          : 'bg-[#050506] text-[#F2F4F8] selection:bg-[#F2E2AA]/25 selection:text-white'
      }`}
    >
      {/* Sticky Glass Nav (72px) */}
      <header
        className={`sticky top-0 z-40 h-[72px] border-b backdrop-blur-md transition-colors duration-300 ${
          isLight ? 'border-[#DCE6DF] bg-white/90' : 'border-white/10 bg-[#050506]/85'
        }`}
      >
        <div className="mx-auto flex h-full max-w-[1360px] items-center justify-between px-5 lg:px-8">
          <Link href="/" className="flex items-center gap-2.5">
            <StrataLogo size={32} />
            <span className={`font-display text-[17px] font-bold tracking-tight ${isLight ? 'text-[#0E1B14]' : 'text-[#F2F4F8]'}`}>
              PetroFlow AI
            </span>
          </Link>

          <nav aria-label="Landing sections" className={`hidden md:flex items-center gap-7 text-[13px] ${isLight ? 'text-[#4F6157]' : 'text-[#8A90A0]'}`}>
            <a href="#workflow" className={isLight ? 'hover:text-[#00562C] transition-colors' : 'hover:text-[#F2F4F8] transition-colors'}>
              Autonomous Workflow
            </a>
            <a href="#benchmarks" className={isLight ? 'hover:text-[#00562C] transition-colors' : 'hover:text-[#F2F4F8] transition-colors'}>
              Live Benchmarks
            </a>
            <a href="#architecture" className={isLight ? 'hover:text-[#00562C] transition-colors' : 'hover:text-[#F2F4F8] transition-colors'}>
              Physics &amp; Security
            </a>
            <Link href="/workspace/model-3d" className={isLight ? 'hover:text-[#00562C] transition-colors' : 'hover:text-[#F2F4F8] transition-colors'}>
              3D Viewer
            </Link>
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isLight ? 'Switch to Obsidian Gold dark theme' : 'Switch to Daylight white and green theme'}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                isLight
                  ? 'border-[#DCE6DF] bg-[#EEF4F0] text-[#0E1B14] hover:border-[#009A44]'
                  : 'border-[#26262C] bg-[#0C0C0F] text-[#F2F4F8] hover:border-[#F2E2AA]/60'
              }`}
            >
              {isLight ? (
                <>
                  <Moon className="h-3.5 w-3.5 text-[#009A44]" aria-hidden="true" />
                  <span className="hidden sm:inline">Obsidian</span>
                </>
              ) : (
                <>
                  <Sun className="h-3.5 w-3.5 text-[#F2C94C]" aria-hidden="true" />
                  <span className="hidden sm:inline">Daylight</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setNewStudyModalOpen(true)}
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                isLight
                  ? 'border-[#C3D5C9] bg-white text-[#0E1B14] hover:border-[#009A44]'
                  : 'border-[#35353E] bg-[#0C0C0F] text-[#F2F4F8] hover:border-[#F2E2AA]'
              }`}
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Upload Data</span>
            </button>

            <Link
              href="/workspace"
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition-all hover:brightness-105 ${
                isLight ? 'bg-[#009A44] text-white' : 'bg-[#F2E2AA] text-[#05060A]'
              }`}
              style={{
                boxShadow: isLight ? '0 6px 20px rgba(0, 154, 68, 0.24)' : '0 0 24px rgba(242, 226, 170, 0.25)',
              }}
            >
              <span>Launch Workspace</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      {/* =====================================================================
          SECTION 1 — HERO (Obsidian Gold Dark vs Daylight White & Green)
         ===================================================================== */}
      <section
        className={`relative overflow-hidden pt-12 pb-20 lg:pt-16 lg:pb-24 transition-colors duration-300 ${
          isLight ? 'bg-gradient-to-b from-[#FFFFFF] via-[#F6FAF7] to-[#EEF4F0]' : 'bg-[#050506]'
        }`}
      >
        <StrataBackdrop className={isLight ? 'text-[#009A44]' : 'text-[#F2E2AA]'} />
        <div
          className="pointer-events-none absolute -top-24 right-[10%] h-[520px] w-[520px] rounded-full blur-[120px]"
          style={{
            background: isLight
              ? 'radial-gradient(circle, rgba(0,154,68,0.14) 0%, rgba(155,213,43,0.10) 50%, transparent 75%)'
              : 'radial-gradient(circle, rgba(242,226,170,0.14) 0%, rgba(34,211,238,0.06) 55%, transparent 75%)',
          }}
          aria-hidden="true"
        />

        <div className="relative mx-auto grid max-w-[1360px] grid-cols-1 lg:grid-cols-12 gap-10 items-center px-5 lg:px-8">
          {/* Columns 1–5: Copy & Direct Actions */}
          <div className="lg:col-span-5 space-y-6">
            <div
              className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs ${
                isLight ? 'border-[#DCE6DF] bg-white text-[#00562C]' : 'border-[#26262C] bg-[#0C0C0F] text-[#F8EFD2]'
              }`}
            >
              <span className={`h-2 w-2 rounded-full pf-breathe ${isLight ? 'bg-[#009A44]' : 'bg-[#F2C94C]'}`} aria-hidden="true" />
              <span>
                {backendOnline
                  ? `Live Engine Connected · ${liveStudies.length} studies · 17 engineering tools`
                  : '17-Tool Autonomous Reservoir Engine · SPE-PRMS Compliant'}
              </span>
            </div>

            <h1
              className={`font-display text-[clamp(2.35rem,4.0vw,4.0rem)] font-bold leading-[1.06] tracking-[-0.025em] ${
                isLight ? 'text-[#0E1B14]' : 'text-[#F2F4F8]'
              }`}
            >
              Agentic reservoir
              <br />
              simulation built on
              <br />
              <span className={isLight ? 'text-[#009A44]' : 'text-[#F8EFD2]'}>verified physics.</span>
            </h1>

            <p className={`max-w-[54ch] text-[15.5px] leading-[1.65] ${isLight ? 'text-[#4F6157]' : 'text-[#8A90A0]'}`}>
              Upload ECLIPSE/OPM decks, LAS well logs, or Excel production histories. PetroFlow AI runs automated field QC,
              solves 3D TPFA-IMPES flow simulation, ranks infill wells, computes 500-realization SPE-PRMS economics, and
              explains every result inside a full-screen Agent Studio.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/workspace"
                className={`inline-flex h-[48px] items-center gap-2 rounded-full px-6 text-sm font-semibold transition-all hover:brightness-105 ${
                  isLight ? 'bg-[#009A44] text-white' : 'bg-[#F2E2AA] text-[#05060A]'
                }`}
                style={{
                  boxShadow: isLight ? '0 8px 26px rgba(0, 154, 68, 0.28)' : '0 0 30px rgba(242, 226, 170, 0.28)',
                }}
              >
                <span>Open Mission Control</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={() => setNewStudyModalOpen(true)}
                className={`inline-flex h-[48px] items-center gap-2 rounded-full border px-6 text-sm font-medium transition-colors ${
                  isLight
                    ? 'border-[#C3D5C9] bg-white text-[#0E1B14] hover:border-[#009A44] hover:text-[#00562C]'
                    : 'border-[#35353E] bg-[#0C0C0F] text-[#F2F4F8] hover:border-[#F2E2AA]'
                }`}
              >
                <Upload className={`h-4 w-4 ${isLight ? 'text-[#009A44]' : 'text-[#F2E2AA]'}`} aria-hidden="true" />
                <span>Upload Field Data</span>
              </button>
            </div>

            {/* Real Upstream Standards & Formats Row (Zero fake company names) */}
            <div className={`pt-4 border-t ${isLight ? 'border-[#DCE6DF]' : 'border-white/10'}`}>
              <div className={`text-[11px] mb-2.5 ${isLight ? 'text-[#6C7D73]' : 'text-[#646A78]'}`}>
                Native upstream file formats &amp; engineering standards
              </div>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px]">
                {['ECLIPSE .DATA / .INC', 'GRDECL Grids', 'LAS 2.0 Logs', 'SPE-PRMS P90/P50/P10', 'OPM Flow Ready'].map((tag) => (
                  <span
                    key={tag}
                    className={`rounded-full border px-2.5 py-1 ${
                      isLight
                        ? 'border-[#DCE6DF] bg-white text-[#00562C]'
                        : 'border-[#26262C] bg-[#0C0C0F] text-[#8A90A0]'
                    }`}
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Columns 6–12: Interactive Live 3D Stage with Real Property Toggle */}
          <div className="lg:col-span-7 relative">
            <div
              className={`relative h-[400px] sm:h-[520px] w-full rounded-[22px] border overflow-hidden transition-colors duration-300 ${
                isLight
                  ? 'border-[#DCE6DF] bg-[#EEF4F0] shadow-[0_18px_48px_rgba(0,60,30,0.09)]'
                  : 'border-[#26262C] bg-[#050506]'
              }`}
            >
              <Reservoir3DCanvas
                liveGrid={activeGrid}
                property={heroProp}
                autoRotate
                showFaults
                showWells
                showFootprint
                stageMode="theme-adaptive"
              />

              {/* Top-Left Interactive Property Switcher */}
              <div
                className={`absolute top-3 left-3 right-3 sm:top-4 sm:left-4 sm:right-auto z-20 rounded-[14px] p-2.5 sm:p-3 space-y-2 ${
                  isLight ? 'pf-glass text-[#0E1B14]' : 'pf-glass-dark'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span
                    title={activeStudy ? activeStudy.name : 'Live 3D Corner-Point Block'}
                    className={`truncate max-w-[210px] text-[11px] font-semibold ${isLight ? 'text-[#00562C]' : 'text-[#F8EFD2]'}`}
                  >
                    {activeStudy ? activeStudy.name.replace(/\s*\([^)]*\)\s*$/, '') : 'Live 3D Corner-Point Block'}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[9.5px] font-semibold ${
                      isLight ? 'bg-[#E2F5EA] text-[#006B31]' : 'bg-[#12463E] text-[#7EE7D1]'
                    }`}
                  >
                    Interactive
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      { id: 'sw', label: 'Water Sat (Sw)' },
                      { id: 'porosity', label: 'Porosity' },
                      { id: 'permeability', label: 'Perm Kx' },
                      { id: 'pressure', label: 'Pressure' },
                    ] as { id: GridProperty; label: string }[]
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setHeroProp(p.id)}
                      className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] transition-colors ${
                        heroProp === p.id
                          ? isLight
                            ? 'bg-[#009A44] text-white font-semibold'
                            : 'bg-[#F2E2AA] text-[#05060A] font-semibold'
                          : isLight
                          ? 'bg-[#EEF4F0] text-[#4F6157] hover:text-[#0E1B14]'
                          : 'bg-[#151519] text-[#8A90A0] hover:text-white'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Top-Right Grounded Metrics Pill (desktop/tablet) */}
              <div
                className={`hidden sm:block absolute top-4 right-4 z-20 rounded-[14px] px-3.5 py-2.5 text-right ${
                  isLight ? 'pf-glass' : 'pf-glass-dark'
                }`}
              >
                <div className={`text-[10px] ${isLight ? 'text-[#4F6157]' : 'text-[#8A90A0]'}`}>
                  {activeStudy?.summary?.recovery_factor != null ? 'Active Study RF' : 'Verification Critic'}
                </div>
                <div className={`font-display text-lg font-bold tabular-nums ${isLight ? 'text-[#009A44]' : 'text-[#22D3EE]'}`}>
                  {activeStudy?.summary?.recovery_factor != null
                    ? `${(activeStudy.summary.recovery_factor * 100).toFixed(1)}% RF`
                    : '100% Grounded'}
                </div>
              </div>

              {/* Bottom-Right Live Action Card */}
              <div
                className={`absolute bottom-3 left-3 right-3 sm:bottom-4 sm:left-auto sm:right-4 z-20 sm:w-[265px] rounded-[14px] p-2.5 sm:p-3 space-y-1.5 sm:space-y-2 ${
                  isLight ? 'pf-glass' : 'pf-glass-dark'
                }`}
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className={`font-semibold ${isLight ? 'text-[#00562C]' : 'text-[#F8EFD2]'}`}>
                    3D TPFA-IMPES Solver
                  </span>
                  <span className={`font-mono text-[10px] ${isLight ? 'text-[#4F6157]' : 'text-[#8A90A0]'}`}>
                    {activeGrid ? `${activeGrid.grid_meta.nx}×${activeGrid.grid_meta.ny}×${activeGrid.grid_meta.nz}` : 'Orbit / Zoom'}
                  </span>
                </div>
                <p className={`text-[10.5px] leading-snug ${isLight ? 'text-[#4F6157]' : 'text-[#8A90A0]'}`}>
                  Drag to orbit, scroll to zoom, or open the full 3D Model screen for I/J/K cross-section slicing.
                </p>
                <Link
                  href="/workspace/model-3d"
                  className={`block w-full rounded-full py-1.5 text-center text-[11px] font-semibold transition-all hover:brightness-105 ${
                    isLight ? 'bg-[#009A44] text-white' : 'bg-[#F2E2AA] text-[#05060A]'
                  }`}
                >
                  Inspect Full 3D Workstation
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 2 — AUTONOMOUS 3-STEP WORKFLOW (Real Tools & Interactive Launch)
         ===================================================================== */}
      <section
        id="workflow"
        className="bg-[#EEF4F0] text-[#0E1B14] py-20 lg:py-24 border-y border-[#DCE6DF]"
      >
        <div className="mx-auto max-w-[1360px] px-5 lg:px-8 space-y-12">
          <div className="text-center max-w-[760px] mx-auto space-y-3">
            <h2 className="font-display text-[clamp(1.95rem,3.3vw,3.0rem)] font-bold tracking-[-0.02em] leading-[1.1] text-[#0E1B14]">
              You drop raw field data.
              <br />
              <span className={isLight ? 'text-[#00562C]' : 'text-[#4F6157]'}>
                The agent audits, simulates, and shows every calculation.
              </span>
            </h2>
            <p className="text-[15px] text-[#4F6157]">
              Every tool call, thinking step, and physics check is recorded in persistent SQLite memory and audited by a numeric groundedness critic.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Step 1: Ingest & Audit */}
            <div className="rounded-[24px] border border-[#DCE6DF] bg-white p-6 flex flex-col justify-between gap-5">
              <div className="space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#009A44] text-xs font-bold text-white">
                    1
                  </span>
                  <h3 className="font-display text-lg font-bold text-[#0E1B14]">Ingest &amp; Auto-QC</h3>
                </div>
                <p className="text-xs leading-relaxed text-[#4F6157]">
                  Drop ECLIPSE/OPM decks, LAS well logs, Excel production workbooks, PDFs, or ZIP archives. PetroFlow checks units, missing INCLUDEs, and security rules automatically.
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5 font-mono text-[10px] text-[#4F6157]">
                  <span className="rounded-full bg-[#EEF4F0] px-2.5 py-0.5">SPE9.DATA</span>
                  <span className="rounded-full bg-[#EEF4F0] px-2.5 py-0.5">Volve_Daily.xlsx</span>
                  <span className="rounded-full bg-[#EEF4F0] px-2.5 py-0.5">15_9-F-11A.las</span>
                  <span className="rounded-full bg-[#EEF4F0] px-2.5 py-0.5">GRID.GRDECL</span>
                </div>
                <div className="rounded-[8px] border border-[#DCE6DF] bg-[#F7FAF8] px-3 py-2 font-mono text-[10.5px] text-[#0E1B14] flex justify-between">
                  <span>● audit_study_workspace</span>
                  <span className="text-[#009A44] font-semibold">VERIFIED</span>
                </div>
                <div className="rounded-[8px] border border-[#DCE6DF] bg-[#F7FAF8] px-3 py-2 font-mono text-[10.5px] text-[#0E1B14] flex justify-between">
                  <span>● block_pyaction_&_zip_slip</span>
                  <span className="text-[#009A44] font-semibold">SAFE</span>
                </div>
                <div className="rounded-[8px] border border-[#DCE6DF] bg-[#F7FAF8] px-3 py-2 font-mono text-[10.5px] text-[#0E1B14] flex justify-between">
                  <span>● detect_missing_includes</span>
                  <span className="text-[#009A44] font-semibold">0 GAPS</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setNewStudyModalOpen(true)}
                className="w-full rounded-full border border-[#009A44] py-2 text-xs font-semibold text-[#00562C] hover:bg-[#009A44] hover:text-white transition-colors"
              >
                Upload Files Now
              </button>
            </div>

            {/* Step 2: Simulate & Orchestrate */}
            <div
              className={`rounded-[18px] border p-6 flex flex-col justify-between gap-5 transition-colors ${
                isLight ? 'border-[#004422] bg-[#00562C] text-white' : 'border-[#26262C] bg-[#050506] text-[#F2F4F8]'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${
                      isLight ? 'bg-[#9BD52B] text-[#0E1B14]' : 'bg-[#009A44] text-white'
                    }`}
                  >
                    2
                  </span>
                  <h3 className="font-display text-lg font-bold">Simulate &amp; Orchestrate</h3>
                </div>
                <p className={`text-xs leading-relaxed ${isLight ? 'text-[#D3E7DA]' : 'text-[#8A90A0]'}`}>
                  Deterministic physics engines run in sequence—never asking an LLM to guess a single reservoir number.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { title: 'Black-Oil PVT & BL', sub: 'Standing / Welge', tone: 'done' },
                  { title: '3D TPFA-IMPES', sub: 'Finite-Volume 3D', tone: 'done' },
                  { title: 'Infill Sweet-Spots', sub: '26-well ranking', tone: 'run' },
                  { title: 'SPE-PRMS 500x MC', sub: 'P90 ≤ P50 ≤ P10', tone: 'done' },
                  { title: 'Nodal & ESP Lift', sub: 'Vogel + Beggs-Brill', tone: 'done' },
                  { title: 'Deliverables', sub: '.INC Patch + PDF', tone: 'done' },
                ].map((node) => (
                  <div
                    key={node.title}
                    className={`rounded-[10px] p-2.5 ${
                      node.tone === 'run'
                        ? isLight
                          ? 'bg-[#9BD52B] text-[#0E1B14]'
                          : 'bg-[#F2C94C] text-[#05060A]'
                        : isLight
                        ? 'bg-white/95 text-[#0E1B14]'
                        : 'bg-[#F2E2AA] text-[#05060A]'
                    }`}
                  >
                    <div className="text-[11px] font-bold leading-tight">{node.title}</div>
                    <div className="mt-1 font-mono text-[10px] opacity-80">{node.sub}</div>
                  </div>
                ))}
              </div>

              <Link
                href="/workspace/agent-plan"
                className={`block w-full rounded-full py-2 text-center text-xs font-semibold transition-colors ${
                  isLight ? 'bg-[#9BD52B] text-[#0E1B14] hover:brightness-105' : 'bg-[#F2E2AA] text-[#05060A] hover:brightness-105'
                }`}
              >
                Inspect 17-Tool Execution Graph
              </Link>
            </div>

            {/* Step 3: Decide with Full-Screen Agent Studio */}
            <div className="rounded-[24px] border border-[#DCE6DF] bg-white p-6 flex flex-col justify-between gap-5">
              <div className="space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#009A44] text-xs font-bold text-white">
                    3
                  </span>
                  <h3 className="font-display text-lg font-bold text-[#0E1B14]">Ask &amp; Decide in Studio</h3>
                </div>
                <p className="text-xs leading-relaxed text-[#4F6157]">
                  Pick a real engineering question below to launch the Full-Screen Agent Studio with live thinking trails and inline 3D/chart widgets.
                </p>
              </div>

              <div className="space-y-2 text-[11px]">
                {decisionOptions.map((opt, idx) => (
                  <label
                    key={opt}
                    className={`flex cursor-pointer items-center gap-2 rounded-[10px] border px-3 py-2.5 transition-colors ${
                      selectedDecision === idx
                        ? 'border-[#009A44] bg-[#E2F5EA]/60 text-[#0E1B14] font-semibold'
                        : 'border-[#DCE6DF] bg-[#F8FBF9] text-[#4F6157]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="landing-action"
                      checked={selectedDecision === idx}
                      onChange={() => setSelectedDecision(idx)}
                      className="accent-[#009A44]"
                    />
                    <span>{opt}</span>
                  </label>
                ))}
              </div>

              <button
                type="button"
                onClick={() => handleAskInStudio(decisionOptions[selectedDecision] || decisionOptions[0]!)}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-[#009A44] py-2 text-xs font-semibold text-white hover:brightness-105 transition-all"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Run in Full-Screen Agent Studio</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 3 — REAL PUBLIC OIL & GAS BENCHMARKS + LIVE WORKSPACE BENTO
         ===================================================================== */}
      <section
        id="benchmarks"
        className={`py-20 lg:py-24 transition-colors duration-300 ${
          isLight ? 'bg-[#FFFFFF] text-[#0E1B14]' : 'bg-[#EEF4F0] text-[#0E1B14]'
        }`}
      >
        <div className="mx-auto max-w-[1360px] px-5 lg:px-8 space-y-10">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1.5">
              <h2 className="font-display text-[clamp(1.9rem,3vw,2.75rem)] font-bold tracking-[-0.02em] text-[#0E1B14]">
                Test on real industry benchmarks right now.
              </h2>
              <p className="text-[15px] text-[#4F6157]">
                One click copies the real public dataset into an isolated study, runs QC + 3D simulation, and opens the full workstation.
              </p>
            </div>
            <Link href="/workspace" className="text-xs font-semibold text-[#00562C] hover:underline inline-flex items-center gap-1">
              <span>View all {liveStudies.length} workspace studies</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {launchError && (
            <div className="rounded-[12px] border border-[#DC3C42]/40 bg-[#FDE7E8] px-4 py-2.5 text-xs text-[#B8252B]">
              {launchError}
            </div>
          )}

          {/* 4 Real Dataset Launcher Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {BENCHMARK_CARDS.map((b) => (
              <div
                key={b.id}
                className={`rounded-[18px] border border-[#DCE6DF] p-5 flex flex-col justify-between gap-4 transition-all hover:border-[#009A44] ${
                  isLight ? 'bg-[#F8FBF9]' : 'bg-white'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#E2F5EA] text-[#00562C]">
                      <Database className="h-4 w-4" />
                    </span>
                    <span className="font-mono text-[10px] text-[#006B31] bg-[#E2F5EA] rounded-full px-2 py-0.5 font-semibold">
                      Ready
                    </span>
                  </div>
                  <h3 className="font-display text-[15px] font-bold text-[#0E1B14] leading-snug">{b.name}</h3>
                  <div className="font-mono text-[10.5px] text-[#00562C]">{b.region}</div>
                  <p className="text-xs text-[#4F6157] leading-relaxed">{b.detail}</p>
                </div>

                <button
                  type="button"
                  disabled={launchingId !== null}
                  onClick={() => handleLaunchBenchmark(b.id)}
                  className="w-full rounded-full bg-[#009A44] py-2 text-xs font-semibold text-white hover:brightness-105 disabled:opacity-50 transition-all"
                >
                  {launchingId === b.id ? 'Launching 3D Simulation...' : 'Load & Simulate'}
                </button>
              </div>
            ))}
          </div>

          {/* Interactive Bento: Try Agent + Live 3D Streamlines + 10-Screen Coverage */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Live Interactive Prompt Box (5 cols) */}
            <div
              className={`lg:col-span-5 rounded-[22px] border border-[#DCE6DF] p-6 flex flex-col justify-between gap-5 ${
                isLight ? 'bg-[#F8FBF9]' : 'bg-white'
              }`}
            >
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00562C]">
                  <Brain className="h-4 w-4 text-[#009A44]" />
                  <span>Full-Screen Agent Studio</span>
                </div>
                <h3 className="font-display text-xl font-bold text-[#0E1B14]">Ask anything about your reservoir</h3>
                <p className="text-xs text-[#4F6157] leading-relaxed">
                  Type any subsurface, production, economics, or industry-standard question. PetroFlow thinks step by step, calls Python physics engines or web search, and embeds live 3D models &amp; graphs directly in chat.
                </p>
              </div>

              <div className="space-y-1.5">
                {AGENT_STARTER_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => handleAskInStudio(q)}
                    className="w-full rounded-[10px] border border-[#DCE6DF] bg-white px-3 py-2 text-left text-[11.5px] text-[#0E1B14] hover:border-[#009A44] hover:bg-[#E2F5EA]/40 transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleAskInStudio(quickPrompt);
                }}
                className="flex items-center gap-2 rounded-full border border-[#009A44] bg-white px-3.5 py-2"
              >
                <input
                  value={quickPrompt}
                  onChange={(e) => setQuickPrompt(e.target.value)}
                  placeholder="Ask PetroFlow Agent and open Studio..."
                  className="flex-1 bg-transparent text-xs text-[#0E1B14] placeholder:text-[#6C7D73] focus:outline-none"
                />
                <button
                  type="submit"
                  aria-label="Send question to Agent Studio"
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-[#009A44] text-white"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>

            {/* Live 3D Streamlines & Sweep Preview (7 cols) */}
            <div
              className={`lg:col-span-7 rounded-[22px] border p-5 flex flex-col justify-between min-h-[340px] ${
                isLight ? 'bg-[#EEF4F0] text-[#0E1B14] border-[#DCE6DF]' : 'bg-[#050506] text-[#F2F4F8] border-[#26262C]'
              }`}
            >
              <div className="h-[235px] w-full rounded-[14px] overflow-hidden">
                <Reservoir3DCanvas liveGrid={activeGrid} property="sw" showStreamlines compact autoRotate stageMode="theme-adaptive" />
              </div>
              <div className="pt-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h3 className="font-display text-lg font-bold">3D Waterflood Sweep &amp; Streamline Diagnostics</h3>
                  <p className={`text-xs mt-1 max-w-[56ch] ${isLight ? 'text-[#4F6157]' : 'text-[#8A90A0]'}`}>
                    Visualize time-lapse water saturation, injector-to-producer streamlines, fault barriers, and bypassed oil pockets with live hover cell probing.
                  </p>
                </div>
                <Link
                  href="/workspace/results-3d"
                  className={`rounded-full px-4 py-1.5 text-xs font-semibold ${
                    isLight ? 'bg-[#009A44] text-white' : 'bg-[#F2E2AA] text-[#05060A]'
                  }`}
                >
                  Open 3D Results
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 4 — VERIFIED ARCHITECTURE, SECURITY & CTA FOOTER
         ===================================================================== */}
      <section
        id="architecture"
        className={`pt-20 pb-12 border-t transition-colors duration-300 ${
          isLight ? 'bg-[#EEF4F0] text-[#0E1B14] border-[#DCE6DF]' : 'bg-[#050506] text-[#F2F4F8] border-transparent'
        }`}
      >
        <div className="mx-auto max-w-[1360px] px-5 lg:px-8 space-y-14">
          {/* 4 Verified Platform Engineering Metrics (100% Real, Zero Synthetic Claims) */}
          <div
            className={`grid grid-cols-2 lg:grid-cols-4 gap-8 lg:divide-x ${
              isLight ? 'lg:divide-[#C3D5C9]' : 'lg:divide-[#26262C]'
            }`}
          >
            {[
              { fig: '17', label: 'executable physics, simulation, web & UI tools wired to the Agent' },
              { fig: '500x', label: 'SPE-PRMS Monte Carlo realizations per study (P90 ≤ P50 ≤ P10)' },
              { fig: '10/10', label: 'formal agent evaluation suite pass rate (tools, grounding & security)' },
              { fig: '0', label: 'fabricated numbers allowed past the numeric groundedness critic' },
            ].map((stat, idx) => (
              <div key={stat.fig} className={idx > 0 ? 'lg:pl-8' : ''}>
                <div
                  className={`font-display text-[44px] sm:text-[52px] font-bold tracking-[-0.03em] leading-none tabular-nums ${
                    isLight ? 'text-[#00562C]' : 'text-[#F2F4F8]'
                  }`}
                >
                  {stat.fig}
                </div>
                <p className={`mt-2.5 text-xs max-w-[26ch] leading-relaxed ${isLight ? 'text-[#4F6157]' : 'text-[#8A90A0]'}`}>
                  {stat.label}
                </p>
              </div>
            ))}
          </div>

          {/* Honest Engineering Stack + Security Guardrails */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div
              className={`rounded-[18px] border p-7 space-y-4 ${
                isLight ? 'border-[#DCE6DF] bg-white' : 'border-[#26262C] bg-[#0C0C0F]'
              }`}
            >
              <div className="flex items-center gap-2">
                <Layers className={`h-4 w-4 ${isLight ? 'text-[#009A44]' : 'text-[#F2E2AA]'}`} />
                <h3 className={`font-display text-lg font-bold ${isLight ? 'text-[#0E1B14]' : 'text-[#F2F4F8]'}`}>
                  Deterministic Petroleum Physics Stack
                </h3>
              </div>
              <ul className="space-y-2.5 text-sm">
                {[
                  '3D TPFA-IMPES finite-volume black-oil solver with material balance audit',
                  'Black-oil PVT (Standing, Beggs-Robinson, DAK Z-factor) & Buckley-Leverett/Welge',
                  'Wellbore Nodal Analysis (Vogel IPR vs Beggs & Brill VLP) + ESP stage screening',
                  '4-track LAS/grid petrophysical well-log correlation & perforated pay detection',
                  '2-rig drilling schedule optimizer, 4-scenario FDP matrix & ECLIPSE .INC patch export',
                ].map((line) => (
                  <li key={line} className={`flex items-start gap-2.5 ${isLight ? 'text-[#0E1B14]' : 'text-[#F2F4F8]/90'}`}>
                    <Box className={`h-4 w-4 shrink-0 mt-0.5 ${isLight ? 'text-[#009A44]' : 'text-[#F2E2AA]'}`} aria-hidden="true" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div
              className={`rounded-[18px] border p-7 space-y-4 ${
                isLight ? 'border-[#DCE6DF] bg-white' : 'border-[#26262C] bg-[#0C0C0F]'
              }`}
            >
              <div className="flex items-center gap-2">
                <ShieldCheck className={`h-4 w-4 ${isLight ? 'text-[#009A44]' : 'text-[#F2E2AA]'}`} />
                <h3 className={`font-display text-lg font-bold ${isLight ? 'text-[#0E1B14]' : 'text-[#F2F4F8]'}`}>
                  Hardened Security &amp; AI Guardrails
                </h3>
              </div>
              <ul className="space-y-2.5 text-sm">
                {[
                  'Prompt-injection, jailbreak, SQL/shell injection & secret-exfiltration defense',
                  'Post-turn numeric groundedness critic blocking hallucinated NPV or solver tiers',
                  'Upload sandbox confinement, zip-slip protection & PYACTION deck blocking',
                  'SHA-256 provenance manifest for every uploaded file and exported deliverable',
                  'Runs on-premises or in private cloud with configurable NVIDIA NIM / local models',
                ].map((line) => (
                  <li key={line} className={`flex items-start gap-2.5 ${isLight ? 'text-[#0E1B14]' : 'text-[#F2F4F8]/90'}`}>
                    <CheckCircle2 className={`h-4 w-4 shrink-0 mt-0.5 ${isLight ? 'text-[#009A44]' : 'text-[#F2E2AA]'}`} aria-hidden="true" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Full-width Functional CTA Banner */}
          <div
            className={`relative overflow-hidden rounded-[22px] border px-7 py-10 lg:px-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6 ${
              isLight ? 'border-[#004422] bg-[#00562C] text-white' : 'border-[#26262C] bg-[#0C0C0F] text-[#F2F4F8]'
            }`}
          >
            <StrataBackdrop className={isLight ? 'text-[#9BD52B]' : 'text-[#22D3EE]'} />
            <div className="relative space-y-2">
              <h2 className="font-display text-[30px] sm:text-[34px] font-bold tracking-[-0.02em]">
                Drop your field data. Let the agent run the workflow.
              </h2>
              <p className={`text-sm ${isLight ? 'text-[#D3E7DA]' : 'text-[#8A90A0]'}`}>
                Upload your ECLIPSE deck, LAS logs, or production workbook—or launch Volve, SPE9, SPE1, or Norne in one click.
              </p>
            </div>
            <div className="relative flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setNewStudyModalOpen(true)}
                className={`rounded-full border px-5 py-2.5 text-sm font-medium transition-colors ${
                  isLight
                    ? 'border-white/35 bg-white/10 text-white hover:bg-white/20'
                    : 'border-[#35353E] bg-[#050506] text-[#F2F4F8] hover:border-[#F2E2AA]'
                }`}
              >
                Upload Field Data
              </button>
              <Link
                href="/workspace"
                className={`rounded-full px-6 py-2.5 text-sm font-semibold transition-all hover:brightness-105 ${
                  isLight ? 'bg-[#9BD52B] text-[#0E1B14]' : 'bg-[#F2E2AA] text-[#05060A]'
                }`}
                style={{
                  boxShadow: isLight ? '0 6px 24px rgba(155, 213, 43, 0.30)' : '0 0 24px rgba(242, 226, 170, 0.28)',
                }}
              >
                Launch Workspace
              </Link>
            </div>
          </div>

          {/* Clean Footer */}
          <footer
            className={`border-t pt-10 grid grid-cols-2 md:grid-cols-5 gap-8 text-xs ${
              isLight ? 'border-[#C3D5C9] text-[#4F6157]' : 'border-[#26262C] text-[#8A90A0]'
            }`}
          >
            <div className="col-span-2 md:col-span-1 space-y-3">
              <div className="flex items-center gap-2.5">
                <StrataLogo size={28} />
                <span className={`font-display text-sm font-bold ${isLight ? 'text-[#0E1B14]' : 'text-[#F2F4F8]'}`}>
                  PetroFlow AI
                </span>
              </div>
              <p className={`text-[11px] ${isLight ? 'text-[#6C7D73]' : 'text-[#646A78]'}`}>
                Agentic Subsurface Simulation &amp; Field Development Platform.
              </p>
            </div>

            <div className="space-y-2">
              <div className={`font-semibold ${isLight ? 'text-[#0E1B14]' : 'text-[#F2F4F8]'}`}>Simulation</div>
              <div className="flex flex-col gap-1.5">
                <Link href="/workspace" className={isLight ? 'hover:text-[#00562C]' : 'hover:text-[#F2F4F8]'}>Mission Control</Link>
                <Link href="/workspace/model-3d" className={isLight ? 'hover:text-[#00562C]' : 'hover:text-[#F2F4F8]'}>3D Static Model</Link>
                <Link href="/workspace/simulate" className={isLight ? 'hover:text-[#00562C]' : 'hover:text-[#F2F4F8]'}>Simulation Monitor</Link>
                <Link href="/workspace/results-3d" className={isLight ? 'hover:text-[#00562C]' : 'hover:text-[#F2F4F8]'}>3D Dynamic Results</Link>
              </div>
            </div>

            <div className="space-y-2">
              <div className={`font-semibold ${isLight ? 'text-[#0E1B14]' : 'text-[#F2F4F8]'}`}>Subsurface &amp; FDP</div>
              <div className="flex flex-col gap-1.5">
                <Link href="/workspace/data-hub" className={isLight ? 'hover:text-[#00562C]' : 'hover:text-[#F2F4F8]'}>Data Hub &amp; QC</Link>
                <Link href="/workspace/interpret" className={isLight ? 'hover:text-[#00562C]' : 'hover:text-[#F2F4F8]'}>Well Logs &amp; Horizons</Link>
                <Link href="/workspace/forecast" className={isLight ? 'hover:text-[#00562C]' : 'hover:text-[#F2F4F8]'}>Forecast &amp; Analytics</Link>
                <Link href="/workspace/develop" className={isLight ? 'hover:text-[#00562C]' : 'hover:text-[#F2F4F8]'}>Field Development</Link>
              </div>
            </div>

            <div className="space-y-2">
              <div className={`font-semibold ${isLight ? 'text-[#0E1B14]' : 'text-[#F2F4F8]'}`}>Agentic AI</div>
              <div className="flex flex-col gap-1.5">
                <Link href="/workspace/agent-plan" className={isLight ? 'hover:text-[#00562C]' : 'hover:text-[#F2F4F8]'}>17-Tool Execution Plan</Link>
                <Link href="/workspace/history-match" className={isLight ? 'hover:text-[#00562C]' : 'hover:text-[#F2F4F8]'}>SPE-PRMS Uncertainty</Link>
                <a href="#benchmarks" className={isLight ? 'hover:text-[#00562C]' : 'hover:text-[#F2F4F8]'}>Public Benchmarks</a>
              </div>
            </div>

            <div className="space-y-2">
              <div className={`font-semibold ${isLight ? 'text-[#0E1B14]' : 'text-[#F2F4F8]'}`}>Governance</div>
              <div className="flex flex-col gap-1.5">
                <a href="#architecture" className={isLight ? 'hover:text-[#00562C]' : 'hover:text-[#F2F4F8]'}>Physics Stack</a>
                <a href="#architecture" className={isLight ? 'hover:text-[#00562C]' : 'hover:text-[#F2F4F8]'}>AI Guardrails</a>
                <a href="#workflow" className={isLight ? 'hover:text-[#00562C]' : 'hover:text-[#F2F4F8]'}>Zero-Guessing Audit</a>
              </div>
            </div>
          </footer>
        </div>
      </section>

      {/* Real New Study / Upload / Benchmarks Modal accessible straight from Landing Page */}
      <NewStudyModal />
    </div>
  );
}
