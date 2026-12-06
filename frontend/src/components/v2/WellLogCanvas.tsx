'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { WellLogTrack } from '@/lib/v2api';

interface WellLogCanvasProps {
  track: WellLogTrack;
}

/**
 * 4-Track Synchronized Well-Log Correlation Panel matching PetroFlowAIAdvancedUIDesignBible.pdf Page 2 Figure 1:
 *   Track 1: MD (ft/m) — 13px JetBrains Mono depth ticks
 *   Track 2: GR (API) — Green fill (#10B981) from 0 to 150 API
 *   Track 3: Res_Deep (ohm-m) — Log-scale (0.2 to 2000) red curve (#F43F5E)
 *   Track 4: NPHI / RHOB — Cyan (#38BDF8) + Amber (#F59E0B) crossover fill + shaded perforation intervals
 */
export function WellLogCanvas({ track }: WellLogCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const draw = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(360, Math.floor(rect.width));
      const h = Math.max(420, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Background
      ctx.fillStyle = '#0B111C';
      ctx.fillRect(0, 0, w, h);

      const headerH = 56;
      const plotTop = headerH;
      const plotBot = h - 18;
      const plotH = Math.max(100, plotBot - plotTop);

      // Column widths: Track 1 (MD 14%), Track 2 (GR 28%), Track 3 (Res_Deep 29%), Track 4 (NPHI/RHOB 29%)
      const x0 = 0;
      const w1 = Math.round(w * 0.15);
      const w2 = Math.round(w * 0.28);
      const w3 = Math.round(w * 0.28);
      const w4 = w - w1 - w2 - w3;
      const cols = [
        { x: x0, w: w1, num: '1', title: 'MD', sub: `(${track.depth_unit})`, lo: '', hi: '' },
        { x: x0 + w1, w: w2, num: '2', title: 'GR', sub: 'API', lo: '0', hi: '150' },
        { x: x0 + w1 + w2, w: w3, num: '3', title: 'Res_Deep', sub: 'ohm-m', lo: '0.2', hi: '2000' },
        { x: x0 + w1 + w2 + w3, w: w4, num: '4', title: 'NPHI / RHOB', sub: 'v/v · g/cc', lo: '-0.1', hi: '0.6' },
      ];

      // Header background
      ctx.fillStyle = '#0F1623';
      ctx.fillRect(0, 0, w, headerH);

      // Track vertical borders & header labels
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1;
      for (const c of cols) {
        ctx.beginPath();
        ctx.moveTo(c.x + 0.5, 0);
        ctx.lineTo(c.x + 0.5, h);
        ctx.stroke();

        ctx.fillStyle = '#64748B';
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(c.num, c.x + 6, 15);

        ctx.fillStyle = '#F8FAFC';
        ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(c.title, c.x + c.w / 2, 22);

        ctx.fillStyle = '#94A3B8';
        ctx.font = '500 10px "JetBrains Mono", monospace';
        ctx.fillText(c.sub, c.x + c.w / 2, 36);

        if (c.lo) {
          ctx.fillStyle = '#94A3B8';
          ctx.font = '500 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText(c.lo, c.x + 6, headerH - 6);
          ctx.textAlign = 'right';
          ctx.fillText(c.hi, c.x + c.w - 6, headerH - 6);
        }
      }

      // Header bottom divider
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.beginPath();
      ctx.moveTo(0, headerH + 0.5);
      ctx.lineTo(w, headerH + 0.5);
      ctx.stroke();

      const md = track.md;
      if (!md.length) return;
      const mdMin = md[0]!;
      const mdMax = md[md.length - 1]!;
      const mdSpan = Math.max(1, mdMax - mdMin);
      const yForMd = (d: number) => plotTop + ((d - mdMin) / mdSpan) * plotH;

      // Shaded perforation intervals across tracks 2, 3, 4
      for (const p of track.perforations) {
        const y1 = yForMd(p.top_md);
        const y2 = yForMd(p.bottom_md);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
        ctx.fillRect(x0 + w1, y1, w - w1, Math.max(4, y2 - y1));
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x0 + w1, y1);
        ctx.lineTo(w, y1);
        ctx.moveTo(x0 + w1, y2);
        ctx.lineTo(w, y2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Horizontal depth grid lines + Track 1 MD labels (13px JetBrains Mono)
      const nTicks = 10;
      ctx.font = '500 12px "JetBrains Mono", monospace';
      for (let t = 0; t <= nTicks; t++) {
        const depthVal = mdMin + (t / nTicks) * mdSpan;
        const y = Math.round(yForMd(depthVal)) + 0.5;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
        ctx.beginPath();
        ctx.moveTo(x0 + w1, y);
        ctx.lineTo(w, y);
        ctx.stroke();

        if (t > 0 && t < nTicks) {
          ctx.fillStyle = '#94A3B8';
          ctx.textAlign = 'right';
          const suffix = track.depth_unit === 'ft' ? "'" : 'm';
          ctx.fillText(`${Math.round(depthVal)}${suffix}`, x0 + w1 - 8, y + 4);
        }
      }

      // Logarithmic vertical grid lines for Track 3 (Res_Deep: 0.2 -> 2000)
      const c3 = cols[2]!;
      const logMin = Math.log10(0.2);
      const logMax = Math.log10(2000);
      const xForRes = (r: number) => {
        const clamped = Math.max(0.2, Math.min(2000, r));
        return c3.x + ((Math.log10(clamped) - logMin) / (logMax - logMin)) * c3.w;
      };
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
      for (const dec of [1, 10, 100, 1000]) {
        const gx = Math.round(xForRes(dec)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(gx, plotTop);
        ctx.lineTo(gx, plotBot);
        ctx.stroke();
      }

      // Track 2: GR (API) green fill (#10B981)
      const c2 = cols[1]!;
      const xForGr = (g: number) => c2.x + (Math.max(0, Math.min(150, g)) / 150) * c2.w;
      ctx.beginPath();
      ctx.moveTo(c2.x, yForMd(md[0]!));
      for (let i = 0; i < md.length; i++) {
        ctx.lineTo(xForGr(track.gr_api[i] ?? 50), yForMd(md[i]!));
      }
      ctx.lineTo(c2.x, yForMd(md[md.length - 1]!));
      ctx.closePath();
      const grGrad = ctx.createLinearGradient(c2.x, 0, c2.x + c2.w, 0);
      grGrad.addColorStop(0, 'rgba(16, 185, 129, 0.58)');
      grGrad.addColorStop(1, 'rgba(16, 185, 129, 0.92)');
      ctx.fillStyle = grGrad;
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < md.length; i++) {
        const px = xForGr(track.gr_api[i] ?? 50);
        const py = yForMd(md[i]!);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = '#10B981';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Track 3: Res_Deep (ohm-m) log-scale red curve (#F43F5E)
      ctx.beginPath();
      for (let i = 0; i < md.length; i++) {
        const px = xForRes(track.res_deep_ohmm[i] ?? 10);
        const py = yForMd(md[i]!);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = '#F43F5E';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Track 4: NPHI / RHOB cyan-amber crossover fill
      const c4 = cols[3]!;
      // Standard neutron-density compatibility scale: NPHI 0.45 -> -0.15 right-to-left or 0..0.6; RHOB 1.95 -> 2.95
      const xForNphi = (v: number) => c4.x + ((Math.max(-0.05, Math.min(0.6, v)) + 0.05) / 0.65) * c4.w;
      const xForRhob = (v: number) => c4.x + ((Math.max(1.9, Math.min(2.9, v)) - 1.9) / 1.0) * c4.w;

      // Fill segment-by-segment: cyan from left to NPHI, amber crossover between NPHI and RHOB
      for (let i = 0; i < md.length - 1; i++) {
        const yA = yForMd(md[i]!);
        const yB = yForMd(md[i + 1]!);
        const xnA = xForNphi(track.nphi_frac[i] ?? 0.22);
        const xnB = xForNphi(track.nphi_frac[i + 1] ?? 0.22);
        const xrA = xForRhob(track.rhob_gcc[i] ?? 2.35);
        const xrB = xForRhob(track.rhob_gcc[i + 1] ?? 2.35);

        // Cyan fill left of NPHI
        ctx.fillStyle = 'rgba(56, 189, 248, 0.72)';
        ctx.beginPath();
        ctx.moveTo(c4.x, yA);
        ctx.lineTo(xnA, yA);
        ctx.lineTo(xnB, yB);
        ctx.lineTo(c4.x, yB);
        ctx.closePath();
        ctx.fill();

        // Amber crossover fill between NPHI and RHOB
        ctx.fillStyle = xrA > xnA ? 'rgba(245, 158, 11, 0.85)' : 'rgba(56, 189, 248, 0.35)';
        ctx.beginPath();
        ctx.moveTo(xnA, yA);
        ctx.lineTo(xrA, yA);
        ctx.lineTo(xrB, yB);
        ctx.lineTo(xnB, yB);
        ctx.closePath();
        ctx.fill();
      }

      // Stroke NPHI & RHOB lines
      ctx.beginPath();
      for (let i = 0; i < md.length; i++) {
        const px = xForNphi(track.nphi_frac[i] ?? 0.22);
        const py = yForMd(md[i]!);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.beginPath();
      for (let i = 0; i < md.length; i++) {
        const px = xForRhob(track.rhob_gcc[i] ?? 2.35);
        const py = yForMd(md[i]!);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Interactive hover depth crosshair
      if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < md.length) {
        const hy = yForMd(md[hoverIdx]!);
        ctx.strokeStyle = 'rgba(248, 250, 252, 0.65)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(0, hy);
        ctx.lineTo(w, hy);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(container);
    return () => ro.disconnect();
  }, [track, hoverIdx]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const headerH = 56;
    const plotH = Math.max(100, rect.height - 18 - headerH);
    if (y < headerH || y > rect.height - 18 || !track.md.length) {
      setHoverIdx(null);
      return;
    }
    const frac = (y - headerH) / plotH;
    const idx = Math.max(0, Math.min(track.md.length - 1, Math.round(frac * (track.md.length - 1))));
    setHoverIdx(idx);
  };

  return (
    <div className="relative flex h-full w-full flex-col">
      <div ref={containerRef} className="relative min-h-[460px] flex-1">
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
          className="block h-full w-full cursor-crosshair"
        />
        {hoverIdx !== null && track.md[hoverIdx] !== undefined && (
          <div className="hud-glass pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-1.5 font-mono text-[11px] tabular-nums">
            <span className="text-slate-200">
              MD: <strong className="text-white">{track.md[hoverIdx]?.toFixed(1)} {track.depth_unit}</strong>
            </span>
            <span className="text-emerald-400">
              GR: <strong>{track.gr_api[hoverIdx]?.toFixed(1)} API</strong>
            </span>
            <span className="text-rose-400">
              Res_Deep: <strong>{track.res_deep_ohmm[hoverIdx]?.toFixed(1)} ohm-m</strong>
            </span>
            <span className="text-sky-400">
              NPHI: <strong>{track.nphi_frac[hoverIdx]?.toFixed(3)}</strong>
            </span>
            <span className="text-amber-400">
              RHOB: <strong>{track.rhob_gcc[hoverIdx]?.toFixed(2)} g/cc</strong>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
