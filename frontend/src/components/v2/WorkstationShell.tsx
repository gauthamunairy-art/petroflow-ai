'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  Bot,
  Box,
  CalendarRange,
  ChevronDown,
  Download,
  Droplets,
  FolderKanban,
  Gauge,
  GitCompare,
  Layers,
  Loader2,
  Play,
  ShieldCheck,
} from 'lucide-react';
import {
  api,
  type AgentPopup,
  type AgentRoute,
  type ApprovalRecord,
  type RunRecord,
  type StudyRecord,
  type UnitMode,
} from '@/lib/v2api';
import { CopilotDrawer } from './CopilotDrawer';

export interface WorkstationContextValue {
  study: StudyRecord;
  runs: RunRecord[];
  approvals: ApprovalRecord[];
  unitMode: UnitMode;
  setUnitMode: (u: UnitMode) => void;
  refreshStudy: () => Promise<void>;
  openAgent: () => void;
  triggerAgentPopup: (p: AgentPopup) => void;
  uploadFilesToStudy: (files: FileList) => Promise<void>;
  startSimulation: () => Promise<void>;
  runningNow: boolean;
}

interface WorkstationShellProps {
  studyId: string;
  title?: string;
  children: (ctx: WorkstationContextValue) => React.ReactNode;
}

const NAV_ITEMS: { id: AgentRoute; hrefSuffix: string; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'workstation', hrefSuffix: '', label: '3D Workstation', icon: Box },
  { id: 'correlation', hrefSuffix: '/correlation', label: '3D Horizon & Logs', icon: Layers },
  { id: 'nodal', hrefSuffix: '/nodal', label: 'Nodal & ESP Lift', icon: Gauge },
  { id: 'rig-schedule', hrefSuffix: '/rig-schedule', label: 'Rig Schedule', icon: CalendarRange },
  { id: 'scenarios', hrefSuffix: '/scenarios', label: 'FDP Scenarios', icon: GitCompare },
  { id: 'analytics', hrefSuffix: '/analytics', label: 'Subsurface Physics', icon: Activity },
  { id: 'qc', hrefSuffix: '/qc', label: 'QC, Approvals & Evals', icon: ShieldCheck },
];

