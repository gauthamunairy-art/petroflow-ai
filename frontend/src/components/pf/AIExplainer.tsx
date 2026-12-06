'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle, Sparkles, SlidersHorizontal, X } from 'lucide-react';
import { ScreenSlug, usePFStore } from '@/lib/pfStore';

interface AIExplainerProps {
  title: string;
  whatItIs: string;
  howItHelps: string;
  screen: ScreenSlug;
  contextSummary?: Record<string, string | number | boolean | null>;
  askPrompt?: string;
  paramGroup?: 'all' | 'pressure' | 'fluid' | 'rock' | 'economics';
}

function inferParamGroup(title: string, screen: ScreenSlug): 'all' | 'pressure' | 'fluid' | 'rock' | 'economics' {
  const t = title.toLowerCase();
  if (t.includes('pressure') || t.includes('nodal') || t.includes('bhp') || t.includes('lift') || t.includes('esp')) return 'pressure';
  if (t.includes('production') || t.includes('forecast') || t.includes('oil') || t.includes('gas') || t.includes('condensate') || t.includes('water') || t.includes('pvt') || t.includes('sweep')) return 'fluid';
  if (t.includes('3d') || t.includes('grid') || t.includes('porosity') || t.includes('perm') || t.includes('log') || t.includes('horizon') || screen === 'model-3d' || screen === 'interpret') return 'rock';
  if (t.includes('npv') || t.includes('fdp') || t.includes('scenario') || t.includes('rig') || t.includes('capex') || t.includes('tornado') || t.includes('economics') || screen === 'develop' || screen === 'history-match') return 'economics';
  return 'all';
}

/**
 * Unobtrusive AI Explainer + Source Values / Live Parameter Tweak controls on every
 * feature, chart, table, and 3D model.
 */
export function AIExplainer({
  title,
  whatItIs,
  howItHelps,
  screen,
  contextSummary,
  askPrompt,
  paramGroup,
}: AIExplainerProps) {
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
  const setActiveViewContext = usePFStore((s) => s.setActiveViewContext);
  const openTweakDrawer = usePFStore((s) => s.openTweakDrawer);
  const selectedWells = usePFStore((s) => s.selectedWells);
  const selectedScenario = usePFStore((s) => s.selectedScenario);

  const resolvedGroup = paramGroup ?? inferParamGroup(title, screen);

  const handleOpenTweak = () => {
    setOpen(false);
    openTweakDrawer(title, resolvedGroup);
  };

  const handleAsk = () => {
    const ctx = {
      screen,
      widget: title,
      selected_wells: selectedWells,
      selected_scenario: selectedScenario,
      summary: contextSummary || {},
    };
    setActiveViewContext(ctx);
    setOpen(false);
    sendMessage(
      screen,
      askPrompt || `Explain what is happening in "${title}" using the current study's simulated data and highlight any risks or actions.`,
      ctx
    );
  };

  return (
    <div className="relative inline-flex items-center gap-1">
      <button
        type="button"
        onClick={handleOpenTweak}
        aria-label={`Source values and live tweak for ${title}`}
        title={`View source values & tweak parameters for ${title}`}
        className="inline-flex h-5 items-center gap-1 rounded-full border border-line bg-raised px-1.5 text-[9.5px] font-medium text-slate hover:border-flow hover:text-flow-soft transition-colors"
      >
        <SlidersHorizontal className="h-2.5 w-2.5" aria-hidden="true" />
        <span className="hidden sm:inline">Tune</span>
      </button>

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`AI explanation for ${title}`}
        title={`What is ${title}?`}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-line bg-raised text-slate hover:border-flow hover:text-flow-soft transition-colors"
      >
        <HelpCircle className="h-3 w-3" aria-hidden="true" />
      </button>

      {open &&
        mounted &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Explanation for ${title}`}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-[120] flex items-center justify-center p-4"
            style={{ backgroundColor: 'rgba(5, 6, 9, 0.62)', backdropFilter: 'blur(3px)' }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[380px] rounded-[16px] border border-line-strong bg-panel p-4 text-left space-y-3"
              style={{ boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65)' }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="text-[13.5px] font-semibold text-flow-soft leading-snug">{title}</div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close explanation"
                  className="text-slate hover:text-ink p-0.5"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="text-[12px] leading-relaxed text-ink/90">{whatItIs}</p>
              <p className="text-[11.5px] leading-relaxed text-slate">{howItHelps}</p>
              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleOpenTweak}
                  className="pf-btn-secondary w-full inline-flex items-center justify-center gap-1.5 py-2 text-[11.5px]"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>View &amp; Tweak Source Values</span>
                </button>
                <button
                  type="button"
                  onClick={handleAsk}
                  className="pf-btn-primary w-full inline-flex items-center justify-center gap-1.5 py-2 text-[11.5px]"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ask PetroFlow Agent about this view</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
