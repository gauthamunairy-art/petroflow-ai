'use client';

import React, { useRef, useState } from 'react';
import { AlertTriangle, Upload, X, Sparkles } from 'lucide-react';
import { api } from '@/lib/v2api';
import { ScreenSlug, usePFStore } from '@/lib/pfStore';

export function AgentPopupModal({ screen }: { screen: ScreenSlug }) {
  const popup = usePFStore((s) => s.activePopup);
  const setPopup = usePFStore((s) => s.setActivePopup);
  const agentExpanded = usePFStore((s) => s.agentExpanded);
  const activeStudyId = usePFStore((s) => s.activeStudyId);
  const refreshActiveStudy = usePFStore((s) => s.refreshActiveStudy);
  const triggerAutostart = usePFStore((s) => s.triggerAutostart);
  const sendMessage = usePFStore((s) => s.sendMessage);

  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // In Full-Screen Studio, keep non-blocking option suggestions inline in chat instead of covering the report
  if (!popup || (agentExpanded && popup.kind !== 'upload_missing')) return null;

  const handleUploadMissing = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !activeStudyId || activeStudyId === 'kestrel-demo') return;
    setUploading(true);
    setUploadErr(null);
    try {
      await api.uploadFiles(activeStudyId, fileList);
      await refreshActiveStudy(activeStudyId);
      setPopup(null);
      await triggerAutostart(activeStudyId, 'upload');
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--c-scrim)', backdropFilter: 'blur(6px)' }}
      onClick={() => setPopup(null)}
      role="dialog"
      aria-modal="true"
      aria-label={popup.title}
    >
      <div
        className="w-full max-w-[520px] rounded-[18px] border border-line-strong bg-panel p-5 space-y-4"
        style={{ boxShadow: 'var(--shadow-modal)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
              style={{
                backgroundColor: popup.kind === 'upload_missing' ? 'var(--c-chip-warn-bg)' : 'var(--c-chip-done-bg)',
                color: popup.kind === 'upload_missing' ? 'var(--c-gas)' : 'var(--c-flow-soft)',
              }}
            >
              {popup.kind === 'upload_missing' ? <AlertTriangle className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
            </span>
            <div>
              <h3 className="font-display text-base font-bold text-ink">{popup.title}</h3>
              <p className="text-[11px] text-slate">PetroFlow Autonomous Agent prompt</p>
            </div>
          </div>
          <button type="button" onClick={() => setPopup(null)} aria-label="Dismiss popup" className="text-slate hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs leading-relaxed text-ink/90">{popup.question}</p>

        {popup.missing_files && popup.missing_files.length > 0 && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {popup.missing_files.map((mf) => (
                <span key={mf} className="rounded-full bg-raised border border-gas/40 px-2.5 py-0.5 font-mono text-[11px] text-gas">
                  Missing: {mf}
                </span>
              ))}
            </div>
            <input
              ref={inputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => handleUploadMissing(e.target.files)}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
              className="pf-btn-primary w-full inline-flex items-center justify-center gap-2 py-2 text-xs"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{uploading ? 'Uploading & re-auditing...' : 'Upload Missing File(s) Now'}</span>
            </button>
            {uploadErr && <div className="text-xs text-fault">{uploadErr}</div>}
          </div>
        )}

        {popup.options && popup.options.length > 0 && (
          <div className="space-y-1.5">
            {popup.options.map((opt, idx) => (
              <button
                key={opt}
                type="button"
                onClick={() => {
                  setPopup(null);
                  sendMessage(screen, opt);
                }}
                className={`w-full rounded-[10px] border px-3.5 py-2.5 text-left text-xs transition-colors ${
                  idx === 0
                    ? 'border-flow bg-raised text-flow-soft font-semibold hover:bg-hover'
                    : 'border-line bg-basin/60 text-ink hover:border-flow'
                }`}
              >
                {opt}
              </button>
            ))}
          </div>
        )}

        <div className="flex justify-end">
          <button type="button" onClick={() => setPopup(null)} className="pf-btn-secondary px-3.5 py-1.5 text-xs">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
