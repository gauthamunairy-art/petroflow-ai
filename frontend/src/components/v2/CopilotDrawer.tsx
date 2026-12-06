'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  Loader2,
  Play,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import {
  api,
  type AgentPopup,
  type AgentRoute,
  type AgentToolStep,
  type AIConfigInfo,
  type AITestResult,
  type CopilotResponse,
  type CriticVerdict,
  type PersistedAgentMessage,
} from '@/lib/v2api';

interface CopilotDrawerProps {
  open: boolean;
  onClose: () => void;
  studyId: string;
  studyName: string;
  onNavigateRoute?: (route: AgentRoute) => void;
  onRefreshStudy?: () => void;
  externalPopup?: AgentPopup | null;
  onClearExternalPopup?: () => void;
  onUploadMissingFiles?: (files: FileList) => Promise<void>;
  autoStartTrigger?: number;
}

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  ts: string;
  reasoning?: string;
  toolSteps?: AgentToolStep[];
  delta?: CopilotResponse['scenario_delta'];
  critic?: CriticVerdict | null;
  source?: string;
}

const PRESET_PROMPTS = [
  'What if oil drops to $55/bbl?',
  'Compare 4 FDP scenarios (Base vs Infill vs ESP vs CO2-EOR)',
  'Run Nodal Analysis & ESP lift screening',
  'Optimize 2-rig drilling schedule & payback',
  'Correlate well logs & pay intervals',
];

const PROVIDER_PRESETS: Record<string, { label: string; base_url: string; model: string }> = {
  nvidia_nim: {
    label: 'NVIDIA NIM',
    base_url: 'https://integrate.api.nvidia.com/v1',
    model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  },
  openai: {
    label: 'OpenAI',
    base_url: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  gemini: {
    label: 'Google Gemini',
    base_url: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-flash',
  },
  ollama: {
    label: 'Local Ollama',
    base_url: 'http://127.0.0.1:11434/v1',
    model: 'llama3.1:8b',
  },
};

function fmtTime(epochSec?: number): string {
  const d = epochSec ? new Date(epochSec * 1000) : new Date();
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**')) {
      const inner = tok.slice(2, -2).replace(/`/g, '');
      return (
        <strong key={i} className="font-semibold text-[#F8FAFC]">
          {inner}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`')) {
      return (
        <code key={i} className="rounded bg-[#131C2E] px-1 py-0.5 font-mono text-[11px] text-[#38BDF8]">
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function FormattedAgentText({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1.5">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-1" />;
        if (trimmed.startsWith('### ')) {
          return (
            <div key={idx} className="text-[13px] font-semibold text-[#F8FAFC]">
              {renderInline(trimmed.slice(4))}
            </div>
          );
        }
        if (trimmed.startsWith('- ')) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#38BDF8]" />
              <span>{renderInline(trimmed.slice(2))}</span>
            </div>
          );
        }
        return <div key={idx}>{renderInline(trimmed)}</div>;
      })}
    </div>
  );
}

function hydrateMsgs(rows: PersistedAgentMessage[]): ChatMsg[] {
  return rows.map((m) => ({
    id: m.id,
    role: m.role,
    text: m.content,
    ts: fmtTime(m.created_at),
    reasoning: m.reasoning_trace || undefined,
    toolSteps: m.tool_steps || [],
    delta: m.scenario_delta || undefined,
    critic: m.critic_verdict || undefined,
    source: m.source || undefined,
  }));
}

