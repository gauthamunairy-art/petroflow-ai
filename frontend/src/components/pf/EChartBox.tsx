'use client';

import React, { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts';
import { ScreenSlug, usePFStore } from '@/lib/pfStore';
import { AIExplainer } from './AIExplainer';

export interface ChartPalette {
  theme: 'dark' | 'light';
  ink: string;
  slate: string;
  grid: string;
  panel: string;
  raised: string;
  flow: string;
  flowSoft: string;
  gold: string;
  water: string;
  gas: string;
  fault: string;
  emerald: string;
  bandFill: string;
  tooltipBg: string;
  tooltipBorder: string;
}

export function useChartPalette(): ChartPalette {
  const theme = usePFStore((s) => s.theme);
  if (theme === 'light') {
    return {
      theme: 'light',
      ink: '#0E1B14',
      slate: '#4F6157',
      grid: 'rgba(220, 230, 223, 0.85)',
      panel: '#FFFFFF',
      raised: '#E7F0EA',
      flow: '#009A44',
      flowSoft: '#00562C',
      gold: '#8BC822',
      water: '#2D8FDD',
      gas: '#D98A12',
      fault: '#DC3C42',
      emerald: '#009A44',
      bandFill: 'rgba(0, 154, 68, 0.16)',
      tooltipBg: 'rgba(14, 27, 20, 0.94)',
      tooltipBorder: '#009A44',
    };
  }
  return {
    theme: 'dark',
    ink: '#F2F4F8',
    slate: '#8A90A0',
    grid: 'rgba(38, 38, 44, 0.72)',
    panel: '#0C0C0F',
    raised: '#151519',
    flow: '#F2E2AA',
    flowSoft: '#F8EFD2',
    gold: '#F2C94C',
    water: '#22D3EE',
    gas: '#FFB44A',
    fault: '#FF7B72',
    emerald: '#3B9E6D',
    bandFill: 'rgba(59, 158, 109, 0.24)',
    tooltipBg: 'rgba(12, 12, 15, 0.95)',
    tooltipBorder: '#35353E',
  };
}

interface EChartBoxProps {
  option: echarts.EChartsOption;
  height?: number | string;
  className?: string;
  title?: string;
  subtitle?: string;
  toolbar?: boolean;
  explainScreen?: ScreenSlug;
  explainPrompt?: string;
  explainer?: {
    whatItIs: string;
    howItHelps: string;
    contextSummary?: Record<string, string | number | boolean | null>;
  };
  csvRows?: string[][];
  csvFilename?: string;
  rightSlot?: React.ReactNode;
}

export function EChartBox({
  option,
  height = 240,
  className = '',
  title,
  subtitle,
  toolbar = false,
  explainScreen,
  explainPrompt,
  explainer,
  csvRows,
  csvFilename = 'petroflow_chart.csv',
  rightSlot,
}: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);
  const theme = usePFStore((s) => s.theme);
  const sendMessage = usePFStore((s) => s.sendMessage);
  const setActiveViewContext = usePFStore((s) => s.setActiveViewContext);
  const selectedWells = usePFStore((s) => s.selectedWells);
  const selectedScenario = usePFStore((s) => s.selectedScenario);
  const [zoomActive, setZoomActive] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    instanceRef.current = chart;

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.dispose();
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = instanceRef.current;
    if (!chart) return;
    chart.setOption(option, { notMerge: true, lazyUpdate: true });
  }, [option, theme]);

  const handleReset = () => {
    instanceRef.current?.dispatchAction({ type: 'dataZoom', start: 0, end: 100 });
    instanceRef.current?.dispatchAction({ type: 'restore' });
    setZoomActive(false);
  };

  const handleToggleZoom = () => {
    const next = !zoomActive;
    setZoomActive(next);
    if (next) {
      instanceRef.current?.dispatchAction({ type: 'dataZoom', start: 20, end: 85 });
    } else {
      handleReset();
    }
  };

  const handleExportPng = () => {
    const url = instanceRef.current?.getDataURL({ type: 'png', pixelRatio: 2 });
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'chart').toLowerCase().replace(/[^a-z0-9]+/g, '_')}.png`;
    a.click();
  };

  const handleExportCsv = () => {
    if (!csvRows || csvRows.length === 0) return;
    const csv = csvRows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = csvFilename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExplain = () => {
    if (!explainScreen) return;
    const ctx = {
      screen: explainScreen,
      widget: title || 'Chart',
      selected_wells: selectedWells,
      selected_scenario: selectedScenario,
      summary: explainer?.contextSummary || {},
    };
    setActiveViewContext(ctx);
    sendMessage(
      explainScreen,
      explainPrompt || `Explain the trends, numbers, and engineering takeaways in "${title || 'this chart'}".`,
      ctx
    );
  };

  return (
    <div className={`flex flex-col min-w-0 ${className}`}>
      {(title || toolbar || rightSlot) && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 mb-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-[140px] flex-1">
            <div className="min-w-0">
              {title && <h3 className="text-[12.5px] font-semibold text-ink truncate">{title}</h3>}
              {subtitle && <p className="text-[11px] text-slate truncate">{subtitle}</p>}
            </div>
            {explainer && explainScreen && title && (
              <AIExplainer
                title={title}
                whatItIs={explainer.whatItIs}
                howItHelps={explainer.howItHelps}
                screen={explainScreen}
                contextSummary={explainer.contextSummary}
                askPrompt={explainPrompt}
              />
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {rightSlot}
            {toolbar && (
              <div className="flex items-center gap-1 text-[10px]">
                <button
                  type="button"
                  onClick={handleToggleZoom}
                  className={`rounded-full px-2 py-0.5 border transition-colors ${
                    zoomActive
                      ? 'border-flow bg-flow text-on-flow font-semibold'
                      : 'border-line bg-raised text-slate hover:text-ink hover:border-line-strong'
                  }`}
                >
                  Zoom
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  className="rounded-full px-2 py-0.5 border border-line bg-raised text-slate hover:text-ink hover:border-line-strong transition-colors"
                >
                  Reset
                </button>
                {csvRows && (
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="rounded-full px-2 py-0.5 border border-line bg-raised text-slate hover:text-ink hover:border-line-strong transition-colors"
                  >
                    CSV
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleExportPng}
                  className="rounded-full px-2 py-0.5 border border-line bg-raised text-slate hover:text-ink hover:border-line-strong transition-colors"
                >
                  PNG
                </button>
                {explainScreen && (
                  <button
                    type="button"
                    onClick={handleExplain}
                    className="rounded-full px-2 py-0.5 border border-flow/40 bg-raised text-flow-soft hover:bg-flow hover:text-on-flow transition-colors font-medium"
                  >
                    Explain
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      <div ref={containerRef} style={{ height: typeof height === 'number' ? `${height}px` : height, width: '100%' }} />
    </div>
  );
}
