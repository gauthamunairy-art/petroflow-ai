'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Search,
  Sparkles,
  Sun,
  Moon,
  ArrowRight,
  Compass,
  FolderUp,
  Layers,
  Box,
  GitBranch,
  Activity,
  Waves,
  LineChart,
  SlidersHorizontal,
  MapPin,
} from 'lucide-react';
import { ScreenSlug, usePFStore } from '@/lib/pfStore';
import { KESTREL_WELLS } from '@/lib/kestrelDemo';

const SCREEN_ITEMS: { slug: ScreenSlug; label: string; href: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { slug: 'mission', label: 'Mission Control', href: '/workspace', icon: Compass },
  { slug: 'data-hub', label: 'Data Hub & Agent Intake', href: '/workspace/data-hub', icon: FolderUp },
  { slug: 'interpret', label: 'Subsurface Interpretation', href: '/workspace/interpret', icon: Layers },
  { slug: 'model-3d', label: '3D Static Model', href: '/workspace/model-3d', icon: Box },
  { slug: 'agent-plan', label: 'Agent Plan & Tool Orchestration', href: '/workspace/agent-plan', icon: GitBranch },
  { slug: 'simulate', label: 'Simulation Run Monitor', href: '/workspace/simulate', icon: Activity },
  { slug: 'results-3d', label: '3D Dynamic Results', href: '/workspace/results-3d', icon: Waves },
  { slug: 'forecast', label: 'Forecast & Analytics Dashboard', href: '/workspace/forecast', icon: LineChart },
  { slug: 'history-match', label: 'History Matching & Uncertainty', href: '/workspace/history-match', icon: SlidersHorizontal },
  { slug: 'develop', label: 'Field Development & Economics', href: '/workspace/develop', icon: MapPin },
];

export function CommandPalette({ activeScreen }: { activeScreen: ScreenSlug }) {
  const router = useRouter();
  const open = usePFStore((s) => s.commandOpen);
  const setOpen = usePFStore((s) => s.setCommandOpen);
  const theme = usePFStore((s) => s.theme);
  const toggleTheme = usePFStore((s) => s.toggleTheme);
  const toggleWell = usePFStore((s) => s.toggleWell);
  const sendMessage = usePFStore((s) => s.sendMessage);

  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!open);
      } else if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  const filteredScreens = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SCREEN_ITEMS;
    return SCREEN_ITEMS.filter((s) => s.label.toLowerCase().includes(q) || s.slug.includes(q));
  }, [query]);

  const filteredWells = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return KESTREL_WELLS.slice(0, 4);
    return KESTREL_WELLS.filter((w) => w.name.toLowerCase().includes(q) || w.type.includes(q));
  }, [query]);

  if (!open) return null;

  const handleAsk = async () => {
    if (!query.trim()) return;
    setOpen(false);
    await sendMessage(activeScreen, query.trim());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4"
      style={{ backgroundColor: 'var(--c-scrim)', backdropFilter: 'blur(6px)' }}
      onClick={() => setOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        className="w-full max-w-[600px] overflow-hidden rounded-[18px] border border-line-strong bg-panel"
        style={{ boxShadow: 'var(--shadow-modal)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-line px-4 py-3.5">
          <Search className="h-4 w-4 text-slate shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && query.trim()) {
                const only = filteredScreens[0];
                if (filteredScreens.length === 1 && only) {
                  setOpen(false);
                  router.push(only.href);
                } else {
                  handleAsk();
                }
              }
            }}
            placeholder="Jump to a screen, filter a well, or ask PetroFlow Agent..."
            className="w-full bg-transparent text-sm text-ink placeholder:text-slate focus:outline-none"
          />
          <kbd className="rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-slate border border-line">Esc</kbd>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-2.5 space-y-3">
          {query.trim().length > 0 && (
            <button
              type="button"
              onClick={handleAsk}
              className="flex w-full items-center justify-between rounded-[10px] border border-flow/40 bg-raised px-3 py-2.5 text-left text-sm text-ink hover:bg-hover transition-colors"
            >
              <span className="flex items-center gap-2.5">
                <Sparkles className="h-4 w-4 text-flow shrink-0" aria-hidden="true" />
                <span>
                  Ask PetroFlow Agent: <strong className="font-semibold text-flow-soft">&ldquo;{query.trim()}&rdquo;</strong>
                </span>
              </span>
              <ArrowRight className="h-4 w-4 text-slate" aria-hidden="true" />
            </button>
          )}

          <div>
            <div className="px-2.5 pb-1.5 text-[11px] font-medium text-slate">Workspace screens</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
              {filteredScreens.map((s) => {
                const Icon = s.icon;
                return (
                  <button
                    key={s.slug}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      router.push(s.href);
                    }}
                    className="flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-xs text-ink hover:bg-raised transition-colors"
                  >
                    <Icon className="h-3.5 w-3.5 text-flow-soft shrink-0" aria-hidden="true" />
                    <span className="truncate">{s.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-line pt-2.5 px-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate mr-1">Filter wells:</span>
              {filteredWells.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => {
                    toggleWell(w.id);
                    setOpen(false);
                  }}
                  className="rounded-full border border-line bg-raised px-2.5 py-0.5 text-[11px] font-mono text-ink hover:border-flow transition-colors"
                >
                  {w.name}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                toggleTheme();
                setOpen(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-raised px-3 py-1 text-xs text-ink hover:border-flow transition-colors shrink-0"
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5 text-gold" /> : <Moon className="h-3.5 w-3.5 text-flow" />}
              <span>{theme === 'dark' ? 'Switch to Daylight' : 'Switch to Obsidian Gold'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
