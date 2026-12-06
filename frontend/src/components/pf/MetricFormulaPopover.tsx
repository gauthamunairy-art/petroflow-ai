'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calculator, Sparkles, X, BookOpen } from 'lucide-react';
import { usePFStore, ScreenSlug } from '@/lib/pfStore';

export interface MetricVariableRow {
  symbol: React.ReactNode;
  name: string;
  value: string;
}

/** Textbook-style math building blocks (zero external dependency, crisp serif + true fractions & summations) */
export function MathFrac({ num, den }: { num: React.ReactNode; den: React.ReactNode }) {
  return (
    <span className="inline-flex flex-col items-center align-middle mx-1 leading-tight">
      <span className="px-1.5 pb-0.5 border-b border-ink/70 text-center">{num}</span>
      <span className="px-1.5 pt-0.5 text-center">{den}</span>
    </span>
  );
}

export function MathSum({ lower, upper }: { lower: React.ReactNode; upper: React.ReactNode }) {
  return (
    <span className="inline-flex flex-col items-center align-middle mx-1 leading-none">
      <span className="text-[10px] font-serif italic text-ink/80 mb-0.5">{upper}</span>
      <span className="text-[22px] font-serif leading-[0.85] text-flow-soft">∑</span>
      <span className="text-[10px] font-serif italic text-ink/80 mt-0.5">{lower}</span>
    </span>
  );
}

export function MathSym({
  base,
  sub,
  sup,
  upright = false,
}: {
  base: string;
  sub?: string;
  sup?: string;
  upright?: boolean;
}) {
  return (
    <span className={`font-serif ${upright ? 'not-italic' : 'italic'}`}>
      {base}
      {sub && <sub className="text-[72%] not-italic ml-[0.5px]">{sub}</sub>}
      {sup && <sup className="text-[72%] not-italic ml-[0.5px]">{sup}</sup>}
    </span>
  );
}

interface MetricFormulaPopoverProps {
  title: string;
  meaning: string;
  /** Textbook-style rendered JSX math equation */
  formulaNode?: React.ReactNode;
  /** Plain fallback formula string if formulaNode not provided */
  formula?: string;
  /** Optional plugged-in live calculation line (e.g. "412.9 MMSm³ × 0.78 ÷ 1.25 = 2.60 Bstb") */
  pluggedIn?: string;
  exactValue?: string;
  unitNote?: string;
  /** Symbol-by-symbol breakdown of every variable used in the formula and its live study value */
  variables?: MetricVariableRow[];
  source: string;
  screen: ScreenSlug;
  askPrompt?: string;
}

/**
 * Portal-mounted centered Calculation & Source Audit Modal.
 * Never clipped by sidebars, cards, or mobile viewports; displays textbook-typeset math equations
 * plus an explicit symbol = live value table for every parameter in the formula.
 */
