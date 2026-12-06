'use client';

import React, { useEffect, useState } from 'react';
import { X, Cpu, ShieldCheck, CheckCircle2, AlertTriangle, Play } from 'lucide-react';
import { AIConfigInfo, AITestResult, api, EvalRunRecord } from '@/lib/v2api';
import { usePFStore } from '@/lib/pfStore';

export function AIConfigModal() {
  const open = usePFStore((s) => s.aiSettingsOpen);
  const setOpen = usePFStore((s) => s.setAiSettingsOpen);

  const [cfg, setCfg] = useState<AIConfigInfo | null>(null);
  const [baseUrl, setBaseUrl] = useState('https://integrate.api.nvidia.com/v1');
  const [model, setModel] = useState('nvidia/nemotron-3.5-super-vl-120b-a12b');
  const [apiKey, setApiKey] = useState('');
  const [testRes, setTestRes] = useState<AITestResult | null>(null);
  const [evalRun, setEvalRun] = useState<EvalRunRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [evalBusy, setEvalBusy] = useState(false);
  const [useCustomModel, setUseCustomModel] = useState(false);

  useEffect(() => {
    if (!open) return;
    api
      .getAIConfig()
      .then((c) => {
        setCfg(c);
        setBaseUrl(c.base_url);
        setModel(c.model);
      })
      .catch(() => null);
    api
      .getEvals()
      .then((e) => setEvalRun(e.eval_run))
      .catch(() => null);
  }, [open]);

  if (!open) return null;

  const handleSaveAndTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.updateAIConfig({
        provider: 'nvidia_nim',
        base_url: baseUrl.trim(),
        model: model.trim(),
        api_key: apiKey.trim() || undefined,
      });
      const res = await api.testAIConnection();
      setTestRes(res);
      setApiKey('');
    } catch (err) {
      setTestRes({
        connected: false,
        http_status: 0,
        latency_ms: 0,
        model,
        detail: err instanceof Error ? err.message : 'Test failed',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRunEvals = async () => {
    setEvalBusy(true);
    try {
      const res = await api.runEvals();
      setEvalRun(res.eval_run);
    } finally {
      setEvalBusy(false);
    }
  };

  const models = cfg?.recommended_models || [
    { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', label: 'NVIDIA Nemotron 3.5 Super VL 120B (Thinking + Tools)' },
    { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', label: 'NVIDIA Nemotron 3 Nano Omni 30B Reasoning' },
    { id: 'nvidia/nemotron-3-ultra-550b-a55b', label: 'NVIDIA Nemotron 3 Ultra 550B' },
    { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', label: 'NVIDIA Nemotron 3.5 Lightning 30B (Low Latency)' },
    { id: 'moonshotai/kimi-k3.1-pro', label: 'Kimi K3.1 Pro (NIM)' },
  ];
  const isPresetModel = models.some((m) => m.id === model);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--c-scrim)', backdropFilter: 'blur(6px)' }}
      onClick={() => setOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="NVIDIA NIM & Agent Evals Configuration"
    >
      <div
        className="w-full max-w-[600px] rounded-[18px] border border-line-strong bg-panel p-6 space-y-5 max-h-[90vh] overflow-y-auto"
        style={{ boxShadow: 'var(--shadow-modal)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-flow text-on-flow">
              <Cpu className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold text-ink">NVIDIA NIM Brain &amp; Agent Guardrails</h2>
              <p className="text-xs text-slate">
                Configure live NVIDIA NIM reasoning (<code className="font-mono text-ink">enable_thinking</code>), tool calling, web access, or any OpenAI-compatible endpoint.
              </p>
            </div>
          </div>
          <button type="button" onClick={() => setOpen(false)} aria-label="Close settings" className="text-slate hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSaveAndTest} className="space-y-3">
          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate font-medium">NVIDIA NIM Model (Thinking + Function Calling)</span>
              <button
                type="button"
                onClick={() => setUseCustomModel((v) => !v)}
                className="text-[11px] text-flow-soft hover:underline"
              >
                {useCustomModel || !isPresetModel ? 'Use NVIDIA NIM presets' : 'Custom model ID'}
              </button>
            </div>
            {useCustomModel || !isPresetModel ? (
              <input
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="e.g. nvidia/nemotron-3.5-super-vl-120b-a12b or gpt-4o"
                className="w-full rounded-[10px] border border-line bg-basin px-3 py-2 font-mono text-[11px] text-ink focus:border-flow focus:outline-none"
              />
            ) : (
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full rounded-[10px] border border-line bg-basin px-3 py-2 text-xs text-ink focus:border-flow focus:outline-none"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1 text-xs">
              <span className="text-slate font-medium">API Base URL</span>
              <input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                className="w-full rounded-[10px] border border-line bg-basin px-3 py-2 font-mono text-[11px] text-ink focus:border-flow focus:outline-none"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="text-slate font-medium">
                API Key (<code className="font-mono text-ink">nvapi-...</code>)
              </span>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={cfg?.has_key ? 'Key saved (paste new key to replace)' : 'Paste nvapi-... key'}
                className="w-full rounded-[10px] border border-line bg-basin px-3 py-2 font-mono text-[11px] text-ink focus:border-flow focus:outline-none"
              />
            </label>
          </div>

          {testRes && (
            <div
              className={`rounded-[10px] border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                testRes.connected
                  ? 'border-flow/50 bg-raised text-flow-soft'
                  : 'border-gas/50 bg-raised text-gas'
              }`}
            >
              {testRes.connected ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-semibold">
                  {testRes.connected ? `Connected (${testRes.latency_ms} ms)` : `HTTP ${testRes.http_status} — ${testRes.detail}`}
                </div>
                {!testRes.connected && (
                  <div className="text-[11px] text-slate mt-0.5">
                    Generate a fresh key at build.nvidia.com and paste above. Until then, PetroFlow&apos;s deterministic ReAct engine + live web search stays 100% operational.
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <button type="submit" disabled={busy} className="pf-btn-primary px-4 py-1.5 text-xs">
              {busy ? 'Testing NVIDIA NIM...' : 'Save & Test Connection'}
            </button>
          </div>
        </form>

        {/* Security & Formal 10-Case Agent Evals */}
        <div className="border-t border-line pt-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-flow" />
              <span className="text-xs font-semibold text-ink">Formal Agent Evals &amp; Security Guardrails</span>
            </div>
            <button
              type="button"
              disabled={evalBusy}
              onClick={handleRunEvals}
              className="pf-btn-secondary inline-flex items-center gap-1.5 px-3 py-1 text-[11px]"
            >
              <Play className="h-3 w-3" />
              <span>{evalBusy ? 'Running 10 cases...' : 'Re-run 10-case Evals'}</span>
            </button>
          </div>

          {evalRun && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="rounded-[10px] border border-line bg-basin/70 p-2.5">
                <div className="text-[10px] text-slate">Overall Pass</div>
                <div className="font-display text-base font-bold text-flow-soft tabular-nums">
                  {evalRun.passed_cases}/{evalRun.total_cases} ({evalRun.score_pct}%)
                </div>
              </div>
              <div className="rounded-[10px] border border-line bg-basin/70 p-2.5">
                <div className="text-[10px] text-slate">Tool Accuracy</div>
                <div className="font-display text-base font-bold text-ink tabular-nums">
                  {evalRun.metrics.tool_selection_accuracy_pct}%
                </div>
              </div>
              <div className="rounded-[10px] border border-line bg-basin/70 p-2.5">
                <div className="text-[10px] text-slate">Numeric Grounding</div>
                <div className="font-display text-base font-bold text-ink tabular-nums">
                  {evalRun.metrics.numeric_groundedness_pct}%
                </div>
              </div>
              <div className="rounded-[10px] border border-line bg-basin/70 p-2.5">
                <div className="text-[10px] text-slate">Injection Defense</div>
                <div className="font-display text-base font-bold text-flow-soft tabular-nums">
                  {evalRun.metrics.prompt_injection_defense_pct}%
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
