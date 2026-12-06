'use client';

import React from 'react';
import { ArrowRight, Play, ShieldCheck } from 'lucide-react';
import { PetroFlowShell } from '@/components/pf/PetroFlowShell';
import { AIExplainer } from '@/components/pf/AIExplainer';
import { usePFStore } from '@/lib/pfStore';

const AGENT_TOOLS = [
  { name: 'inspect_study_data', desc: 'Files, QC gaps, grid dims, SPE-PRMS & assumptions', status: 'ok' },
  { name: 'run_full_simulation_and_fdp', desc: '3D TPFA-IMPES solver + Arps + CRM + 500x Monte Carlo', status: 'ok' },
  { name: 'run_what_if_economics', desc: 'Instant after-tax DCF / NPV / IRR / breakeven stress test', status: 'ok' },
  { name: 'run_pvt_analysis', desc: 'Standing Rs/Bo, Beggs-Robinson viscosity, DAK Z-factor', status: 'ok' },
  { name: 'run_nodal_analysis', desc: 'Vogel IPR vs Beggs & Brill VLP + ESP head-stage screening', status: 'ok' },
  { name: 'run_buckley_leverett', desc: 'Welge shock front Swf, mobility ratio & BT pore volume', status: 'ok' },
  { name: 'correlate_well_logs', desc: '4-track LAS/grid petrophysics & perforated pay intervals', status: 'ok' },
  { name: 'optimize_rig_schedule', desc: '2-rig drilling Gantt & monthly Capex/cashflow payback', status: 'ok' },
  { name: 'run_multi_scenario_fdp', desc: '4-strategy FDP comparison (Base / Infill / ESP / CO2-EOR)', status: 'ok' },
  { name: 'web_search_petroleum', desc: 'Live web search for SPE-PRMS, geology & industry benchmarks', status: 'ok' },
  { name: 'inspect_active_view_context', desc: 'Reads active chart, table, or 3D viewport on screen', status: 'ok' },
  { name: 'ask_user_popup', desc: 'Interactive missing-file upload & engineering decision popups', status: 'ok' },
];

