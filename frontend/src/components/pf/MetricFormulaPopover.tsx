'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Calculator, Sparkles, X, BookOpen } from 'lucide-react';
import { usePFStore, ScreenSlug } from '@/lib/pfStore';

export interface MetricInputRow {
  label: string;
  value: string;
}

interface MetricFormulaPopoverProps {
  title: string;
  meaning: string;
  formula: string;
  exactValue?: string;
  unitNote?: string;
  inputs?: MetricInputRow[];
  source: string;
  screen: ScreenSlug;
  askPrompt?: string;
}

/**
 * Clean, zero-clutter formula & source audit popover for KPI cards and engineering metrics.
 * Shows plain-English meaning, exact mathematical formula, live study inputs, unit legend, and standard source.
 */
export function MetricFormulaPopover({
  title,
  meaning,
  formula,
  exactValue,
  unitNote,
  inputs = [],
  source,
  screen,
  askPrompt,
}: MetricFormulaPopoverProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const sendMessage = usePFStore((s) => s.sendMessage);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title={`View formula, units & calculation source for ${title}`}
        aria-label={`View formula and source for ${title}`}
        className="inline-flex h-5 items-center gap-0.5 rounded-full border border-line bg-raised/85 px-1.5 text-[9.5px] font-mono text-slate hover:border-flow/60 hover:text-flow-soft transition-colors"
      >
        <Calculator className="h-2.5 w-2.5" />
        <span>fx</span>
      </button>

      {open && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed sm:absolute left-3 right-3 sm:left-auto sm:right-0 top-16 sm:top-7 z-50 w-auto sm:w-[360px] max-w-[94vw] max-h-[80dvh] overflow-y-auto rounded-[12px] border border-line-strong bg-panel p-3.5 text-left"
          style={{ boxShadow: 'var(--shadow-modal)' }}
        >
          <div className="flex items-start justify-between gap-2 pb-2 border-b border-line">
            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-wider text-flow-soft">
                Calculation &amp; Source Audit
              </div>
              <div className="text-[13px] font-semibold text-ink leading-snug mt-0.5">{title}</div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-slate hover:text-ink p-0.5 shrink-0"
              aria-label="Close formula popover"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-2.5 space-y-2.5 text-[11.5px] leading-relaxed">
            <p className="text-ink-2">{meaning}</p>

            {/* Formula box */}
            <div className="rounded-[8px] border border-line bg-basin/80 px-2.5 py-2">
              <div className="text-[9.5px] font-mono uppercase tracking-wider text-slate mb-1">Formula Used</div>
              <div className="font-mono text-[11px] text-flow-soft break-words leading-snug">{formula}</div>
            </div>

            {/* Exact full-precision value + unit guide */}
            {(exactValue || unitNote) && (
              <div className="rounded-[8px] border border-line bg-raised/60 px-2.5 py-2 space-y-1">
                {exactValue && (
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[10px] text-slate">Exact value</span>
                    <span className="font-mono text-[11px] font-semibold text-ink tabular-nums text-right">
                      {exactValue}
                    </span>
                  </div>
                )}
                {unitNote && (
                  <div className="text-[10.5px] text-slate leading-snug">{unitNote}</div>
                )}
              </div>
            )}

            {/* Live study inputs used in this calculation */}
            {inputs.length > 0 && (
              <div className="space-y-1">
                <div className="text-[9.5px] font-mono uppercase tracking-wider text-slate">
                  Live Study Inputs
                </div>
                <div className="rounded-[8px] border border-line divide-y divide-line/60 bg-basin/40">
                  {inputs.map((row) => (
                    <div key={row.label} className="flex items-center justify-between gap-2 px-2.5 py-1 text-[10.5px]">
                      <span className="text-slate">{row.label}</span>
                      <span className="font-mono text-ink tabular-nums text-right">{row.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Source citation */}
            <div className="flex items-start gap-1.5 text-[10.5px] text-slate pt-0.5">
              <BookOpen className="h-3.5 w-3.5 shrink-0 mt-0.5 text-flow-soft" />
              <span>
                <strong className="text-ink-2">Source:</strong> {source}
              </span>
            </div>
          </div>

          <div className="mt-3 pt-2.5 border-t border-line flex items-center justify-end">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                sendMessage(
                  screen,
                  askPrompt ||
                    `Walk me step-by-step through how ${title} (${exactValue || ''}) was calculated for this study, verify whether the physics & units are realistic, and explain the source inputs.`
                );
              }}
              className="pf-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px]"
            >
              <Sparkles className="h-3 w-3" />
              <span>Verify with PetroFlow Agent</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