export function CopilotDrawer({
  open,
  onClose,
  studyId,
  studyName,
  onNavigateRoute,
  onRefreshStudy,
  externalPopup,
  onClearExternalPopup,
  onUploadMissingFiles,
  autoStartTrigger = 0,
}: CopilotDrawerProps) {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [expandedTrace, setExpandedTrace] = useState<Record<string, boolean>>({});
  const [showSettings, setShowSettings] = useState(false);
  const [aiCfg, setAiCfg] = useState<AIConfigInfo>({
    provider: 'nvidia_nim',
    base_url: 'https://integrate.api.nvidia.com/v1',
    model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    has_key: false,
  });
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [cfgSavedMsg, setCfgSavedMsg] = useState('');
  const [testResult, setTestResult] = useState<AITestResult | null>(null);
  const [testingConn, setTestingConn] = useState(false);
  const [activePopup, setActivePopup] = useState<AgentPopup | null>(null);
  const [uploadingMissing, setUploadingMissing] = useState(false);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastAutostartRef = useRef<string>('');

  // Load persisted messages + AI config when study changes
  useEffect(() => {
    let active = true;
    api.getAIConfig().then((c) => active && setAiCfg(c)).catch(() => {});
    api
      .getAgentMessages(studyId)
      .then((res) => {
        if (!active) return;
        if (res.messages.length > 0) {
          setMessages(hydrateMsgs(res.messages));
        } else {
          // Autonomous takeover on first visit to study
          const key = `${studyId}:open`;
          if (lastAutostartRef.current !== key) {
            lastAutostartRef.current = key;
            api
              .autostartAgent(studyId, 'open')
              .then((autoRes) => {
                if (!active) return;
                setMessages(hydrateMsgs(autoRes.messages));
                if (autoRes.reply?.popup) {
                  setActivePopup(autoRes.reply.popup);
                }
                if (autoRes.reply?.refresh_study && onRefreshStudy) {
                  onRefreshStudy();
                }
              })
              .catch(() => {});
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [studyId]);

  // Re-trigger autonomous takeover when user drops new files
  useEffect(() => {
    if (autoStartTrigger > 0) {
      setBusy(true);
      api
        .autostartAgent(studyId, 'upload')
        .then((autoRes) => {
          setMessages(hydrateMsgs(autoRes.messages));
          if (autoRes.reply?.popup) setActivePopup(autoRes.reply.popup);
          if (autoRes.reply?.navigate_route && onNavigateRoute) onNavigateRoute(autoRes.reply.navigate_route);
          if (autoRes.reply?.refresh_study && onRefreshStudy) onRefreshStudy();
        })
        .catch(() => {})
        .finally(() => setBusy(false));
    }
  }, [autoStartTrigger, studyId]);

  useEffect(() => {
    if (externalPopup) setActivePopup(externalPopup);
  }, [externalPopup]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open]);

  const ask = async (qText: string) => {
    const question = qText.trim();
    if (!question || busy) return;
    setInput('');
    const uid = `u_${Date.now()}`;
    setMessages((prev) => [...prev, { id: uid, role: 'user', text: question, ts: fmtTime() }]);
    setBusy(true);
    try {
      const history = messages.slice(-6).map((m) => ({ role: m.role, content: m.text }));
      const res = await api.askCopilot(studyId, question, history);
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: res.answer,
          ts: fmtTime(),
          reasoning: res.reasoning_trace,
          toolSteps: res.tool_steps || [],
          delta: res.scenario_delta,
          critic: res.critic_verdict,
          source: res.source,
        },
      ]);
      if (res.navigate_route && onNavigateRoute) onNavigateRoute(res.navigate_route);
      if (res.refresh_study && onRefreshStudy) onRefreshStudy();
      if (res.popup) setActivePopup(res.popup);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          text: `Agent error: ${err instanceof Error ? err.message : 'Request failed'}`,
          ts: fmtTime(),
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = async () => {
    setCfgSavedMsg('');
    try {
      const saved = await api.updateAIConfig({
        provider: aiCfg.provider,
        base_url: aiCfg.base_url,
        model: aiCfg.model,
        api_key: apiKeyDraft || undefined,
      });
      setAiCfg(saved);
      setApiKeyDraft('');
      setCfgSavedMsg('Saved! Click Test Connection to verify.');
    } catch (e) {
      setCfgSavedMsg(e instanceof Error ? e.message : 'Save failed');
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setTestResult(null);
    try {
      const res = await api.testAIConnection();
      setTestResult(res);
    } catch (e) {
      setTestResult({
        connected: false,
        http_status: 0,
        latency_ms: 0,
        model: aiCfg.model,
        detail: e instanceof Error ? e.message : 'Test failed',
      });
    } finally {
      setTestingConn(false);
    }
  };

  const handleResetChat = async () => {
    await api.clearAgentMessages(studyId).catch(() => {});
    setMessages([]);
  };

  const closePopup = () => {
    setActivePopup(null);
    if (onClearExternalPopup) onClearExternalPopup();
  };

  const handlePopupOption = (opt: string) => {
    closePopup();
    if (opt.toLowerCase().includes('open qc') && onNavigateRoute) {
      onNavigateRoute('qc');
      return;
    }
    if (opt.toLowerCase().includes('keep current')) return;
    if (opt.toLowerCase().includes('apply')) {
      ask('Apply these what-if economic assumptions and re-run the simulation.');
    } else {
      ask(opt);
    }
  };

  const handleMissingUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.length || !onUploadMissingFiles) return;
    setUploadingMissing(true);
    try {
      await onUploadMissingFiles(e.target.files);
      closePopup();
    } finally {
      setUploadingMissing(false);
      e.target.value = '';
    }
  };

  return (
    <>
      {/* Interactive Agent Popup Modal (Screen 3: Field Data Completeness Audit / Engineering Decision Modal) */}
      {activePopup && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-xl border border-sky-500/35 bg-[#0F1623] p-5 shadow-2xl">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {activePopup.kind === 'upload_missing' ? (
                  <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400" />
                ) : (
                  <Bot className="h-5 w-5 shrink-0 text-sky-400" />
                )}
                <div>
                  <h3 className="text-[16px] font-semibold text-[#F8FAFC]">{activePopup.title}</h3>
                  <p className="font-mono text-[11px] text-[#94A3B8]">{studyName} · Autonomous Agent</p>
                </div>
              </div>
              <button
                onClick={closePopup}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                aria-label="Close popup"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mb-4 text-[14px] leading-relaxed text-slate-200">{activePopup.question}</p>

            {activePopup.kind === 'upload_missing' && (
              <div className="mb-4 rounded-lg border border-amber-500/35 bg-amber-500/10 p-3.5">
                <div className="mb-2 flex items-center gap-1.5 font-mono text-[11px] font-semibold text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Audit Warning: Critical Missing File(s)
                </div>
                {activePopup.missing_files && activePopup.missing_files.length > 0 && (
                  <ul className="mb-3 space-y-1 font-mono text-[12px] text-amber-200">
                    {activePopup.missing_files.map((mf) => (
                      <li key={mf}>• {mf}</li>
                    ))}
                  </ul>
                )}
                <label className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#131C2E] border border-sky-500/40 px-4 py-2.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/15">
                  {uploadingMissing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {uploadingMissing
                    ? 'Uploading & Re-Auditing...'
                    : `Upload ${activePopup.missing_files?.[0] || 'Missing File(s)'}`}
                  <input type="file" multiple className="hidden" onChange={handleMissingUpload} />
                </label>
              </div>
            )}

            {activePopup.options && activePopup.options.length > 0 && (
              <div className="flex flex-col gap-2">
                {activePopup.options.map((opt, idx) => (
                  <button
                    key={opt}
                    onClick={() => handlePopupOption(opt)}
                    className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-left text-[13px] font-medium transition ${
                      idx === 0
                        ? 'border-sky-500/45 bg-sky-500/15 text-sky-100 hover:bg-sky-500/25'
                        : 'border-slate-700/70 bg-[#131C2E] text-slate-200 hover:border-slate-500 hover:text-white'
                    }`}
                  >
                    <span>{opt}</span>
                    <Play className="h-3.5 w-3.5 shrink-0 opacity-75" />
                  </button>
                ))}
              </div>
            )}

            <div className="mt-4 flex justify-end border-t border-slate-800/80 pt-3">
              <button
                onClick={closePopup}
                className="rounded-lg border border-slate-700/80 px-3 py-1.5 text-xs text-slate-400 hover:text-white"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Slide-Over Autonomous Engineering Copilot Drawer (Exact Screen 3 / S13 Layout) */}
      {open && (
        <aside className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[440px] flex-col border-l border-slate-700/35 bg-[#0F1623] shadow-2xl">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-700/30 px-4 py-3.5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-500/35 bg-sky-500/15 text-sky-400">
                <Sparkles className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-[#F8FAFC]">What-If Engineering Copilot</h2>
                <p className="max-w-[240px] truncate font-mono text-[11px] text-[#94A3B8]">
                  Active Analysis · {studyName}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={handleResetChat}
                className="rounded-md p-1.5 text-slate-400 hover:bg-[#131C2E] hover:text-rose-400"
                title="Clear conversation memory"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => setShowSettings((v) => !v)}
                className={`rounded-md p-1.5 transition ${
                  showSettings ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:bg-[#131C2E] hover:text-white'
                }`}
                title="Configure LLM API Provider (NVIDIA NIM, OpenAI, Gemini, Ollama)"
              >
                <Settings className="h-4 w-4" />
              </button>
              <button
                onClick={onClose}
                className="rounded-md p-1.5 text-slate-400 hover:bg-[#131C2E] hover:text-white"
                aria-label="Close Copilot"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* LLM Provider Settings & Live Connection Probe */}
          {showSettings && (
            <div className="border-b border-slate-700/35 bg-[#070B12] p-3.5 text-xs">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-sky-400">
                  LLM Brain Provider
                </span>
                <span className="font-mono text-[11px] text-slate-400">
                  {aiCfg.has_key ? 'Key configured' : 'No key set'}
                </span>
              </div>
              <div className="mb-2.5 flex flex-wrap gap-1.5">
                {Object.entries(PROVIDER_PRESETS).map(([k, p]) => (
                  <button
                    key={k}
                    onClick={() => setAiCfg({ ...aiCfg, provider: k, base_url: p.base_url, model: p.model })}
                    className={`rounded-md border px-2 py-1 text-[11px] ${
                      aiCfg.provider === k
                        ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                        : 'border-slate-700/60 bg-[#0F1623] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="space-y-2">
                <input
                  value={aiCfg.base_url}
                  onChange={(e) => setAiCfg({ ...aiCfg, base_url: e.target.value })}
                  placeholder="Base URL"
                  className="w-full rounded-md border border-slate-700/70 bg-[#0F1623] px-2.5 py-1.5 font-mono text-[11px] text-slate-200"
                />
                <input
                  value={aiCfg.model}
                  onChange={(e) => setAiCfg({ ...aiCfg, model: e.target.value })}
                  placeholder="Model ID"
                  className="w-full rounded-md border border-slate-700/70 bg-[#0F1623] px-2.5 py-1.5 font-mono text-[11px] text-slate-200"
                />
                <input
                  type="password"
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                  placeholder="Paste API Key (stored server-side only)"
                  className="w-full rounded-md border border-slate-700/70 bg-[#0F1623] px-2.5 py-1.5 font-mono text-[11px] text-slate-200"
                />
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleSaveConfig}
                    className="rounded-md bg-sky-500 px-3 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-sky-400"
                  >
                    Save Provider
                  </button>
                  <button
                    onClick={handleTestConnection}
                    disabled={testingConn}
                    className="flex items-center gap-1 rounded-md border border-slate-700 bg-[#131C2E] px-3 py-1.5 text-[11px] font-medium text-slate-200 hover:border-sky-500/40"
                  >
                    {testingConn && <Loader2 className="h-3 w-3 animate-spin" />}
                    Test Connection
                  </button>
                </div>
                {cfgSavedMsg && <p className="font-mono text-[11px] text-emerald-400">{cfgSavedMsg}</p>}
                {testResult && (
                  <div
                    className={`rounded-md border px-2.5 py-1.5 font-mono text-[11px] ${
                      testResult.connected
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    }`}
                  >
                    {testResult.connected ? '✓ Connected' : `HTTP ${testResult.http_status}`} ({testResult.latency_ms}ms):{' '}
                    {testResult.detail}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Quick Engineering Prompts */}
          <div className="flex gap-1.5 overflow-x-auto border-b border-slate-700/30 px-3.5 py-2.5">
            {PRESET_PROMPTS.map((p) => (
              <button
                key={p}
                onClick={() => ask(p)}
                disabled={busy}
                className="shrink-0 rounded-md border border-slate-700/60 bg-[#131C2E] px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-sky-500/50 hover:text-sky-300"
              >
                {p}
              </button>
            ))}
          </div>

          {/* Persistent Agent Messages */}
          <div ref={scrollRef} className="flex-1 space-y-3.5 overflow-y-auto p-4">
            {messages.length === 0 && !busy && (
              <div className="rounded-lg border border-slate-700/40 bg-[#131C2E] p-3.5 text-[13px] text-slate-300">
                Autonomous Agent initialized with 13 petroleum engineering tools & numeric groundedness critic. Ask any
                what-if, nodal, rig-scheduling, or scenario-ranking question below.
              </div>
            )}

            {messages.map((m) => (
              <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                <div
                  className={`max-w-[95%] rounded-xl px-3.5 py-3 text-[13px] leading-relaxed ${
                    m.role === 'user'
                      ? 'border border-sky-500/40 bg-[#131C2E] text-[#F8FAFC]'
                      : 'border border-slate-700/40 bg-[#070B12]/90 text-slate-200'
                  }`}
                >
                  {/* Executed Tool Chips + Critic Groundedness Badge */}
                  {m.role === 'assistant' && ((m.toolSteps && m.toolSteps.length > 0) || m.critic) && (
                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                      {m.toolSteps?.map((st, idx) => (
                        <span
                          key={`${st.tool}_${idx}`}
                          className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] text-sky-300"
                        >
                          <Wrench className="h-2.5 w-2.5" />
                          {st.tool}
                        </span>
                      ))}
                      {m.critic && (
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                            m.critic.passed
                              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                              : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                          }`}
                        >
                          <ShieldCheck className="h-2.5 w-2.5" />
                          {Math.round(m.critic.groundedness_score * 100)}% Grounded
                        </span>
                      )}
                    </div>
                  )}

                  <FormattedAgentText text={m.text} />

                  {/* Compact NPV Impact Summary Card (Exact Screen 3 Figure 3 Match) */}
                  {m.delta && (
                    <div className="mt-3 rounded-lg border border-slate-700/60 bg-[#0F1623] p-3">
                      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                        Compact NPV Impact Summary
                      </div>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 font-mono text-[12px] tabular-nums">
                        <div className="flex justify-between">
                          <span className="text-[#94A3B8]">Current Case</span>
                          <span className="font-semibold text-[#F8FAFC]">${m.delta.base_npv_mmusd}M</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#94A3B8]">Impact</span>
                          <span className={m.delta.npv_delta_mmusd >= 0 ? 'font-semibold text-[#10B981]' : 'font-semibold text-[#F43F5E]'}>
                            {m.delta.npv_delta_mmusd >= 0 ? '+' : ''}${m.delta.npv_delta_mmusd}M
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#94A3B8]">Scenario A</span>
                          <span className="font-semibold text-[#38BDF8]">${m.delta.scenario_npv_mmusd}M</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#94A3B8]">Delta</span>
                          <span className={m.delta.npv_delta_pct >= 0 ? 'font-semibold text-[#10B981]' : 'font-semibold text-[#F43F5E]'}>
                            {m.delta.npv_delta_pct >= 0 ? '+' : ''}
                            {m.delta.npv_delta_pct}%
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Collapsible NIM / Agent Reasoning Trace */}
                  {m.reasoning && (
                    <div className="mt-2.5 overflow-hidden rounded-lg border border-slate-700/50 bg-[#0F1623]">
                      <button
                        onClick={() => setExpandedTrace((e) => ({ ...e, [m.id]: !e[m.id] }))}
                        className="flex w-full items-center justify-between px-3 py-1.5 text-[11px] font-medium text-sky-400 hover:bg-[#131C2E]"
                      >
                        <span>+ NIM / Agent Reasoning Trace</span>
                        {expandedTrace[m.id] ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </button>
                      {expandedTrace[m.id] && (
                        <div className="border-t border-slate-800 px-3 py-2 font-mono text-[11px] leading-relaxed text-slate-300">
                          <pre className="whitespace-pre-wrap">{m.reasoning}</pre>
                          {m.source && <div className="mt-1.5 text-[10px] text-slate-500">Engine: {m.source}</div>}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-500">
                    <span>{m.ts}</span>
                    {m.critic?.passed && (
                      <span className="inline-flex items-center gap-1 text-emerald-500/80">
                        <CheckCircle2 className="h-2.5 w-2.5" /> Verified
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}

            {busy && (
              <div className="flex items-center gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Agent executing tools & verifying numeric groundedness...
              </div>
            )}
          </div>

          {/* Export Shortcuts + Input Bar (Exact Screen 3 Figure 3 Bottom Footer) */}
          <div className="border-t border-slate-700/30 bg-[#070B12] p-3.5">
            <div className="mb-2.5 grid grid-cols-2 gap-2">
              <a
                href={api.exportUrl(studyId, 'schedule_patch')}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700/70 bg-[#0F1623] px-3 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-sky-500/40 hover:text-sky-300"
              >
                <Download className="h-3.5 w-3.5 text-sky-400" />
                .DATA Patch File
              </a>
              <a
                href={api.exportUrl(studyId, 'pdf_brief')}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700/70 bg-[#0F1623] px-3 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-sky-500/40 hover:text-sky-300"
              >
                <FileText className="h-3.5 w-3.5 text-emerald-400" />
                PDF Brief Report
              </a>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                ask(input);
              }}
              className="flex items-center gap-2"
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask a what-if (e.g. What if oil drops to $55/bbl?)"
                className="flex-1 rounded-lg border border-slate-700/80 bg-[#0F1623] px-3 py-2 text-xs text-[#F8FAFC] placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy || !input.trim()}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#38BDF8] text-slate-950 transition hover:bg-sky-300 disabled:opacity-40"
                aria-label="Send to Autonomous Agent"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </aside>
      )}
    </>
  );
}