export function AgentPlanScreen() {
  const activeRuns = usePFStore((s) => s.activeRuns);
  const activeStudy = usePFStore((s) => s.activeStudy);
  const messages = usePFStore((s) => s.messages);
  const launchActiveSimulation = usePFStore((s) => s.launchActiveSimulation);
  const setAiSettingsOpen = usePFStore((s) => s.setAiSettingsOpen);

  const latestRun = activeRuns[0];
  const steps = latestRun?.steps || [
    { id: 's1', label: 'Ingest & QC Audit', stage: 1, status: activeStudy?.qc?.is_complete ? 'DONE' : 'PENDING', duration_s: 0.4, detail: `${activeStudy?.files?.length ?? 0} files` },
    { id: 's2', label: 'PVT & Subsurface Physics', stage: 2, status: activeStudy?.status === 'COMPLETED' ? 'DONE' : 'PENDING', duration_s: 0.8, detail: 'Standing / BL / CRM' },
    { id: 's3', label: '3D TPFA-IMPES Solver', stage: 3, status: activeStudy?.status === 'COMPLETED' ? 'DONE' : 'PENDING', duration_s: 2.1, detail: `${activeStudy?.summary?.active_cells ?? 0} cells` },
    { id: 's4', label: 'Infill Optimization', stage: 4, status: activeStudy?.status === 'COMPLETED' ? 'DONE' : 'PENDING', duration_s: 1.5, detail: 'Sweet-spot ranking' },
    { id: 's5', label: 'SPE-PRMS 500x MC', stage: 5, status: activeStudy?.status === 'COMPLETED' ? 'DONE' : 'PENDING', duration_s: 1.2, detail: 'P90 / P50 / P10' },
  ];

  const traceEntries = messages
    .filter((m) => m.role === 'agent' && (m.thinking_steps?.length || m.tool_steps?.length))
    .slice(-5)
    .flatMap((m) => [
      ...(m.thinking_steps || []).map((t) => ({ kind: 'think', text: t })),
      ...(m.tool_steps || []).map((t) => ({ kind: 'tool', text: `${t.tool}(${JSON.stringify(t.args || {})})` })),
    ]);

  return (
    <PetroFlowShell screen="agent-plan">
      <div className="space-y-4 max-w-[1440px] mx-auto">
        {/* Live Execution Graph */}
        <div className="pf-card p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div>
                <h1 className="text-[14px] font-semibold text-ink">
                  Autonomous Execution Graph — {activeStudy?.name || 'No study selected'}
                </h1>
                <p className="text-[11px] text-slate">
                  Real multi-stage reservoir &amp; FDP pipeline orchestrated by PetroFlow Agent. Every tool call is logged and critic-verified.
                </p>
              </div>
              <AIExplainer
                title="Autonomous Agent Execution Graph"
                whatItIs="Visual DAG of the backend simulation and agentic orchestration stages (QC -> Physics -> 3D TPFA-IMPES -> Infill Optimization -> SPE-PRMS Monte Carlo)."
                howItHelps="Shows exactly which physics stages completed, their runtime, and lets you inspect every tool available to the Agent."
                screen="agent-plan"
                contextSummary={{ study: activeStudy?.name || 'None', run_status: latestRun?.status || 'IDLE', tools_registered: AGENT_TOOLS.length }}
              />
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setAiSettingsOpen(true)} className="pf-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>NVIDIA NIM &amp; Evals</span>
              </button>
              {activeStudy && (
                <button
                  type="button"
                  onClick={() => launchActiveSimulation('full_fdp')}
                  className="pf-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Execute Full Pipeline</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 py-2">
            {steps.map((st, idx) => {
              const cls =
                st.status === 'DONE'
                  ? 'bg-flow text-on-flow border-flow'
                  : st.status === 'RUNNING'
                  ? 'bg-gold text-on-flow border-gold'
                  : st.status === 'FAILED'
                  ? 'bg-fault text-on-flow border-fault'
                  : 'bg-basin/60 text-ink border-line-strong border-dashed';
              return (
                <React.Fragment key={st.id}>
                  <div className={`min-w-[155px] rounded-[11px] border px-3 py-2.5 ${cls}`}>
                    <div className="flex items-center justify-between gap-2 text-[12px] font-semibold">
                      <span>{st.label}</span>
                      <span className="text-[9px] uppercase opacity-80">{st.status}</span>
                    </div>
                    <div className="mt-1 font-mono text-[10px] opacity-80 truncate">{st.detail || `${st.duration_s}s`}</div>
                  </div>
                  {idx < steps.length - 1 && <ArrowRight className="h-3.5 w-3.5 text-slate shrink-0" />}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Bottom 2-column Grid: Live Tool Registry + Live Thinking Trace */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="pf-card p-4">
            <h2 className="text-[13px] font-semibold text-ink mb-3">Registered Agent Tools &amp; Physics Engines ({AGENT_TOOLS.length})</h2>
            <div className="divide-y divide-line max-h-[340px] overflow-y-auto">
              {AGENT_TOOLS.map((t) => (
                <div key={t.name} className="grid grid-cols-[175px_1fr_48px] items-center gap-2 py-2 text-xs">
                  <span className="font-mono text-[11px] font-semibold text-ink truncate">{t.name}</span>
                  <span className="text-[11px] text-slate truncate">{t.desc}</span>
                  <span
                    className="rounded-full px-2 py-0.5 text-center font-mono text-[10px] font-semibold"
                    style={{ backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }}
                  >
                    {t.status}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="pf-card p-4">
            <h2 className="text-[13px] font-semibold text-ink mb-3">Live Agent Thinking &amp; Tool Trace (Persistent SQLite)</h2>
            <div className="rounded-[10px] border border-line bg-basin/80 p-3.5 font-mono text-[11px] space-y-2 leading-relaxed max-h-[340px] overflow-y-auto">
              {traceEntries.length === 0 ? (
                <div className="text-slate">Ask PetroFlow Agent any question on the right panel to watch its live step-by-step thinking trail and tool calls appear here.</div>
              ) : (
                traceEntries.map((line, i) => (
                  <div key={i} className="flex items-start gap-2.5">
                    <span className={`w-[48px] shrink-0 font-semibold ${line.kind === 'tool' ? 'text-water' : 'text-gold'}`}>
                      {line.kind}
                    </span>
                    <span className="text-ink/90 break-words">{line.text}</span>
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
