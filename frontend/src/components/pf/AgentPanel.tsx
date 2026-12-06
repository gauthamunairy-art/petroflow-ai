'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Paperclip,
  Globe,
  Settings,
  Send,
  PanelRightClose,
  PanelRightOpen,
  Maximize2,
  Minimize2,
  ChevronDown,
  ChevronRight,
  Brain,
  ShieldCheck,
  Trash2,
  ExternalLink,
  Wrench,
  SlidersHorizontal,
  Sparkles,
  AlertTriangle,
  X,
  Activity,
  CheckCircle2,
} from 'lucide-react';
import { AgentMessage, AgentMode, ScreenSlug, usePFStore } from '@/lib/pfStore';
import { fmtCurrencyMM, RunLogEntry, RunStep } from '@/lib/v2api';
import { AgentMarkdown } from './AgentMarkdown';
import { ChatInlineWidgets } from './ChatInlineWidgets';

const STARTER_PROMPTS = [
  {
    title: 'Find Optimum Parameters',
    prompt: 'Find the optimum reservoir pressure, producer BHP, and injector BHP parameters for maximum oil, gas, and condensate production and rebuild the model.',
  },
  {
    title: 'Explain 3D Reservoir & Sweep',
    prompt: 'Explain what is happening in this 3D model and bring the live 3D reservoir & production graph here.',
  },
  {
    title: 'Compare 4 FDP Scenarios',
    prompt: 'Compare 4 FDP scenarios and bring the scenarios table and chart here.',
  },
  {
    title: 'Stress-Test Economics',
    prompt: 'What if Brent oil drops to $55/bbl and we increase reservoir pressure to 340 bar?',
  },
];

