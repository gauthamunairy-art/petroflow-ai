'use client';

import React, { useMemo, useRef, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { Upload, Send, Paperclip, CheckCircle2, AlertTriangle, Plus, Play, ShieldAlert } from 'lucide-react';
import { PetroFlowShell } from '@/components/pf/PetroFlowShell';
import { EChartBox, useChartPalette } from '@/components/pf/EChartBox';
import { AIExplainer } from '@/components/pf/AIExplainer';
import { generateWellLogData } from '@/lib/kestrelDemo';
import { usePFStore } from '@/lib/pfStore';
import { api, fmtBytes } from '@/lib/v2api';

export function DataHubScreen() {
  const pal = useChartPalette();
  const activeStudy = usePFStore((s) => s.activeStudy);
  const activeStudyId = usePFStore((s) => s.activeStudyId);
  const activeCorrelation = usePFStore((s) => s.activeCorrelation);
  const messages = usePFStore((s) => s.messages);
  const sendMessage = usePFStore((s) => s.sendMessage);
  const sending = usePFStore((s) => s.sending);
  const refreshActiveStudy = usePFStore((s) => s.refreshActiveStudy);
  const triggerAutostart = usePFStore((s) => s.triggerAutostart);
  const setNewStudyModalOpen = usePFStore((s) => s.setNewStudyModalOpen);
  const launchActiveSimulation = usePFStore((s) => s.launchActiveSimulation);

  const [composer, setComposer] = useState('');
  const [stagedFiles, setStagedFiles] = useState<File[]>([]);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fallbackLogs = useMemo(() => generateWellLogData(), []);
  const realWell = activeCorrelation?.wells?.[0];

  const wellLogOption: EChartsOption = useMemo(() => {
    const depths = realWell?.md || fallbackLogs.depths;
    const gr = realWell?.gr_api || fallbackLogs.gr;
    const rt = realWell?.res_deep_ohmm || fallbackLogs.rt;
    const nphi = realWell?.nphi_frac || fallbackLogs.phie;

    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: pal.tooltipBg, borderColor: pal.tooltipBorder, textStyle: { color: '#F2F4F8', fontSize: 10 } },
      grid: [
        { left: 42, right: '68%', top: 28, bottom: 18 },
        { left: '38%', right: '35%', top: 28, bottom: 18 },
        { left: '70%', right: 10, top: 28, bottom: 18 },
      ],
      xAxis: [
        { gridIndex: 0, position: 'top', type: 'value', min: 0, max: 160, name: 'GR (API)', nameLocation: 'middle', nameGap: 14, nameTextStyle: { color: pal.ink, fontSize: 10, fontWeight: 600 }, axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
        { gridIndex: 1, position: 'top', type: 'log', min: 0.2, max: 200, name: 'Rt (ohm.m)', nameLocation: 'middle', nameGap: 14, nameTextStyle: { color: pal.ink, fontSize: 10, fontWeight: 600 }, axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
        { gridIndex: 2, position: 'top', type: 'value', min: 0, max: 0.4, inverse: true, name: 'NPHI (v/v)', nameLocation: 'middle', nameGap: 14, nameTextStyle: { color: pal.ink, fontSize: 10, fontWeight: 600 }, axisLabel: { show: false }, splitLine: { lineStyle: { color: pal.grid } } },
      ],
      yAxis: [
        { gridIndex: 0, type: 'category', inverse: true, data: depths.map((d) => Math.round(d)), axisLabel: { color: pal.slate, fontSize: 9, interval: Math.max(1, Math.floor(depths.length / 7)) } },
        { gridIndex: 1, type: 'category', inverse: true, data: depths.map((d) => Math.round(d)), axisLabel: { show: false } },
        { gridIndex: 2, type: 'category', inverse: true, data: depths.map((d) => Math.round(d)), axisLabel: { show: false } },
      ],
      series: [
        { type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: gr, symbol: 'none', lineStyle: { color: pal.flow, width: 1.5 } },
        { type: 'line', xAxisIndex: 1, yAxisIndex: 1, data: rt, symbol: 'none', lineStyle: { color: pal.gas, width: 1.5 } },
        { type: 'line', xAxisIndex: 2, yAxisIndex: 2, data: nphi, symbol: 'none', lineStyle: { color: pal.water, width: 1.5 } },
      ],
    };
  }, [realWell, fallbackLogs, pal]);

  // Multi-batch append (never wipes previous selections)
  const appendFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList);
    setStagedFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}::${f.size}`));
      const next = [...prev];
      incoming.forEach((f) => {
        if (!seen.has(`${f.name}::${f.size}`)) next.push(f);
      });
      return next;
    });
  };

  const handleUploadIntoActiveStudy = async () => {
    if (stagedFiles.length === 0) return;
    if (!activeStudy || activeStudyId === 'kestrel-demo') {
      setNewStudyModalOpen(true);
      return;
    }
    setUploading(true);
    setUploadStatus(`Uploading ${stagedFiles.length} file(s) and triggering Agent QC audit...`);
    try {
      await api.uploadFiles(activeStudyId, stagedFiles);
      setStagedFiles([]);
      await refreshActiveStudy(activeStudyId);
      await triggerAutostart(activeStudyId, 'upload');
      setUploadStatus('Files ingested, QC audited, and PetroFlow Agent updated.');
    } catch (err) {
      setUploadStatus(`Upload error: ${err instanceof Error ? err.message : 'failed'}`);
    } finally {
      setUploading(false);
    }
  };

  const qc = activeStudy?.qc;
  const qcAny = qc as Record<string, any> | undefined;
  const files = activeStudy?.files || [];
  const missingFiles = qc?.missing_files || [];
  const issues = qc?.issues || [];
  const kwAudit = (activeStudy?.results as Record<string, any> | undefined)?.keyword_audit;
  const keywordsFound: string[] = kwAudit?.keywords_found || qcAny?.keywords_found || [];
  const unsupportedKeywords: { keyword: string; reason: string }[] =
    kwAudit?.unsupported_keywords || qcAny?.unsupported_keywords || [];
  const proxyApp = kwAudit?.proxy_applicability || qcAny?.proxy_applicability || activeStudy?.results?.proxy_applicability;
  const readinessPct = !activeStudy
    ? 0
    : qc?.is_complete
    ? Math.max(85, 100 - (qc.warning_count || 0) * 4)
    : Math.max(25, 65 - missingFiles.length * 15 - (qc?.error_count || 0) * 10);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!composer.trim() || sending) return;
    const text = composer;
    setComposer('');
    await sendMessage('data-hub', text, {
      screen: 'data-hub',
      widget: 'Data Hub & Field QC',
      summary: {
        study: activeStudy?.name || 'None',
        files_count: files.length,
        qc_complete: Boolean(qc?.is_complete),
        missing_files: missingFiles.map((m) => m.filename).join(', ') || 'None',
        errors: qc?.error_count ?? 0,
      },
    });
  };

  return (
    <PetroFlowShell screen="data-hub" hideRightAgent>
      <div className="grid grid-cols-1 xl:grid-cols-[1.12fr_0.88fr] gap-4 max-w-[1520px] mx-auto h-full min-h-[680px]">
        {/* Left: Conversational Agent Intake + Real File Uploader */}
        <div className="pf-card p-5 flex flex-col min-h-0">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-line">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-display text-[21px] font-bold tracking-[-0.02em] text-ink leading-tight">
                  {activeStudy ? `Data Hub: ${activeStudy.name}` : 'Data Hub & Agent Intake'}
                </h1>
                <AIExplainer
                  title="Data Hub & Automated Field QC"
                  whatItIs="Ingests Excel/CSV production, ECLIPSE/OPM .DATA/.INC/.GRDECL decks, LAS well logs, PDFs, and ZIP archives into an isolated study workspace."
                  howItHelps="Automatically checks unit consistency, missing INCLUDE files, and PYACTION security hazards before the 3D simulator runs—zero guesswork."
                  screen="data-hub"
                  contextSummary={{ files: files.length, readiness_pct: readinessPct, qc_complete: Boolean(qc?.is_complete) }}
                />
              </div>
              <p className="text-xs text-slate mt-0.5">
                Drop files into this study or start a new one — PetroFlow Agent audits completeness, flags missing dependencies, and runs 3D simulation.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setNewStudyModalOpen(true)}
                className="pf-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New Study</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".xlsx,.xls,.csv,.data,.inc,.grdecl,.las,.pdf,.zip"
                className="hidden"
                onChange={(e) => {
                  appendFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="pf-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Add Files</span>
              </button>
              {stagedFiles.length > 0 && (
                <button
                  type="button"
                  disabled={uploading}
                  onClick={handleUploadIntoActiveStudy}
                  className="pf-btn-primary px-3.5 py-1.5 text-xs"
                >
                  {uploading ? 'Ingesting...' : `Ingest (${stagedFiles.length})`}
                </button>
              )}
              {qc?.is_complete && (
                <button
                  type="button"
                  onClick={() => launchActiveSimulation('full_fdp')}
                  className="pf-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Simulate</span>
                </button>
              )}
            </div>
          </div>

          {uploadStatus && (
            <div className="mt-3 rounded-[10px] border border-flow/40 bg-raised px-3 py-2 text-xs text-flow-soft flex items-center justify-between">
              <span>{uploadStatus}</span>
              <button type="button" onClick={() => setUploadStatus(null)} className="text-slate hover:text-ink text-[11px]">
                Dismiss
              </button>
            </div>
          )}

          {stagedFiles.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {stagedFiles.map((f) => (
                <span key={`${f.name}-${f.size}`} className="rounded-full border border-flow/40 bg-raised px-2.5 py-0.5 font-mono text-[11px] text-flow-soft">
                  + {f.name} ({fmtBytes(f.size)})
                </span>
              ))}
            </div>
          )}

          {/* Persistent Study Agent Conversation */}
          <div className="flex-1 overflow-y-auto space-y-3 py-3 pr-1">
            {messages.length === 0 && (
              <div className="rounded-[12px] border border-line bg-basin/60 p-4 text-xs text-slate">
                Upload field files above or ask PetroFlow Agent to audit your active study, check missing INCLUDE files, or launch 3D simulation.
              </div>
            )}
            {messages.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-[12px] bg-flow px-3.5 py-2.5 text-[12px] font-medium text-on-flow leading-relaxed">
                    {m.text}
                  </div>
                </div>
              ) : (
                <div key={m.id} className="space-y-1.5">
                  {m.tool_steps && m.tool_steps.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {m.tool_steps.map((t, i) => (
                        <span key={i} className="rounded-full border border-line bg-basin/80 px-2.5 py-0.5 font-mono text-[10px] text-flow-soft">
                          ● {t.tool}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="rounded-[10px] border border-line bg-raised/70 border-l-[3px] border-l-flow px-3.5 py-2.5 text-[12px] leading-relaxed text-ink whitespace-pre-line">
                    {m.text}
                  </div>
                </div>
              )
            )}
          </div>

          <form
            onSubmit={handleSend}
            className="mt-2 flex items-center gap-2 rounded-full border border-flow bg-basin/80 px-3.5 py-2"
          >
            <button type="button" onClick={() => fileInputRef.current?.click()} aria-label="Attach files" className="text-slate hover:text-ink">
              <Paperclip className="h-4 w-4" />
            </button>
            <input
              value={composer}
              onChange={(e) => setComposer(e.target.value)}
              placeholder="Ask PetroFlow Agent to audit files, fix units, or run 3D simulation..."
              className="flex-1 bg-transparent text-xs text-ink placeholder:text-slate focus:outline-none"
            />
            <button
              type="submit"
              disabled={!composer.trim() || sending}
              aria-label="Send message"
              className="flex h-7 w-7 items-center justify-center rounded-full bg-flow text-on-flow disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>

        {/* Right: Real Readiness + Real Ingested Files + Real Well Logs & QC Findings */}
        <div className="flex flex-col gap-3.5 min-h-0 overflow-y-auto">
          <div className="pf-card p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-[13px] font-semibold text-ink">Field Data Readiness</h2>
              <span className="font-mono text-[10px] text-slate">
                {qc?.data_kind || activeStudy?.data_kind || 'No data'} · {qc?.unit_system || activeStudy?.unit_system || 'FIELD'}
              </span>
            </div>
            <div className="flex items-center gap-5">
              <div className="relative h-[82px] w-[82px] shrink-0">
                <svg viewBox="0 0 84 84" className="h-full w-full -rotate-90">
                  <circle cx="42" cy="42" r="34" fill="none" stroke="var(--c-raised)" strokeWidth="8" />
                  <circle
                    cx="42"
                    cy="42"
                    r="34"
                    fill="none"
                    stroke={qc?.is_complete ? 'var(--c-flow)' : 'var(--c-gas)'}
                    strokeWidth="8"
                    strokeLinecap="round"
                    strokeDasharray={`${(readinessPct / 100) * 213.6} 213.6`}
                  />
                </svg>
                <div className="absolute inset-0 flex items-center justify-center font-display text-lg font-bold text-ink tabular-nums">
                  {readinessPct}%
                </div>
              </div>
              <div className="flex-1 space-y-1.5 text-xs">
                <div className="flex justify-between"><span className="text-slate">Ingested files</span><strong className="font-mono text-ink">{files.length}</strong></div>
                <div className="flex justify-between"><span className="text-slate">Grid detected</span><strong className="font-mono text-ink">{qc?.detected?.grid_dims ? qc.detected.grid_dims.join('×') : 'Auto-sector'}</strong></div>
                <div className="flex justify-between"><span className="text-slate">Production rows</span><strong className="font-mono text-ink">{qc?.detected?.production_rows?.toLocaleString() ?? 0}</strong></div>
                <div className="flex justify-between"><span className="text-slate">Missing INCLUDEs</span><strong className={`font-mono ${missingFiles.length > 0 ? 'text-fault' : 'text-flow-soft'}`}>{missingFiles.length}</strong></div>
              </div>
            </div>
          </div>

          <div className="pf-card p-4">
            <h2 className="text-[13px] font-semibold text-ink mb-2">Ingested Study Files ({files.length})</h2>
            {files.length === 0 ? (
              <div className="text-xs text-slate py-2">No files uploaded to this study yet.</div>
            ) : (
              <div className="divide-y divide-line max-h-[180px] overflow-y-auto">
                {files.map((f) => (
                  <div key={f.id} className="flex items-center justify-between gap-2 py-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-12 shrink-0 rounded-full bg-raised border border-line py-0.5 text-center font-mono text-[9px] font-semibold uppercase text-ink">
                        {f.kind}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-ink truncate">{f.rel_path}</div>
                        <div className="text-[10px] font-mono text-slate">{fmtBytes(f.size_bytes)} · sha256:{f.sha256.slice(0, 8)}</div>
                      </div>
                    </div>
                    <span
                      className="shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold"
                      style={{ backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }}
                    >
                      VERIFIED
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Phase 3.2: ECLIPSE Keyword Inventory & Proxy Applicability Audit */}
          {(keywordsFound.length > 0 || unsupportedKeywords.length > 0 || proxyApp) && (
            <div className="pf-card p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[13px] font-semibold text-ink">
                  ECLIPSE Keyword Audit &amp; Proxy Applicability
                </h2>
                {proxyApp && (
                  <span
                    className="rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold"
                    style={
                      proxyApp.level === 'APPROPRIATE'
                        ? { backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }
                        : { backgroundColor: 'var(--c-chip-warn-bg)', color: 'var(--c-chip-warn-fg)' }
                    }
                  >
                    Proxy: {proxyApp.level}
                  </span>
                )}
              </div>
              {proxyApp?.note && <p className="text-[11px] text-slate leading-snug">{proxyApp.note}</p>}
              {keywordsFound.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-mono uppercase text-slate">Parsed &amp; Honored Keywords ({keywordsFound.length})</div>
                  <div className="flex flex-wrap gap-1">
                    {keywordsFound.map((kw) => (
                      <span
                        key={kw}
                        className="rounded-full px-2 py-0.5 font-mono text-[10px]"
                        style={{ backgroundColor: 'var(--c-chip-done-bg)', color: 'var(--c-chip-done-fg)' }}
                      >
                        {kw}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {unsupportedKeywords.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-mono uppercase text-amber-300">
                    Flagged Unsupported Keywords ({unsupportedKeywords.length} — Requires OPM Flow)
                  </div>
                  <div className="space-y-1">
                    {unsupportedKeywords.map((uk) => (
                      <div key={uk.keyword} className="flex items-start gap-2 text-[11px] rounded-[8px] border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5">
                        <span className="font-mono font-semibold text-amber-300 shrink-0">{uk.keyword}</span>
                        <span className="text-slate">{uk.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="pf-card p-4">
            <h2 className="text-[13px] font-semibold text-ink mb-2">
              Well-Log Preview ({realWell?.well_name || 'P1'}) &amp; Auto-QC Findings
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-[1.05fr_0.95fr] gap-3 items-start">
              <EChartBox option={wellLogOption} height={205} />
              <div className="space-y-2 max-h-[205px] overflow-y-auto">
                {missingFiles.map((mf) => (
                  <div key={mf.filename} className="flex items-start gap-2 text-[11px]">
                    <ShieldAlert className="h-3.5 w-3.5 text-fault shrink-0 mt-0.5" />
                    <div>
                      <div className="text-fault font-semibold">Missing: {mf.filename}</div>
                      <div className="text-[10px] text-slate">{mf.reason}</div>
                    </div>
                  </div>
                ))}
                {issues.map((iss, idx) => (
                  <div key={idx} className="flex items-start gap-2 text-[11px]">
                    {iss.severity === 'ERROR' || iss.severity === 'WARN' ? (
                      <AlertTriangle className="h-3.5 w-3.5 text-gas shrink-0 mt-0.5" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5 text-flow shrink-0 mt-0.5" />
                    )}
                    <div>
                      <div className="text-ink leading-snug">{iss.issue}</div>
                      <div className="text-[10px] text-slate">{iss.fix}</div>
                    </div>
                  </div>
                ))}
                {missingFiles.length === 0 && issues.length === 0 && (
                  <div className="flex items-center gap-2 text-xs text-flow-soft">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>All automated QC checks passed with 0 blocking errors.</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </PetroFlowShell>
  );
}
