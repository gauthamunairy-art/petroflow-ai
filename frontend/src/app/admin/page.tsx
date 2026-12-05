"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ShieldCheck, Database, Wifi } from "lucide-react";

const readyz = async (): Promise<{ ok: boolean; error?: string }> => {
  try {
    const res = await fetch("/api/backend/readyz", { cache: "no-store" });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return (await res.json()) as { ok: boolean };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Unknown error" };
  }
};

export default function AdminHealthPage() {
  const [health, setHealth] = useState<{ ok: boolean; error?: string } | null>(null);
  const [polling, setPolling] = useState(true);

  useEffect(() => {
    const tick = async () => {
      setHealth(await readyz());
    };
    tick();
    const t = setInterval(tick, 5000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-50">Admin Health</h1>
        <p className="text-slate-400 text-sm">Backend readiness probe (GET /readyz), polled every 5s.</p>
      </div>

      <div className="rounded-xl border border-slate-800/60 bg-panel p-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-200">Backend Readiness</h2>
          </div>
          <span className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${
            health?.ok ? "border-emerald/40 bg-emerald/10 text-emerald-300" : "border-rose/40 bg-rose/10 text-rose-300"
          }`}>
            {health?.ok ? "OK" : health?.error ?? "Checking…"}
          </span>
        </div>
        {health?.error && !health.ok && (
          <div className="rounded-lg border border-rose/40 bg-rose/10 p-3 text-rose-200 text-sm">
            Backend not reachable at /api/backend/readyz. Is the FastAPI server running on port 8000 and the Next.js
            rewrite proxying /api/backend to it?
          </div>
        )}
        <div className="mt-4 flex gap-3">
          <Link
            href="/"
            className="rounded-md border border-slate-700 bg-slate-900/60 px-3 py-1 text-xs text-slate-300 hover:border-accent/60"
          >
            Back to Studies
          </Link>
        </div>
      </div>

      <div className="rounded-lg border border-slate-800/60 bg-panel p-6">
        <h2 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">Architecture Notes</h2>
        <ul className="space-y-2 text-xs text-slate-400 font-mono">
          <li>FastAPI backend: port 8000 (primary API source of truth).</li>
          <li>Next.js frontend: port 3000, proxies /api/backend/:path* to backend.</li>
          <li>NVIDIA NIM / LiteLLM: port 4000 (server-side only, API key never reaches browser).</li>
          <li>SSE event stream: GET /studies/:id/events for status updates.</li>
        </ul>
      </div>
    </div>
  );
}