function ThinkingTrailBlock({ msg }: { msg: AgentMessage }) {
  const [expanded, setExpanded] = useState(false);
  const steps = msg.thinking_steps || [];
  const tools = msg.tool_steps || [];
  const web = msg.web_sources || [];
  if (steps.length === 0 && tools.length === 0 && !msg.critic_verdict) return null;

  const criticScore = msg.critic_verdict ? Math.round((msg.critic_verdict.groundedness_score ?? 1) * 100) : null;
  const blocked = msg.security_audit?.status === 'BLOCKED_INJECTION';

  return (
    <div className="text-[11px]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-full py-1 px-2 -ml-2 text-slate hover:bg-raised/70 hover:text-ink transition-colors"
      >
        <Brain className="h-3 w-3 text-gold shrink-0" aria-hidden="true" />
        <span className="font-medium">
          Thought for {steps.length} step{steps.length === 1 ? '' : 's'}
          {tools.length > 0 ? ` · ${tools.length} tool${tools.length === 1 ? '' : 's'}` : ''}
        </span>
        {blocked ? (
          <span className="rounded-full bg-fault/15 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-fault">
            Guardrail
          </span>
        ) : criticScore !== null ? (
          <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-flow-soft">
            <ShieldCheck className="h-2.5 w-2.5" />
            {criticScore}%
          </span>
        ) : null}
        {expanded ? <ChevronDown className="h-3 w-3 opacity-70" /> : <ChevronRight className="h-3 w-3 opacity-70" />}
      </button>

      {expanded && (
        <div className="mt-1.5 ml-1.5 border-l border-line pl-3 py-1 space-y-2.5 text-[10.5px]">
          {steps.length > 0 && (
            <div className="space-y-1.5">
              {steps.map((s, idx) => (
                <div key={idx} className="flex items-start gap-2 text-slate leading-relaxed">
                  <span className="font-mono text-gold/90 shrink-0">{idx + 1}.</span>
                  <span className="text-ink/80 break-words">{s}</span>
                </div>
              ))}
            </div>
          )}

          {tools.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {tools.map((t, idx) => (
                <span
                  key={idx}
                  title={JSON.stringify(t.output).slice(0, 300)}
                  className="inline-flex items-center gap-1 rounded-md border border-line bg-raised/60 px-2 py-0.5 font-mono text-[10px] text-flow-soft"
                >
                  <Wrench className="h-2.5 w-2.5 shrink-0" />
                  <span>{t.tool}</span>
                </span>
              ))}
            </div>
          )}

          {web.length > 0 && (
            <div className="space-y-1">
              {web.map((w, idx) => (
                <a
                  key={idx}
                  href={w.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 text-[10.5px] text-water hover:underline truncate"
                >
                  <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                  <span className="truncate">{w.title}</span>
                </a>
              ))}
            </div>
          )}

          {msg.source && (
            <div className="text-[9.5px] font-mono text-muted">
              {msg.source}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function LiveDecisionTrailCard({
  active,
  status,
  progress,
  steps,
  logs,
}: {
  active: boolean;
  status: string;
  progress: number;
  steps: RunStep[];
  logs: RunLogEntry[];
}) {
  const [open, setOpen] = useState(active);
  const logBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (active) setOpen(true);
  }, [active]);

  useEffect(() => {
    if (open && logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
    }
  }, [logs.length, open]);

  if (!active && logs.length === 0) return null;

  const pct = Math.max(2, Math.min(100, Math.round((progress || 0) * 100)));
  const runningStep = steps.find((s) => s.status === 'RUNNING');
  const doneCount = steps.filter((s) => s.status === 'DONE').length;

  return (
    <div
      className={`rounded-[12px] border transition-colors ${
        active
          ? 'border-gold/50 bg-basin/85'
          : status === 'FAILED'
          ? 'border-fault/40 bg-basin/70'
          : 'border-line bg-basin/60'
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          {active ? (
            <Activity className="h-3.5 w-3.5 text-gold pf-breathe shrink-0" />
          ) : status === 'FAILED' ? (
            <AlertTriangle className="h-3.5 w-3.5 text-fault shrink-0" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 text-flow-soft shrink-0" />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold text-ink truncate">
                {active ? 'Autonomous Pipeline · Live Decisions' : 'Last Pipeline Decision Trail'}
              </span>
              {active && (
                <span className="rounded-full bg-gold/20 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-gold shrink-0">
                  LIVE {pct}%
                </span>
              )}
              {!active && status === 'COMPLETED' && (
                <span className="rounded-full bg-flow/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-flow-soft shrink-0">
                  {logs.length} steps
                </span>
              )}
            </div>
            <div className="text-[10px] text-slate truncate">
              {runningStep
                ? `${runningStep.label}${runningStep.detail ? ` — ${runningStep.detail}` : ''}`
                : steps.length > 0
                ? `${doneCount}/${steps.length} physics & agent stages · ${status}`
                : `${logs.length} decision log(s)`}
            </div>
          </div>
        </div>
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 text-slate shrink-0" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-slate shrink-0" />
        )}
      </button>

      {active && (
        <div className="px-3 pb-2">
          <div className="h-1 w-full rounded-full bg-raised overflow-hidden">
            <div className="h-full bg-gold transition-all duration-300" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}

      {open && (
        <div
          ref={logBoxRef}
          className="border-t border-line/70 px-3 py-2 max-h-[190px] overflow-y-auto font-mono text-[10px] space-y-1.5"
        >
          {logs.length === 0 ? (
            <div className="text-slate">Waiting for pipeline telemetry...</div>
          ) : (
            logs.map((entry, idx) => {
              const lvlCls =
                entry.level === 'ERROR'
                  ? 'text-fault'
                  : entry.level === 'WARN'
                  ? 'text-amber-300'
                  : entry.level === 'DECISION'
                  ? 'text-gold'
                  : 'text-flow-soft';
              return (
                <div key={`${entry.ts}-${idx}`} className="flex items-start gap-1.5 leading-snug">
                  <span className="text-muted shrink-0">{entry.ts}</span>
                  {entry.stage && (
                    <span className={`font-semibold shrink-0 ${lvlCls}`}>[{entry.stage}]</span>
                  )}
                  <span className="text-ink/90 break-words">{entry.message}</span>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

export function AgentPanel({ screen }: { screen: ScreenSlug }) {
  const router = useRouter();
  const collapsed = usePFStore((s) => s.agentCollapsed);
  const setCollapsed = usePFStore((s) => s.setAgentCollapsed);
  const expanded = usePFStore((s) => s.agentExpanded);
  const setExpanded = usePFStore((s) => s.setAgentExpanded);
  const mobileOpen = usePFStore((s) => s.mobileAgentOpen);
  const setMobileOpen = usePFStore((s) => s.setMobileAgentOpen);
  const agentMode = usePFStore((s) => s.agentMode);
  const setAgentMode = usePFStore((s) => s.setAgentMode);
  const webSearchEnabled = usePFStore((s) => s.webSearchEnabled);
  const setWebSearchEnabled = usePFStore((s) => s.setWebSearchEnabled);
  const setAiSettingsOpen = usePFStore((s) => s.setAiSettingsOpen);
  const setNewStudyModalOpen = usePFStore((s) => s.setNewStudyModalOpen);
  const openTweakDrawer = usePFStore((s) => s.openTweakDrawer);
  const messages = usePFStore((s) => s.messages);
  const sending = usePFStore((s) => s.sending);
  const sendingStage = usePFStore((s) => s.sendingStage);
  const sendMessage = usePFStore((s) => s.sendMessage);
  const clearMemory = usePFStore((s) => s.clearMemory);
  const pendingRoute = usePFStore((s) => s.pendingRoute);
  const clearPendingRoute = usePFStore((s) => s.clearPendingRoute);
  const backendOnline = usePFStore((s) => s.backendOnline);
  const activeStudyName = usePFStore((s) => s.activeStudyName);
  const activeStudyId = usePFStore((s) => s.activeStudyId);
  const liveRunActive = usePFStore((s) => s.liveRunActive);
  const liveRunStudyId = usePFStore((s) => s.liveRunStudyId);
  const liveRunStatus = usePFStore((s) => s.liveRunStatus);
  const liveRunProgress = usePFStore((s) => s.liveRunProgress);
  const liveRunSteps = usePFStore((s) => s.liveRunSteps);
  const liveRunLogs = usePFStore((s) => s.liveRunLogs);
  const showLiveTrail = liveRunStudyId === activeStudyId && (liveRunActive || liveRunLogs.length > 0);

  const [input, setInput] = useState('');
  const [modeOpen, setModeOpen] = useState(false);
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [shortLandscape, setShortLandscape] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const checkH = () => setShortLandscape(window.innerHeight < 520);
    checkH();
    window.addEventListener('resize', checkH);
    return () => window.removeEventListener('resize', checkH);
  }, []);

  const lastAgentMsg = [...messages].reverse().find((m) => m.role === 'agent');
  const nimKeyNeedsRefresh = Boolean(
    lastAgentMsg?.source?.includes('HTTP 403') || lastAgentMsg?.source?.includes('No LLM API key')
  );

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, sending, expanded]);

  useEffect(() => {
    if (pendingRoute && !expanded) {
      clearPendingRoute();
      router.push(pendingRoute);
    } else if (pendingRoute && expanded) {
      clearPendingRoute();
    }
  }, [pendingRoute, clearPendingRoute, router, expanded]);

  useEffect(() => {
    if (!expanded && !mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (expanded) setExpanded(false);
        else if (mobileOpen) setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded, mobileOpen, setExpanded, setMobileOpen]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!input.trim() || sending) return;
    const text = input;
    setInput('');
    setPromptsOpen(false);
    await sendMessage(screen, text);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  if (collapsed && !expanded && !mobileOpen) {
    return (
      <aside className="hidden xl:flex w-[52px] shrink-0 flex-col items-center justify-between border-l border-line bg-panel py-4">
        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            aria-label="Expand PetroFlow Agent panel"
            className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-line bg-raised text-ink hover:border-flow transition-colors"
          >
            <PanelRightOpen className="h-4 w-4" />
          </button>
          <span className="h-2 w-2 rounded-full bg-flow pf-breathe" title="PetroFlow Agent online" />
        </div>
        <span
          className="text-[11px] font-medium text-slate tracking-wide select-none"
          style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
        >
          PetroFlow Agent
        </span>
      </aside>
    );
  }

  // Responsive container:
  // - Full-Screen Studio: full 100dvh overlay on every device
  // - Mobile/Tablet (< xl): slide-over sheet when mobileOpen is true, hidden otherwise
  // - Desktop (xl+): sleek docked right rail
  const wrapperClass = expanded
    ? 'fixed inset-0 z-50 flex h-[100dvh] flex-col bg-basin text-ink overflow-hidden'
    : mobileOpen
    ? 'fixed inset-0 sm:left-auto sm:w-[440px] z-50 flex h-[100dvh] flex-col border-l border-line-strong bg-panel text-ink shadow-2xl overflow-hidden xl:static xl:z-auto xl:h-full xl:w-[372px] xl:shrink-0 xl:border-line xl:shadow-none'
    : 'hidden xl:flex w-[372px] shrink-0 flex-col border-l border-line bg-panel h-full overflow-hidden';

  return (
    <aside aria-label="PetroFlow Agent" className={wrapperClass}>
      {/* Calm, Minimalist Header (compacts automatically on short mobile landscape) */}
      <div className={`flex shrink-0 items-center justify-between gap-2 border-b border-line/80 bg-panel px-3.5 sm:px-4 ${shortLandscape ? 'h-[44px]' : 'h-[52px]'}`}>
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`h-2 w-2 shrink-0 rounded-full pf-breathe ${backendOnline ? 'bg-flow' : 'bg-gas'}`}
            aria-hidden="true"
          />
          <span className="font-display text-[13.5px] font-semibold text-ink truncate">
            {expanded ? 'PetroFlow Agent Studio' : 'PetroFlow Agent'}
          </span>
          {expanded && (
            <span className="hidden sm:inline text-[11px] text-slate truncate">
              · {activeStudyName}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {nimKeyNeedsRefresh && (
            <button
              type="button"
              onClick={() => setAiSettingsOpen(true)}
              className="inline-flex items-center gap-1 rounded-full border border-gas/40 px-2 py-0.5 text-[10px] font-medium text-gas hover:bg-raised"
              title="NVIDIA NIM key returned HTTP 403 — click to update"
            >
              <AlertTriangle className="h-3 w-3" />
              <span>NIM Key</span>
            </button>
          )}

          {expanded && (
            <div className="relative mr-1">
              <button
                type="button"
                onClick={() => setModeOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate hover:bg-raised hover:text-ink transition-colors"
              >
                <span>{agentMode}</span>
                <ChevronDown className="h-3 w-3 opacity-70" />
              </button>
              {modeOpen && (
                <div className="absolute right-0 top-full mt-1 z-30 w-28 rounded-[10px] border border-line-strong bg-panel p-1 shadow-lg">
                  {(['Auto', 'Ask first', 'Manual'] as AgentMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setAgentMode(m);
                        setModeOpen(false);
                      }}
                      className={`w-full rounded-[7px] px-2.5 py-1.5 text-left text-xs ${
                        agentMode === m ? 'bg-flow text-on-flow font-semibold' : 'text-ink hover:bg-raised'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            aria-label={expanded ? 'Exit full-screen agent chat' : 'Expand agent chat to full screen'}
            title={expanded ? 'Exit Full Screen (Esc)' : 'Expand to Full-Screen Studio'}
            className={`flex h-7 items-center justify-center gap-1.5 rounded-[8px] px-2 text-[11px] font-medium transition-colors ${
              expanded
                ? 'bg-raised text-ink hover:bg-flow hover:text-on-flow'
                : 'text-slate hover:bg-raised hover:text-ink'
            }`}
          >
            {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            {expanded && <span>Exit</span>}
          </button>

          <button
            type="button"
            onClick={() => setAiSettingsOpen(true)}
            aria-label="Configure NVIDIA NIM & Agent Evals"
            title="AI Model & Evals Settings"
            className="flex h-7 w-7 items-center justify-center rounded-[8px] text-slate hover:bg-raised hover:text-ink transition-colors"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={clearMemory}
            aria-label="Clear agent memory for this study"
            title="Clear chat history"
            className="flex h-7 w-7 items-center justify-center rounded-[8px] text-slate hover:bg-raised hover:text-fault transition-colors"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>

          {!expanded && (
            <>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close agent drawer"
                title="Close Agent"
                className="flex xl:hidden h-7 w-7 items-center justify-center rounded-[8px] text-slate hover:bg-raised hover:text-ink transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                aria-label="Collapse agent panel"
                title="Collapse panel"
                className="hidden xl:flex h-7 w-7 items-center justify-center rounded-[8px] text-slate hover:bg-raised hover:text-ink transition-colors"
              >
                <PanelRightClose className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Airy, Borderless Conversation Stream */}
      <div ref={scrollRef} className={`flex-1 overflow-y-auto px-3.5 sm:px-6 ${shortLandscape ? 'py-2.5' : 'py-5'}`}>
        <div className={`${shortLandscape ? 'space-y-4' : 'space-y-6'} ${expanded ? 'mx-auto max-w-[820px]' : ''}`}>
          {showLiveTrail && (
            <LiveDecisionTrailCard
              active={liveRunActive}
              status={liveRunStatus}
              progress={liveRunProgress}
              steps={liveRunSteps}
              logs={liveRunLogs}
            />
          )}

          {messages.length === 0 && !sending && (
            <div className="pt-6 space-y-5">
              <div className="space-y-1.5">
                <h3 className="font-display text-base font-semibold text-ink">
                  Ask anything about {activeStudyName}
                </h3>
                <p className="text-xs leading-relaxed text-slate">
                  Find optimal operating parameters, tweak reservoir pressure or condensate yield live, explain any 3D model or chart, or search industry standards.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => sendMessage(screen, item.prompt)}
                    className="group rounded-[12px] border border-line bg-basin/50 hover:border-flow hover:bg-raised/60 px-3.5 py-2.5 text-left transition-colors"
                  >
                    <div className="text-xs font-medium text-ink group-hover:text-flow-soft">{item.title}</div>
                    <div className="text-[11px] text-slate line-clamp-1 mt-0.5">{item.prompt}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => {
            if (m.role === 'user') {
              return (
                <div key={m.id} className="flex justify-end">
                  <div
                    className={`rounded-[16px] border border-line bg-raised px-3.5 py-2 text-ink leading-relaxed ${
                      expanded ? 'max-w-[70%] text-[13.5px]' : 'max-w-[86%] text-[12.5px]'
                    }`}
                  >
                    {m.text}
                  </div>
                </div>
              );
            }

            return (
              <div key={m.id} className="space-y-2.5">
                <ThinkingTrailBlock msg={m} />

                <div className="text-ink/95">
                  <AgentMarkdown content={m.text || ''} expanded={expanded} />
                </div>

                {/* Live Interactive 3D Models, Graphs & Tables inline in Chat */}
                <ChatInlineWidgets widgets={m.ui_widgets} expanded={expanded} />

                {/* Clean Economic Delta Summary (only when What-If ran) */}
                {m.scenario_delta && (
                  <div className="rounded-[12px] border border-line bg-raised/40 px-3.5 py-2.5 font-mono text-[11px] grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div>
                      <div className="text-slate text-[9.5px]">Base NPV</div>
                      <div className="text-ink font-semibold whitespace-nowrap">{fmtCurrencyMM(m.scenario_delta.base_npv_mmusd)}</div>
                    </div>
                    <div>
                      <div className="text-slate text-[9.5px]">Scenario NPV</div>
                      <div className="text-flow-soft font-semibold whitespace-nowrap">{fmtCurrencyMM(m.scenario_delta.scenario_npv_mmusd)}</div>
                    </div>
                    <div>
                      <div className="text-slate text-[9.5px]">Delta</div>
                      <div className="text-ink font-semibold whitespace-nowrap">
                        {fmtCurrencyMM(m.scenario_delta.npv_delta_mmusd, true)} ({m.scenario_delta.npv_delta_pct}%)
                      </div>
                    </div>
                    <div>
                      <div className="text-slate text-[9.5px]">Break-even</div>
                      <div className="text-ink font-semibold whitespace-nowrap">
                        {m.scenario_delta.breakeven_usd_bbl != null ? `$${m.scenario_delta.breakeven_usd_bbl}/bbl` : '—'}
                      </div>
                    </div>
                  </div>
                )}

                {/* Subtle Inline Follow-Up Suggestions */}
                {m.popup?.options && m.popup.options.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {m.popup.options.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => sendMessage(screen, opt)}
                        className="rounded-full border border-line bg-basin/40 px-3 py-1 text-[11px] text-slate hover:border-flow hover:text-ink transition-colors"
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}

                {/* Compact Web Citations */}
                {m.web_sources && m.web_sources.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {m.web_sources.slice(0, 4).map((w, idx) => (
                      <a
                        key={idx}
                        href={w.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-0.5 text-[10px] text-water hover:underline max-w-[260px] truncate"
                      >
                        <Globe className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">{w.title}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {sending && (
            <div className="flex items-center gap-2.5 py-2 text-xs text-slate">
              <Brain className="h-4 w-4 text-gold pf-breathe shrink-0" />
              <span>{sendingStage || 'Thinking step by step, inspecting 3D grid physics, running tools, and verifying numbers...'}</span>
            </div>
          )}
        </div>
      </div>

      {/* Sleek Single-Surface Composer (auto-compacts on short landscape phones!) */}
      <div className={`border-t border-line/80 bg-panel px-3 sm:px-4 ${shortLandscape ? 'py-1.5' : 'py-3'}`}>
        <div className={`relative ${expanded ? 'mx-auto max-w-[820px]' : ''}`}>
          {promptsOpen && (
            <div
              className="absolute bottom-full left-0 right-0 mb-2 z-30 max-h-[55dvh] overflow-y-auto rounded-[14px] border border-line-strong bg-panel p-2 space-y-1"
              style={{ boxShadow: 'var(--shadow-float)' }}
            >
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate">
                Quick Engineering Prompts
              </div>
              {STARTER_PROMPTS.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => {
                    setPromptsOpen(false);
                    sendMessage(screen, item.prompt);
                  }}
                  className="w-full rounded-[9px] px-2.5 py-1.5 text-left hover:bg-raised transition-colors"
                >
                  <div className="text-xs font-medium text-ink">{item.title}</div>
                  <div className="text-[10.5px] text-slate truncate">{item.prompt}</div>
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className={`rounded-[14px] sm:rounded-[16px] border border-line-strong bg-basin/80 transition-colors focus-within:border-flow ${
              shortLandscape ? 'px-3 py-1.5' : 'px-3.5 py-2.5'
            }`}
          >
            <textarea
              rows={shortLandscape ? 1 : 2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask PetroFlow Agent, tweak pressure/BHP/condensate, or summon a 3D model..."
              className={`w-full resize-none bg-transparent text-ink placeholder:text-slate/80 focus:outline-none leading-relaxed ${
                expanded && !shortLandscape ? 'text-[13.5px]' : 'text-[12px]'
              }`}
            />
            <div className={`flex items-center justify-between ${shortLandscape ? 'pt-0.5' : 'pt-1.5'}`}>
              <div className="flex items-center gap-1 text-[11px] text-slate">
                <button
                  type="button"
                  onClick={() => setNewStudyModalOpen(true)}
                  title="Upload field files or create new study"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-raised hover:text-ink transition-colors"
                >
                  <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Upload</span>
                </button>

                <button
                  type="button"
                  onClick={() => setWebSearchEnabled(!webSearchEnabled)}
                  title={webSearchEnabled ? 'Live web search enabled' : 'Live web search disabled'}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors ${
                    webSearchEnabled ? 'text-water bg-raised/70 font-medium' : 'hover:bg-raised hover:text-ink'
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{webSearchEnabled ? 'Web' : 'Web off'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => openTweakDrawer('Live Parameter Lab', 'all')}
                  title="Open Source Values & Live Parameter Tweak Drawer"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-raised hover:text-flow-soft transition-colors"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Tune</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPromptsOpen((v) => !v)}
                  title="Quick engineering prompts"
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors ${
                    promptsOpen ? 'bg-raised text-flow-soft' : 'hover:bg-raised hover:text-ink'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <button
                type="submit"
                disabled={!input.trim() || sending}
                aria-label="Send message to PetroFlow Agent"
                className="flex h-7 w-7 items-center justify-center rounded-full bg-flow text-on-flow hover:brightness-105 disabled:opacity-35 transition-all"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </form>
        </div>
      </div>
    </aside>
  );
}