export function WorkstationShell({ studyId, title, children }: WorkstationShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [study, setStudy] = useState<StudyRecord | null>(null);
  const [allStudies, setAllStudies] = useState<StudyRecord[]>([]);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [unitMode, setUnitMode] = useState<UnitMode>('FIELD');
  const [quotaUsed, setQuotaUsed] = useState(0);
  const [quotaMax, setQuotaMax] = useState(35);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [agentOpen, setAgentOpen] = useState(false);
  const [externalPopup, setExternalPopup] = useState<AgentPopup | null>(null);
  const [autoStartTrigger, setAutoStartTrigger] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);
  const [launching, setLaunching] = useState(false);

  const loadStudy = useCallback(async () => {
    try {
      const [detail, listRes, healthRes] = await Promise.all([
        api.getStudy(studyId),
        api.listStudies(),
        api.health().catch(() => null),
      ]);
      setStudy(detail.study);
      setRuns(detail.runs);
      setApprovals(detail.approvals);
      setAllStudies(listRes.studies);
      if (healthRes?.nim) {
        setQuotaUsed(healthRes.nim.used_rpm);
        setQuotaMax(healthRes.nim.max_rpm);
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load study');
    } finally {
      setLoading(false);
    }
  }, [studyId]);

  useEffect(() => {
    loadStudy();
  }, [loadStudy]);

  // Poll while simulation is running so UI updates automatically
  const isRunning = study?.status === 'RUNNING' || runs[0]?.status === 'RUNNING';
  useEffect(() => {
    if (!isRunning) return;
    const t = setInterval(() => {
      loadStudy();
    }, 2000);
    return () => clearInterval(t);
  }, [isRunning, loadStudy]);

  const navigateRoute = useCallback(
    (route: AgentRoute) => {
      const target = NAV_ITEMS.find((n) => n.id === route);
      if (!target) return;
      router.push(`/studies/${studyId}${target.hrefSuffix}`);
    },
    [router, studyId]
  );

  const uploadFilesToStudy = useCallback(
    async (files: FileList) => {
      await api.uploadFiles(studyId, files);
      await loadStudy();
      setAutoStartTrigger((n) => n + 1);
      setAgentOpen(true);
    },
    [studyId, loadStudy]
  );

  const startSimulation = useCallback(async () => {
    setLaunching(true);
    try {
      await api.startRun(studyId, 'full_fdp');
      await loadStudy();
    } catch (e) {
      setExternalPopup({
        title: 'Simulation Blocked by Field Data Audit',
        question: e instanceof Error ? e.message : 'Resolve QC errors before launching simulation.',
        kind: 'upload_missing',
        missing_files: (study?.qc?.missing_files || []).map((m) => m.filename),
      });
    } finally {
      setLaunching(false);
    }
  }, [studyId, loadStudy, study]);

  const activeNavId: AgentRoute =
    NAV_ITEMS.find((n) => n.hrefSuffix && pathname?.endsWith(n.hrefSuffix))?.id || 'workstation';

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#070B12] text-slate-300">
        <div className="flex items-center gap-3 rounded-xl border border-slate-700/40 bg-[#0F1623] px-5 py-3.5 font-mono text-xs">
          <Loader2 className="h-4 w-4 animate-spin text-[#38BDF8]" />
          Loading PetroFlow AI Workstation...
        </div>
      </div>
    );
  }

  if (error || !study) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#070B12] p-6 text-center">
        <div className="rounded-xl border border-rose-500/40 bg-[#0F1623] px-6 py-5">
          <p className="font-mono text-sm text-rose-400">{error || 'Study not found'}</p>
          <Link
            href="/workbench"
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#38BDF8] px-4 py-2 text-xs font-semibold text-slate-950"
          >
            Return to Studies Portfolio
          </Link>
        </div>
      </div>
    );
  }

  const pendingApprovals = approvals.filter((a) => a.status === 'PENDING').length;

  return (
    <div className="flex min-h-screen flex-col bg-[#070B12] text-[#F8FAFC]">
      {/* Exact 56px Top Command Bar (PetroFlowAIUIDesignSpec Page 2 & AdvancedUIDesignBible Page 2) */}
      <header className="sticky top-0 z-40 flex h-[56px] shrink-0 items-center justify-between gap-3 border-b border-slate-400/15 bg-[#0F1623] px-3.5">
        <div className="flex min-w-0 items-center gap-3">
          {/* Brand Mark */}
          <Link href="/workbench" className="flex shrink-0 items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-[#38BDF8] to-[#10B981] text-slate-950">
              <Droplets className="h-4 w-4" />
            </div>
            <span className="hidden text-[15px] font-bold tracking-tight text-[#F8FAFC] sm:inline">
              PetroFlow <span className="text-[#38BDF8]">AI</span>
            </span>
          </Link>

          <div className="h-5 w-px bg-slate-700/60" />

          {/* Asset Selector Dropdown */}
          <div className="flex items-center gap-1.5">
            <span className="hidden font-mono text-[11px] text-[#94A3B8] md:inline">Asset:</span>
            <select
              value={study.id}
              onChange={(e) => {
                if (e.target.value === '__portfolio__') router.push('/workbench');
                else router.push(`/studies/${e.target.value}${activeNavId === 'workstation' ? '' : `/${activeNavId}`}`);
              }}
              aria-label="Select Study Asset"
              className="max-w-[210px] truncate rounded-md border border-slate-400/15 bg-[#131C2E] px-2.5 py-1 text-[12px] font-medium text-[#F8FAFC] focus:border-[#38BDF8] focus:outline-none"
            >
              {allStudies.map((s) => (
                <option key={s.id} value={s.id} className="bg-[#0F1623]">
                  {s.name}
                </option>
              ))}
              <option value="__portfolio__" className="bg-[#0F1623]">
                + Portfolio / Load Demo...
              </option>
            </select>
          </div>

          {/* Unit Toggle: FIELD / METRIC */}
          <div className="hidden items-center rounded-md border border-slate-400/15 bg-[#070B12] p-0.5 font-mono text-[11px] sm:flex">
            {(['FIELD', 'METRIC'] as UnitMode[]).map((u) => (
              <button
                key={u}
                onClick={() => setUnitMode(u)}
                className={`rounded px-2 py-0.5 font-semibold transition ${
                  unitMode === u ? 'bg-[#131C2E] text-[#38BDF8]' : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                {u}
              </button>
            ))}
          </div>

          {/* Live Sync Status Pill */}
          <div
            className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold lg:flex ${
              isRunning
                ? 'border-sky-500/40 bg-sky-500/15 text-[#38BDF8]'
                : study.qc?.is_complete
                ? 'border-emerald-500/35 bg-emerald-500/15 text-[#10B981]'
                : 'border-amber-500/40 bg-amber-500/15 text-[#F59E0B]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isRunning ? 'animate-ping bg-[#38BDF8]' : study.qc?.is_complete ? 'bg-[#10B981]' : 'bg-[#F59E0B]'
              }`}
            />
            {isRunning ? 'Simulating...' : study.qc?.is_complete ? 'Live 3D Sync' : 'Awaiting Data'}
          </div>
        </div>

        {/* Right Command Controls */}
        <div className="flex items-center gap-2">
          {/* NIM Quota Gauge */}
          <div className="hidden items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] xl:flex">
            <span className="font-semibold text-[#10B981]">NIM Quota</span>
            <span className="text-[#F8FAFC] tabular-nums">
              {quotaUsed}/{quotaMax} RPM
            </span>
          </div>

          {/* Run Workflow Button */}
          <button
            onClick={startSimulation}
            disabled={launching || isRunning}
            className="flex items-center gap-1.5 rounded-md border border-sky-500/40 bg-[#131C2E] px-2.5 py-1.5 text-[12px] font-semibold text-[#38BDF8] transition hover:bg-sky-500/15 disabled:opacity-50"
          >
            {launching || isRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            <span className="hidden md:inline">{isRunning ? 'Running' : 'Run Sim'}</span>
          </button>

          {/* Export Dropdown */}
          <div className="relative">
            <button
              onClick={() => setExportOpen((v) => !v)}
              className="flex items-center gap-1 rounded-md border border-slate-400/15 bg-[#131C2E] px-2.5 py-1.5 text-[12px] font-medium text-slate-200 hover:border-slate-400/35"
            >
              <Download className="h-3.5 w-3.5 text-[#94A3B8]" />
              <span className="hidden sm:inline">Export</span>
              <ChevronDown className="h-3 w-3 text-[#94A3B8]" />
            </button>
            {exportOpen && (
              <div
                onMouseLeave={() => setExportOpen(false)}
                className="absolute right-0 mt-1.5 w-52 rounded-lg border border-slate-400/20 bg-[#0F1623] p-1.5 shadow-2xl"
              >
                {[
                  { kind: 'schedule_patch' as const, label: 'Optimized .INC Patch' },
                  { kind: 'pdf_brief' as const, label: 'Executive FDP Brief (PDF)' },
                  { kind: 'csv' as const, label: 'Production Timeseries (CSV)' },
                  { kind: 'manifest' as const, label: 'SHA-256 study_manifest.json' },
                ].map((ex) => (
                  <a
                    key={ex.kind}
                    href={api.exportUrl(study.id, ex.kind)}
                    onClick={() => setExportOpen(false)}
                    className="block rounded-md px-2.5 py-2 text-xs text-slate-200 hover:bg-[#131C2E] hover:text-[#38BDF8]"
                  >
                    {ex.label}
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* Autonomous Agent Toggle */}
          <button
            onClick={() => setAgentOpen(true)}
            className="flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-3 py-1.5 text-[12px] font-semibold text-slate-950 transition hover:bg-sky-300"
          >
            <Bot className="h-3.5 w-3.5" />
            <span>AI Agent</span>
          </button>
        </div>
      </header>

      {/* Body: Left Icon Rail (60px) + Active Workstation Content */}
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label="Workstation Sections"
          className="flex w-[60px] shrink-0 flex-col items-center justify-between border-r border-slate-400/15 bg-[#0F1623] py-3"
        >
          <div className="flex flex-col items-center gap-1.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeNavId === item.id;
              return (
                <Link
                  key={item.id}
                  href={`/studies/${study.id}${item.hrefSuffix}`}
                  title={item.label}
                  className={`group relative flex h-10 w-10 items-center justify-center rounded-lg border transition ${
                    active
                      ? 'border-[#38BDF8]/50 bg-[#131C2E] text-[#38BDF8] shadow-[0_0_12px_rgba(56,189,248,0.18)]'
                      : 'border-transparent text-[#94A3B8] hover:border-slate-700/60 hover:bg-[#131C2E] hover:text-[#F8FAFC]'
                  }`}
                >
                  <Icon className="h-[18px] w-[18px]" />
                  {item.id === 'qc' && (pendingApprovals > 0 || !study.qc?.is_complete) && (
                    <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#F59E0B]" />
                  )}
                  <span className="pointer-events-none absolute left-[52px] z-50 hidden whitespace-nowrap rounded-md border border-slate-600/40 bg-[#0F1623] px-2.5 py-1 text-[11px] font-medium text-[#F8FAFC] shadow-lg group-hover:block">
                    {item.label}
                  </span>
                </Link>
              );
            })}
          </div>

          <Link
            href="/workbench"
            title="Studies Portfolio"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-[#94A3B8] hover:bg-[#131C2E] hover:text-[#F8FAFC]"
          >
            <FolderKanban className="h-[18px] w-[18px]" />
          </Link>
        </nav>

        <main className="min-w-0 flex-1 overflow-x-hidden bg-[#070B12]">
          {title && (
            <div className="flex items-center justify-between border-b border-slate-400/10 bg-[#0F1623]/40 px-5 py-3">
              <h1 className="pf-h1">{title}</h1>
              <span className="pf-badge rounded border border-slate-400/15 bg-[#131C2E] px-2.5 py-1 text-[#94A3B8]">
                {study.field_name || study.name} · {unitMode}
              </span>
            </div>
          )}
          {children({
            study,
            runs,
            approvals,
            unitMode,
            setUnitMode,
            refreshStudy: loadStudy,
            openAgent: () => setAgentOpen(true),
            triggerAgentPopup: (p) => setExternalPopup(p),
            uploadFilesToStudy,
            startSimulation,
            runningNow: Boolean(isRunning),
          })}
        </main>
      </div>

      {/* Global Autonomous Agent Slide-Over Drawer + Interactive Popup Modals */}
      <CopilotDrawer
        open={agentOpen}
        onClose={() => setAgentOpen(false)}
        studyId={study.id}
        studyName={study.name}
        onNavigateRoute={navigateRoute}
        onRefreshStudy={loadStudy}
        externalPopup={externalPopup}
        onClearExternalPopup={() => setExternalPopup(null)}
        onUploadMissingFiles={uploadFilesToStudy}
        autoStartTrigger={autoStartTrigger}
      />
    </div>
  );
}
