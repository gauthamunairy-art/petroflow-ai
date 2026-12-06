'use client';

import React, { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Upload, X, Database, FileText, Trash2, Sparkles, CheckCircle2, AlertCircle } from 'lucide-react';
import { api, fmtBytes, UnitMode } from '@/lib/v2api';
import { usePFStore } from '@/lib/pfStore';

export function NewStudyModal() {
  const router = useRouter();
  const open = usePFStore((s) => s.newStudyModalOpen);
  const setOpen = usePFStore((s) => s.setNewStudyModalOpen);
  const publicDatasets = usePFStore((s) => s.publicDatasets);
  const loadLiveStudies = usePFStore((s) => s.loadLiveStudies);
  const selectStudy = usePFStore((s) => s.selectStudy);
  const triggerAutostart = usePFStore((s) => s.triggerAutostart);
  const connectStudyStream = usePFStore((s) => s.connectStudyStream);
  const setAgentCollapsed = usePFStore((s) => s.setAgentCollapsed);
  const backendOnline = usePFStore((s) => s.backendOnline);

  const [tab, setTab] = useState<'upload' | 'datasets'>('upload');
  const [name, setName] = useState('');
  const [fieldName, setFieldName] = useState('');
  const [unitSystem, setUnitSystem] = useState<UnitMode>('FIELD');
  const [autoRun, setAutoRun] = useState(true);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  // Always APPEND new selections so uploading multiple batches never overwrites older files
  const appendFiles = (incomingList: FileList | null) => {
    if (!incomingList) return;
    const incoming = Array.from(incomingList);
    setFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}::${f.size}`));
      const next = [...prev];
      incoming.forEach((f) => {
        if (!seen.has(`${f.name}::${f.size}`)) next.push(f);
      });
      return next;
    });
    setErrorMsg(null);
  };

  const removeFile = (idx: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleCreateUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg('Please enter a study name.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg('Creating study workspace...');
    try {
      const created = await api.createStudy({
        name: name.trim(),
        field_name: fieldName.trim() || name.trim(),
        asset_type: 'waterflood',
        unit_system: unitSystem,
      });
      const study = created.study;

      let qcComplete = false;
      if (files.length > 0) {
        setStatusMsg(`Uploading ${files.length} file(s) and running automated field-data QC...`);
        const up = await api.uploadFiles(study.id, files);
        qcComplete = Boolean(up.qc?.is_complete);
      }

      if (autoRun && qcComplete) {
        setStatusMsg('QC passed! Launching autonomous 3D pipeline & live decision stream...');
        await api.startRun(study.id, 'full_fdp').catch(() => null);
      }

      setStatusMsg('Opening workspace & live Agent decision trail...');
      await loadLiveStudies();
      setAgentCollapsed(false);
      await selectStudy(study.id, true);
      if (autoRun && qcComplete) {
        connectStudyStream(study.id);
      }

      setBusy(false);
      setStatusMsg(null);
      setName('');
      setFieldName('');
      setFiles([]);
      setOpen(false);
      router.push(qcComplete ? '/workspace' : '/workspace/data-hub');
      // Run autostart agent audit in background so user immediately sees live pipeline decisions on screen
      void triggerAutostart(study.id, 'upload');
    } catch (err) {
      setBusy(false);
      setStatusMsg(null);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create study');
    }
  };

  const handleLoadDataset = async (datasetId: string, label: string) => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(`Loading real dataset "${label}", auditing files, and launching 3D simulation...`);
    try {
      const res = await api.createFromDataset(datasetId, true);
      await loadLiveStudies();
      setAgentCollapsed(false);
      await selectStudy(res.study.id, true);
      connectStudyStream(res.study.id);
      setBusy(false);
      setStatusMsg(null);
      setOpen(false);
      router.push('/workspace');
      void triggerAutostart(res.study.id, 'upload');
    } catch (err) {
      setBusy(false);
      setStatusMsg(null);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load benchmark dataset');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--c-scrim)', backdropFilter: 'blur(6px)' }}
      onClick={() => !busy && setOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-study-title"
    >
      <div
        className="w-full max-w-[620px] rounded-[18px] border border-line-strong bg-panel p-6 space-y-4 max-h-[90vh] overflow-y-auto"
        style={{ boxShadow: 'var(--shadow-modal)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="new-study-title" className="font-display text-lg font-bold text-ink">
              New Reservoir &amp; FDP Study
            </h2>
            <p className="text-xs text-slate mt-0.5">
              Drop field data or load an industry benchmark — PetroFlow Agent audits, checks missing files, and runs 3D simulation automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={() => !busy && setOpen(false)}
            aria-label="Close modal"
            className="text-slate hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!backendOnline && (
          <div className="rounded-[10px] border border-fault/40 bg-raised px-3.5 py-2.5 text-xs text-fault flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>FastAPI backend is offline on port 8000. Start it (`cd backend; python run_server.py`) to create real studies.</span>
          </div>
        )}

        {/* Mode Tabs */}
        <div className="grid grid-cols-2 gap-1.5 rounded-full border border-line bg-basin p-1 text-xs">
          <button
            type="button"
            onClick={() => setTab('upload')}
            className={`rounded-full py-1.5 font-medium transition-colors ${
              tab === 'upload' ? 'bg-flow text-on-flow font-semibold' : 'text-slate hover:text-ink'
            }`}
          >
            Upload Your Field Data
          </button>
          <button
            type="button"
            onClick={() => setTab('datasets')}
            className={`rounded-full py-1.5 font-medium transition-colors ${
              tab === 'datasets' ? 'bg-flow text-on-flow font-semibold' : 'text-slate hover:text-ink'
            }`}
          >
            Real Oil &amp; Gas Benchmarks ({publicDatasets.length})
          </button>
        </div>

        {tab === 'upload' ? (
          <form onSubmit={handleCreateUpload} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs">
                <span className="text-slate font-medium">Study Name *</span>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Volve Sector Waterflood"
                  className="w-full rounded-[10px] border border-line bg-basin px-3 py-2 text-xs text-ink focus:border-flow focus:outline-none"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-slate font-medium">Field / Asset</span>
                <input
                  value={fieldName}
                  onChange={(e) => setFieldName(e.target.value)}
                  placeholder="e.g. North Sea Block 15/9"
                  className="w-full rounded-[10px] border border-line bg-basin px-3 py-2 text-xs text-ink focus:border-flow focus:outline-none"
                />
              </label>
            </div>

            <div className="flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-slate">Units:</span>
                {(['FIELD', 'METRIC'] as UnitMode[]).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setUnitSystem(u)}
                    className={`rounded-full px-3 py-1 font-mono text-[11px] border transition-colors ${
                      unitSystem === u ? 'border-flow bg-flow text-on-flow font-semibold' : 'border-line bg-raised text-slate'
                    }`}
                  >
                    {u}
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-ink">
                <input
                  type="checkbox"
                  checked={autoRun}
                  onChange={(e) => setAutoRun(e.target.checked)}
                  className="accent-[var(--c-flow)]"
                />
                <span>Agent auto-runs 3D simulation after QC</span>
              </label>
            </div>

            {/* Drag & Drop Multi-Batch File Picker */}
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                appendFiles(e.dataTransfer.files);
              }}
              onClick={() => inputRef.current?.click()}
              className="cursor-pointer rounded-[14px] border border-dashed border-line-strong bg-basin/70 p-5 text-center hover:border-flow transition-colors"
            >
              <input
                ref={inputRef}
                type="file"
                multiple
                accept=".xlsx,.xls,.csv,.data,.inc,.grdecl,.las,.pdf,.zip"
                className="hidden"
                onChange={(e) => {
                  appendFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <Upload className="mx-auto h-6 w-6 text-flow mb-2" aria-hidden="true" />
              <div className="text-xs font-semibold text-ink">
                Drop Excel, CSV, ECLIPSE/OPM (.DATA/.INC/.GRDECL), LAS well logs, PDF, or ZIP
              </div>
              <div className="text-[11px] text-slate mt-1">
                Click to browse · Multiple selections are appended automatically (never overwritten)
              </div>
            </div>

            {files.length > 0 && (
              <div className="max-h-[140px] overflow-y-auto divide-y divide-line rounded-[10px] border border-line bg-basin/50">
                {files.map((f, idx) => (
                  <div key={`${f.name}-${f.size}`} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <span className="flex items-center gap-2 min-w-0">
                      <FileText className="h-3.5 w-3.5 text-flow shrink-0" />
                      <span className="truncate text-ink">{f.name}</span>
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-[10px] text-slate">{fmtBytes(f.size)}</span>
                      <button
                        type="button"
                        onClick={() => removeFile(idx)}
                        aria-label={`Remove ${f.name}`}
                        className="text-slate hover:text-fault"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            )}

            {statusMsg && (
              <div className="flex items-center gap-2 rounded-[10px] border border-flow/40 bg-raised px-3 py-2 text-xs text-flow-soft">
                <Sparkles className="h-3.5 w-3.5 pf-breathe shrink-0" />
                <span>{statusMsg}</span>
              </div>
            )}
            {errorMsg && (
              <div className="rounded-[10px] border border-fault/50 bg-raised px-3 py-2 text-xs text-fault">
                {errorMsg}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button type="button" disabled={busy} onClick={() => setOpen(false)} className="pf-btn-secondary px-4 py-2 text-xs">
                Cancel
              </button>
              <button type="submit" disabled={busy || !backendOnline} className="pf-btn-primary px-5 py-2 text-xs disabled:opacity-50">
                {busy ? 'Agent processing...' : 'Create Study & Hand to Agent'}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-2.5">
            {publicDatasets.map((ds) => (
              <div
                key={ds.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-line bg-basin/60 p-3.5 hover:border-flow transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Database className="h-4 w-4 text-flow shrink-0" aria-hidden="true" />
                    <span className="text-xs font-semibold text-ink">{ds.name}</span>
                    <span className="rounded-full bg-raised border border-line px-2 py-0.5 font-mono text-[10px] text-slate">
                      {ds.unit_system}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate mt-1 leading-relaxed">{ds.description}</p>
                  <div className="mt-1 font-mono text-[10px] text-muted">
                    {ds.file_count} file(s) · {fmtBytes(ds.size_bytes)} · {ds.licence}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy || !ds.available || !backendOnline}
                  onClick={() => handleLoadDataset(ds.id, ds.name)}
                  className="pf-btn-primary px-3.5 py-1.5 text-xs shrink-0 disabled:opacity-45"
                >
                  {busy ? 'Loading...' : 'Load & Simulate'}
                </button>
              </div>
            ))}

            {statusMsg && (
              <div className="flex items-center gap-2 rounded-[10px] border border-flow/40 bg-raised px-3 py-2 text-xs text-flow-soft">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{statusMsg}</span>
              </div>
            )}
            {errorMsg && (
              <div className="rounded-[10px] border border-fault/50 bg-raised px-3 py-2 text-xs text-fault">
                {errorMsg}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
