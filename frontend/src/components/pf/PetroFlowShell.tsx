'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Compass,
  FolderUp,
  Layers,
  Box,
  GitBranch,
  Activity,
  Waves,
  LineChart,
  SlidersHorizontal,
  MapPin,
  Search,
  Sun,
  Moon,
  ChevronDown,
  Plus,
  Menu,
  X,
  Sparkles,
  FileDown,
} from 'lucide-react';
import { ScreenSlug, usePFStore } from '@/lib/pfStore';
import { api } from '@/lib/v2api';
import { StrataLogo } from './StrataLogo';
import { AgentPanel } from './AgentPanel';
import { CommandPalette } from './CommandPalette';
import { NewStudyModal } from './NewStudyModal';
import { AIConfigModal } from './AIConfigModal';
import { AgentPopupModal } from './AgentPopupModal';
import { ParameterTweakDrawer } from './ParameterTweakDrawer';

export interface NavItemDef {
  slug: ScreenSlug;
  short: string;
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

export const NAV_ITEMS: NavItemDef[] = [
  { slug: 'mission', short: 'Mission', title: 'Mission Control', href: '/workspace', icon: Compass },
  { slug: 'data-hub', short: 'Data Hub', title: 'Data Hub & Agent Intake', href: '/workspace/data-hub', icon: FolderUp },
  { slug: 'interpret', short: 'Interpret', title: 'Subsurface Interpretation', href: '/workspace/interpret', icon: Layers },
  { slug: 'model-3d', short: '3D Model', title: '3D Static Model', href: '/workspace/model-3d', icon: Box },
  { slug: 'agent-plan', short: 'Agent Plan', title: 'Agent Plan & Tool Orchestration', href: '/workspace/agent-plan', icon: GitBranch },
  { slug: 'simulate', short: 'Simulate', title: 'Simulation Run Monitor', href: '/workspace/simulate', icon: Activity },
  { slug: 'results-3d', short: '3D Results', title: '3D Dynamic Results', href: '/workspace/results-3d', icon: Waves },
  { slug: 'forecast', short: 'Forecast', title: 'Forecast & Analytics Dashboard', href: '/workspace/forecast', icon: LineChart },
  { slug: 'history-match', short: 'History Match', title: 'History Matching & Uncertainty', href: '/workspace/history-match', icon: SlidersHorizontal },
  { slug: 'develop', short: 'Develop', title: 'Field Development & Economics', href: '/workspace/develop', icon: MapPin },
];

interface PetroFlowShellProps {
  screen: ScreenSlug;
  hideRightAgent?: boolean;
  fullBleed?: boolean;
  children: React.ReactNode;
}

export function PetroFlowShell({
  screen,
  hideRightAgent = false,
  fullBleed = false,
  children,
}: PetroFlowShellProps) {
  const theme = usePFStore((s) => s.theme);
  const toggleTheme = usePFStore((s) => s.toggleTheme);
  const unitMode = usePFStore((s) => s.unitMode);
  const toggleUnitMode = usePFStore((s) => s.toggleUnitMode);
  const setCommandOpen = usePFStore((s) => s.setCommandOpen);
  const setNewStudyModalOpen = usePFStore((s) => s.setNewStudyModalOpen);
  const setAiSettingsOpen = usePFStore((s) => s.setAiSettingsOpen);
  const openTweakDrawer = usePFStore((s) => s.openTweakDrawer);
  const setMobileAgentOpen = usePFStore((s) => s.setMobileAgentOpen);
  const sending = usePFStore((s) => s.sending);
  const activeFieldName = usePFStore((s) => s.activeFieldName);
  const activeStudy = usePFStore((s) => s.activeStudy);
  const activeStudyId = usePFStore((s) => s.activeStudyId);
  const liveStudies = usePFStore((s) => s.liveStudies);
  const selectStudy = usePFStore((s) => s.selectStudy);
  const bootstrapBackend = usePFStore((s) => s.bootstrapBackend);
  const loadLiveStudies = usePFStore((s) => s.loadLiveStudies);
  const backendOnline = usePFStore((s) => s.backendOnline);

  const [studyMenuOpen, setStudyMenuOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [opmBusy, setOpmBusy] = useState(false);
  const [opmErr, setOpmErr] = useState<string | null>(null);
  const [opmConfirmOpen, setOpmConfirmOpen] = useState(false);
  const [pdfExporting, setPdfExporting] = useState(false);

  const handleExportFullPdf = async () => {
    if (!activeStudyId || !activeStudy?.results || pdfExporting) return;
    setPdfExporting(true);
    setOpmErr(null);
    try {
      await api.downloadFullPdfReport(activeStudyId, activeStudy.name);
    } catch (e) {
      setOpmErr(`PDF Export failed: ${e instanceof Error ? e.message : 'Unknown error'}`);
    } finally {
      setPdfExporting(false);
    }
  };
  const [opmJobState, setOpmJobState] = useState<{
    status: string;
    actions_url?: string;
    error?: string;
  } | null>(null);

  useEffect(() => {
    bootstrapBackend();
  }, [bootstrapBackend]);

  // Free-tier server wake-up resilience (§18.8 #2): auto-retry when Render is waking from idle sleep
  useEffect(() => {
    if (backendOnline) return;
    const wakeTimer = window.setInterval(() => {
      bootstrapBackend();
    }, 8000);
    return () => window.clearInterval(wakeTimer);
  }, [backendOnline, bootstrapBackend]);

  // Sync OPM job state from activeStudy and poll while DISPATCHED / QUEUED / IN_PROGRESS
  const studyOpmJob = (activeStudy?.results as Record<string, any> | undefined)?.opm_job;
  useEffect(() => {
    setOpmErr(null);
    if (studyOpmJob) {
      setOpmJobState({
        status: studyOpmJob.status,
        actions_url: studyOpmJob.actions_url,
        error: studyOpmJob.error,
      });
    } else {
      setOpmJobState(null);
    }
  }, [activeStudyId, studyOpmJob?.status, studyOpmJob?.actions_url, studyOpmJob?.error]);

  useEffect(() => {
    if (!activeStudyId || !opmJobState) return;
    if (!['DISPATCHED', 'QUEUED', 'IN_PROGRESS'].includes(opmJobState.status)) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.getOpmStatus(activeStudyId);
        if (res.opm_job) {
          setOpmJobState({
            status: res.opm_job.status,
            actions_url: res.opm_job.actions_url,
            error: res.opm_job.error,
          });
          if (res.opm_job.status === 'COMPLETED' || res.opm_job.status === 'FAILED' || res.solver_tier === 'opm_flow_verified') {
            await selectStudy(activeStudyId);
          }
        }
      } catch {
        // ignore transient poll errors
      }
    }, 8000);
    return () => window.clearInterval(timer);
  }, [activeStudyId, opmJobState?.status, selectStudy]);

  const handleRunOpmFlow = async (variant: 'base' | 'recommended' = 'base') => {
    if (!activeStudyId || opmBusy) return;
    setOpmConfirmOpen(false);
    setOpmBusy(true);
    setOpmErr(null);
    try {
      const res = await api.runOpmGithub(activeStudyId, variant);
      setOpmJobState({
        status: res.opm_job.status,
        actions_url: res.opm_job.actions_url,
      });
    } catch (e) {
      setOpmErr(e instanceof Error ? e.message : 'OPM Flow dispatch failed');
    } finally {
      setOpmBusy(false);
    }
  };

  const hasEclipseDeck =
    activeStudy?.data_kind === 'eclipse_deck' || activeStudy?.data_kind === 'hybrid_deck_and_production';
  const isOpmVerified =
    activeStudy?.solver_tier === 'simulator' || activeStudy?.solver_tier === 'opm_flow_verified';
  const isOpmRunning = Boolean(
    opmJobState && ['DISPATCHED', 'QUEUED', 'IN_PROGRESS'].includes(opmJobState.status)
  );

  const handleToggleStudyMenu = () => {
    const next = !studyMenuOpen;
    setStudyMenuOpen(next);
    if (next) loadLiveStudies();
  };

  const currentNav = NAV_ITEMS.find((n) => n.slug === screen) ?? NAV_ITEMS[0]!;

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-basin text-ink">
      {/* Top Bar (adapts cleanly across mobile portrait, mobile landscape, tablet & desktop) */}
      <header className="flex h-[50px] sm:h-[56px] shrink-0 items-center justify-between gap-2 sm:gap-3 border-b border-line bg-panel px-2.5 sm:px-3.5 z-30">
        {/* Left: Mobile Menu + Brand + Live Study Switcher */}
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open navigation menu"
            className="flex md:hidden h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-line bg-raised text-ink hover:border-flow"
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
          </button>

          <Link href="/" className="flex items-center gap-2 shrink-0 group">
            <StrataLogo size={28} />
            <div className="leading-tight hidden lg:block">
              <div className="font-display text-[15px] font-bold tracking-tight text-ink group-hover:text-flow-soft transition-colors">
                PetroFlow AI
              </div>
              <div className="text-[10px] text-slate">Agentic subsurface simulation</div>
            </div>
          </Link>

          <div className="h-5 w-px bg-line hidden md:block" aria-hidden="true" />

          {/* Study switcher dropdown */}
          <div className="relative min-w-0">
            <button
              type="button"
              onClick={handleToggleStudyMenu}
              className="flex items-center gap-1 sm:gap-1.5 rounded-[8px] px-1.5 sm:px-2 py-1 text-[11.5px] sm:text-xs hover:bg-raised transition-colors max-w-[140px] sm:max-w-[230px] md:max-w-[300px]"
            >
              <span className="font-medium text-ink truncate">{activeFieldName}</span>
              <span className="text-slate hidden sm:inline">/</span>
              <span className="text-slate truncate hidden sm:inline">{currentNav.short}</span>
              <ChevronDown className="h-3.5 w-3.5 text-slate shrink-0" aria-hidden="true" />
            </button>

            {studyMenuOpen && (
              <div className="fixed sm:absolute left-2.5 right-2.5 sm:left-0 sm:right-auto top-[54px] sm:top-full sm:mt-1.5 z-50 sm:w-80 max-h-[70dvh] overflow-y-auto rounded-[12px] border border-line-strong bg-panel p-1.5 shadow-xl space-y-1">
                <div className="flex items-center justify-between px-2.5 py-1">
                  <span className="text-[11px] font-medium text-slate">
                    Studies ({liveStudies.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setStudyMenuOpen(false);
                      setNewStudyModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-flow-soft hover:underline"
                  >
                    <Plus className="h-3 w-3" />
                    <span>New Study</span>
                  </button>
                </div>

                {liveStudies.length === 0 && (
                  <div className="px-2.5 py-2 text-[11px] text-slate">
                    No backend studies yet. Click <strong>New Study</strong> to upload files or load Volve / SPE9 / SPE1 / Norne.
                  </div>
                )}

                {liveStudies.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      setStudyMenuOpen(false);
                      selectStudy(st.id);
                    }}
                    className={`flex w-full items-center justify-between rounded-[8px] px-2.5 py-2 text-left text-xs transition-colors ${
                      activeStudyId === st.id ? 'bg-raised text-flow-soft font-semibold' : 'text-ink hover:bg-raised'
                    }`}
                  >
                    <div className="truncate pr-2">
                      <div className="truncate">{st.name}</div>
                      <div className="text-[10px] text-slate truncate">
                        {st.field_name || st.data_kind} · {st.summary?.well_count ?? 0} wells
                      </div>
                    </div>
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
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Center: Command bar (Ctrl K) */}
        <button
          type="button"
          onClick={() => setCommandOpen(true)}
          className="hidden xl:flex w-full max-w-[360px] items-center justify-between gap-3 rounded-full border border-line bg-basin/80 px-3.5 py-1.5 text-xs text-slate hover:border-line-strong hover:text-ink transition-colors"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">Search wells, screens, or ask PetroFlow</span>
          </span>
          <kbd className="rounded bg-raised px-1.5 py-0.5 font-mono text-[10px] text-slate border border-line shrink-0">
            Ctrl K
          </kbd>
        </button>

        {/* Right: Agent (mobile/tablet), Tune Params, + New Study, Theme toggle, Units, Agent Status */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {!hideRightAgent && (
            <button
              type="button"
              onClick={() => setMobileAgentOpen(true)}
              className="inline-flex xl:hidden items-center gap-1 rounded-full border border-flow/60 bg-raised px-2.5 py-1.5 text-[11px] font-medium text-flow-soft hover:bg-flow hover:text-on-flow transition-colors"
              title="Open PetroFlow AI Agent"
            >
              <Sparkles className={`h-3.5 w-3.5 ${sending ? 'pf-breathe' : ''}`} aria-hidden="true" />
              <span>Agent</span>
            </button>
          )}

          {activeStudy?.results && (
            <button
              type="button"
              disabled={pdfExporting}
              onClick={handleExportFullPdf}
              aria-label="Export Full Engineering PDF Report"
              className="inline-flex items-center gap-1.5 rounded-full border border-gold/60 bg-raised px-2 sm:px-2.5 py-1.5 text-[11px] font-medium text-gold hover:bg-gold hover:text-on-flow transition-colors disabled:opacity-50"
              title="Export complete corporate PDF report with 3D reservoir models, graphs, history match, OPM verification & Agent decisions"
            >
              <FileDown className={`h-3.5 w-3.5 ${pdfExporting ? 'pf-breathe' : ''}`} aria-hidden="true" />
              <span className="hidden md:inline">{pdfExporting ? 'Building PDF...' : 'Export PDF'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => openTweakDrawer(`${currentNav.title} Source Values`, 'all')}
            aria-label="Tune Parameters"
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-raised px-2 sm:px-2.5 py-1.5 text-[11px] font-medium text-ink hover:border-flow hover:text-flow-soft transition-colors"
            title="Inspect source values, find Agent Optimum, or tweak pressure/oil/gas/water/condensate live"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-flow-soft" aria-hidden="true" />
            <span className="hidden md:inline">Tune Params</span>
          </button>

          <button
            type="button"
            onClick={() => setNewStudyModalOpen(true)}
            aria-label="New Study"
            className="pf-btn-primary inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">New Study</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to Daylight white and green theme' : 'Switch to Obsidian Gold dark theme'}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-raised px-2 sm:px-2.5 py-1.5 text-[11px] font-medium text-ink hover:border-flow transition-colors"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                <span className="hidden lg:inline">Daylight</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 text-flow" aria-hidden="true" />
                <span className="hidden lg:inline">Obsidian</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={toggleUnitMode}
            className="hidden md:inline-flex items-center rounded-full border border-line bg-raised px-2.5 py-1 font-mono text-[10px] font-medium text-slate hover:text-ink hover:border-flow transition-colors"
            title="Switch FIELD (stb/d, psia) vs METRIC (Sm³/d, bar)"
          >
            {unitMode}
          </button>

          <button
            type="button"
            onClick={() => setAiSettingsOpen(true)}
            className="hidden lg:inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-opacity hover:opacity-90"
            style={
              backendOnline
                ? { backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }
                : { backgroundColor: 'var(--c-chip-warn-bg)', color: 'var(--c-chip-warn-fg)' }
            }
            title="Click to configure NVIDIA NIM & run Agent Evals"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-current pf-breathe" aria-hidden="true" />
            <span>{backendOnline ? 'Backend live' : 'Offline preview'}</span>
          </button>

          <div
            className="hidden sm:flex h-7 w-7 items-center justify-center rounded-full bg-flow text-[11px] font-bold text-on-flow select-none"
            title="Lead Petroleum Engineer"
          >
            PE
          </div>
        </div>
      </header>

      {/* Honest Solver Fidelity, Init QC & History-Match Status Strip (§6.6 / §6.7) */}
      {activeStudy && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-basin/85 px-3 sm:px-4 py-1 text-[10.5px] shrink-0 overflow-hidden">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
            <Link
              href="/workspace/history-match"
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-0.5 font-mono text-[10px] text-ink hover:border-flow transition-colors shrink-0"
              title="Built-in 2-Phase TPFA-IMPES Screening Proxy (validated against 6 analytical benchmarks). Click Run OPM Flow to verify on full black-oil OPM Flow via GitHub Actions."
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${isOpmVerified ? 'bg-emerald-400' : 'bg-gold'}`}
              />
              <span>
                {isOpmVerified ? 'OPM Flow Verified' : '2-Phase Screening Proxy · Not OPM Flow'}
              </span>
            </Link>

            {hasEclipseDeck && !isOpmVerified && (
              isOpmRunning ? (
                <a
                  href={opmJobState?.actions_url || 'https://github.com/gauthamunairy-art/petroflow-ai/actions'}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-flow/60 bg-raised px-2.5 py-0.5 font-mono text-[10px] text-flow-soft hover:border-flow shrink-0"
                  title="OPM Flow is running on GitHub Actions Ubuntu 24.04 runner — click to inspect live logs"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-flow pf-breathe" />
                  <span>OPM {opmJobState?.status === 'IN_PROGRESS' ? 'Running' : 'Queued'} ↗</span>
                </a>
              ) : (
                <button
                  type="button"
                  disabled={opmBusy || !backendOnline}
                  onClick={() => setOpmConfirmOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-full border border-flow/50 bg-flow/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-flow-soft hover:bg-flow hover:text-on-flow transition-colors disabled:opacity-45 shrink-0"
                  title="Dispatch full-physics C++ OPM Flow on the Free GitHub Actions Ubuntu 24.04 runner"
                >
                  <span>{opmBusy ? 'Dispatching...' : '▶ Run OPM Flow'}</span>
                </button>
              )
            )}

            {isOpmVerified && opmJobState?.actions_url && (
              <a
                href={opmJobState.actions_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300 hover:opacity-90 shrink-0"
              >
                OPM Log ↗
              </a>
            )}

            {activeStudy.results?.init_qc && (
              <span
                className="inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[10px] shrink-0"
                style={
                  activeStudy.results.init_qc.passed
                    ? { backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }
                    : { backgroundColor: 'var(--c-chip-warn-bg)', color: 'var(--c-chip-warn-fg)' }
                }
                title={activeStudy.results.init_qc.detail}
              >
                Init QC {activeStudy.results.init_qc.passed ? 'PASS' : 'WARN'}
              </span>
            )}

            {(() => {
              const hmSt = activeStudy.results?.history_match?.status || activeStudy.summary?.hm_status;
              if (!hmSt) return null;
              const style =
                hmSt === 'PASSED'
                  ? { backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }
                  : hmSt === 'PARTIAL'
                  ? { backgroundColor: 'var(--c-chip-warn-bg)', color: 'var(--c-chip-warn-fg)' }
                  : { backgroundColor: 'rgba(138,144,160,0.16)', color: 'var(--c-slate)' };
              return (
                <Link
                  href="/workspace/history-match"
                  className="inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[10px] hover:opacity-90 shrink-0"
                  style={style}
                  title="History Match Gate Status — click to open ES-MDA History Match"
                >
                  HM: {hmSt === 'NO_HISTORY_DATA' ? 'No History' : hmSt}
                </Link>
              );
            })()}
          </div>

          {activeStudy.results?.proxy_applicability?.reasons?.length > 0 && (
            <span
              className="hidden lg:inline-block min-w-0 truncate max-w-[280px] xl:max-w-[360px] font-mono text-[10px] text-gold"
              title={(activeStudy.results?.proxy_applicability?.reasons || []).join(' | ')}
            >
              ⚠ {activeStudy.results?.proxy_applicability?.reasons?.[0]}
            </span>
          )}
        </div>
      )}

      {/* Full Non-Truncated OPM Dispatch Error / Setup Guidance Banner */}
      {opmErr && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-[11px] text-amber-200 shrink-0">
          <span className="leading-snug">{opmErr}</span>
          <button
            type="button"
            onClick={() => setOpmErr(null)}
            className="text-[11px] text-slate hover:text-ink shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Public-Repo Data Governance Banner before OPM Dispatch (§7.4 & Phase 0 #7) */}
      {opmConfirmOpen && activeStudy && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-[11px] text-amber-200 shrink-0">
          <span>
            <strong>Public GitHub Actions Notice:</strong> OPM Flow runs in a public repository — workflow logs are public. Use public benchmark data only.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleRunOpmFlow('base')}
              className="rounded-full bg-flow px-3 py-1 font-mono text-[10px] font-semibold text-on-flow hover:opacity-90"
            >
              Run Base in OPM
            </button>
            <button
              type="button"
              onClick={() => handleRunOpmFlow('recommended')}
              className="rounded-full border border-flow bg-panel px-3 py-1 font-mono text-[10px] font-semibold text-flow-soft hover:bg-flow hover:text-on-flow"
            >
              Run Recommended in OPM
            </button>
            <button
              type="button"
              onClick={() => setOpmConfirmOpen(false)}
              className="text-[10px] text-slate hover:text-ink px-1.5"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Friendly Free-Tier Server Wake-Up Resilience Strip (§18.8 #2) */}
      {!backendOnline && (
        <div className="flex items-center justify-between gap-2 border-b border-line bg-raised/90 px-4 py-1.5 text-[11px] text-gold shrink-0">
          <span className="inline-flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-gold pf-breathe" />
            <span>Waking Render server (~30–60s on free tier) — retrying automatically...</span>
          </span>
          <button
            type="button"
            onClick={() => bootstrapBackend()}
            className="font-mono text-[10px] underline hover:text-ink"
          >
            Retry now
          </button>
        </div>
      )}

      {/* Main 3-region Workspace */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Tablet & Desktop Left Navigation Rail (hidden on mobile phones; replaced by slide-out drawer) */}
        <nav
          aria-label="Primary workspace navigation"
          className="hidden md:flex w-[68px] lg:w-[72px] shrink-0 flex-col items-center border-r border-line bg-panel py-2 overflow-y-auto"
        >
          <div className="flex w-full flex-col items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.slug === screen;
              return (
                <Link
                  key={item.slug}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className="group relative flex w-full flex-col items-center justify-center py-1.5 focus-visible:outline-none"
                >
                  {active && (
                    <span
                      className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-gold"
                      aria-hidden="true"
                    />
                  )}
                  <span
                    className={`flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors ${
                      active
                        ? 'bg-flow text-on-flow'
                        : 'text-slate group-hover:bg-raised group-hover:text-ink'
                    }`}
                  >
                    <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
                  </span>
                  <span
                    className={`mt-0.5 max-w-[66px] truncate text-[10px] leading-tight transition-colors ${
                      active ? 'font-semibold text-flow-soft' : 'text-slate group-hover:text-ink'
                    }`}
                  >
                    {item.short}
                  </span>
                </Link>
              );
            })}
          </div>
        </nav>

        {/* Center Main Content */}
        <main
          className={`flex-1 min-w-0 min-h-0 ${
            fullBleed ? 'overflow-hidden relative' : 'overflow-y-auto p-3 sm:p-4 lg:p-5'
          }`}
        >
          {children}
        </main>

        {/* Persistent Right PetroFlow Agent Panel (docked on desktop, slide-over sheet on mobile/tablet) */}
        {!hideRightAgent && <AgentPanel screen={screen} />}
      </div>

      {/* Mobile Slide-Out Navigation Drawer (< md) */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 flex md:hidden"
          style={{ backgroundColor: 'var(--c-scrim)', backdropFilter: 'blur(4px)' }}
          onClick={() => setMobileNavOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Workspace navigation menu"
        >
          <div
            className="flex h-full w-[268px] max-w-[82vw] flex-col border-r border-line-strong bg-panel text-ink shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-[52px] items-center justify-between border-b border-line px-4">
              <div className="flex items-center gap-2">
                <StrataLogo size={26} />
                <span className="font-display text-sm font-bold text-ink">PetroFlow AI</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="flex h-7 w-7 items-center justify-center rounded-[8px] text-slate hover:bg-raised hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = item.slug === screen;
                return (
                  <Link
                    key={item.slug}
                    href={item.href}
                    onClick={() => setMobileNavOpen(false)}
                    className={`flex items-center gap-3 rounded-[10px] px-3 py-2 text-xs transition-colors ${
                      active
                        ? 'bg-flow text-on-flow font-semibold'
                        : 'text-ink hover:bg-raised'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{item.title}</span>
                  </Link>
                );
              })}
            </div>

            <div className="border-t border-line p-3 space-y-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleUnitMode}
                  className="flex-1 rounded-[8px] border border-line bg-raised px-2.5 py-1.5 font-mono text-[11px] text-ink"
                >
                  Units: {unitMode}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    setAiSettingsOpen(true);
                  }}
                  className="flex-1 rounded-[8px] border border-line bg-raised px-2.5 py-1.5 text-[11px] text-ink"
                >
                  AI Settings
                </button>
              </div>
              <div className="flex items-center gap-2 px-1 text-[10.5px] text-slate">
                <span className={`h-2 w-2 rounded-full ${backendOnline ? 'bg-flow' : 'bg-gas'}`} />
                <span>{backendOnline ? 'Backend live' : 'Offline preview'}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      <CommandPalette activeScreen={screen} />
      <NewStudyModal />
      <AIConfigModal />
      <AgentPopupModal screen={screen} />
      <ParameterTweakDrawer />
    </div>
  );
}