export function MetricFormulaPopover({
  title,
  meaning,
  formulaNode,
  formula,
  pluggedIn,
  exactValue,
  unitNote,
  variables = [],
  source,
  screen,
  askPrompt,
}: MetricFormulaPopoverProps) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const sendMessage = usePFStore((s) => s.sendMessage);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const modal =
    open && mounted
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Calculation and source audit for ${title}`}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-[120] flex items-center justify-center p-3 sm:p-5"
            style={{ backgroundColor: 'rgba(5, 6, 9, 0.68)', backdropFilter: 'blur(3px)' }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[540px] max-h-[88dvh] flex flex-col rounded-[16px] border border-line-strong bg-panel text-left overflow-hidden"
              style={{ boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65)' }}
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-line bg-basin/50 shrink-0">
                <div className="min-w-0">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-flow-soft">
                    Calculation &amp; Source Audit
                  </div>
                  <h3 className="font-display text-[16px] font-bold text-ink leading-snug mt-0.5">
                    {title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="flex h-7 w-7 items-center justify-center rounded-[8px] text-slate hover:bg-raised hover:text-ink shrink-0"
                  aria-label="Close formula modal"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-3.5 text-[12px] leading-relaxed">
                <p className="text-ink-2">{meaning}</p>

                {/* Textbook Math Equation Box */}
                <div className="rounded-[12px] border border-line-strong bg-basin/85 px-4 py-3.5">
                  <div className="text-[9.5px] font-mono uppercase tracking-wider text-slate mb-2">
                    Engineering Formula
                  </div>
                  <div className="overflow-x-auto py-1 text-center text-[15px] sm:text-[16px] text-ink">
                    {formulaNode ? (
                      <div className="inline-flex flex-wrap items-center justify-center gap-y-2">{formulaNode}</div>
                    ) : (
                      <div className="font-serif text-[14px] text-flow-soft">{formula}</div>
                    )}
                  </div>
                  {pluggedIn && (
                    <div className="mt-2.5 pt-2 border-t border-line/70 text-center font-mono text-[11px] text-flow-soft break-words">
                      {pluggedIn}
                    </div>
                  )}
                </div>

                {/* Exact full-precision value + unit guide */}
                {(exactValue || unitNote) && (
                  <div className="rounded-[10px] border border-line bg-raised/55 px-3.5 py-2.5 space-y-1.5">
                    {exactValue && (
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate">Computed Exact Result</span>
                        <span className="font-mono text-[12px] font-bold text-flow-soft tabular-nums">
                          {exactValue}
                        </span>
                      </div>
                    )}
                    {unitNote && (
                      <div className="text-[11px] text-slate leading-snug">{unitNote}</div>
                    )}
                  </div>
                )}

                {/* Symbol-by-Symbol Variables & Live Values Table */}
                {variables.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-slate">
                      Variables &amp; Values Used in This Study
                    </div>
                    <div className="rounded-[10px] border border-line divide-y divide-line/70 bg-basin/40 overflow-hidden">
                      {variables.map((v, idx) => (
                        <div
                          key={idx}
                          className="grid grid-cols-[auto_1fr_auto] items-center gap-2.5 px-3 py-2 text-[11.5px]"
                        >
                          <span className="inline-flex items-center justify-center min-w-[56px] rounded-[6px] border border-line bg-raised px-2 py-0.5 text-[12px] text-flow-soft font-medium">
                            {v.symbol}
                          </span>
                          <span className="text-ink-2 min-w-0 leading-snug">{v.name}</span>
                          <span className="font-mono text-[11.5px] font-semibold text-ink tabular-nums text-right whitespace-nowrap">
                            = {v.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Source Citation */}
                <div className="flex items-start gap-2 rounded-[10px] border border-line/70 bg-raised/30 px-3 py-2 text-[11px] text-slate">
                  <BookOpen className="h-3.5 w-3.5 shrink-0 mt-0.5 text-flow-soft" />
                  <span>
                    <strong className="text-ink-2">Source:</strong> {source}
                  </span>
                </div>
              </div>

              {/* Footer */}
              <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3 border-t border-line bg-basin/40 shrink-0">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="pf-btn-secondary px-3 py-1.5 text-[11px]"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    sendMessage(
                      screen,
                      askPrompt ||
                        `Walk me step-by-step through how ${title} (${exactValue || ''}) was calculated for this study, verify each variable value and unit, and explain whether the result is physically realistic.`
                    );
                  }}
                  className="pf-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[11px]"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>Verify with PetroFlow Agent</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title={`View math formula, variable values & source for ${title}`}
        aria-label={`View math formula and source for ${title}`}
        className="inline-flex h-5 items-center gap-0.5 rounded-full border border-line bg-raised/85 px-1.5 text-[9.5px] font-mono text-slate hover:border-flow/60 hover:text-flow-soft transition-colors shrink-0"
      >
        <Calculator className="h-2.5 w-2.5" />
        <span>fx</span>
      </button>
      {modal}
    </>
  );
}
