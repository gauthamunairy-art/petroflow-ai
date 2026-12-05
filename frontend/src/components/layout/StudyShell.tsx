"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, Box, CheckSquare, DollarSign, Download, FileWarning, GitBranch, LineChart, MessageSquare, ShieldCheck, Sliders } from "lucide-react";

const NAV = [
  { href: "", label: "Overview", icon: Activity },
  { href: "/qc", label: "QC & Gaps", icon: FileWarning },
  { href: "/runs", label: "Parallel Runs", icon: GitBranch },
  { href: "/results", label: "Sim Results", icon: LineChart },
  { href: "/analytics", label: "Physics & DCA", icon: Sliders },
  { href: "/history-match", label: "History Match", icon: Activity },
  { href: "/optimisation", label: "SPE-PRMS Opt", icon: Sliders },
  { href: "/economics", label: "Economics", icon: DollarSign },
  { href: "/grid", label: "3D Grid", icon: Box },
  { href: "/approvals", label: "Approvals", icon: CheckSquare },
  { href: "/copilot", label: "What-If Copilot", icon: MessageSquare },
  { href: "/exports", label: "Exports", icon: Download },
];

export function StudyShell({
  studyId,
  connState,
  children,
}: {
  studyId: string;
  connState?: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const base = `/studies/${studyId}`;

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-slate-100">
      <header className="flex h-14 items-center justify-between border-b border-slate-800/80 bg-panel px-4">
        <div className="flex items-center gap-4">
          <Link href="/" className="font-semibold tracking-tight text-slate-50">
            PetroFlow <span className="text-accent">AI</span>
          </Link>
          <span className="font-mono text-xs text-slate-400">Study: {studyId}</span>
        </div>
        <div className="flex items-center gap-3">
          {connState && (
            <span className="rounded-full border border-slate-700 bg-canvas px-2.5 py-0.5 font-mono text-xs text-emerald-300">
              SSE: {connState}
            </span>
          )}
          <Link
            href="/admin"
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:border-accent/60"
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Admin Health
          </Link>
        </div>
      </header>

      <div className="flex flex-1">
        <nav aria-label="Study navigation" className="w-56 shrink-0 border-r border-slate-800/80 bg-panel/60 p-3">
          <ul className="space-y-1">
            {NAV.map((item) => {
              const target = `${base}${item.href}`;
              const active = pathname === target;
              const Icon = item.icon;
              return (
                <li key={target}>
                  <Link
                    href={target}
                    className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition ${
                      active
                        ? "bg-accent/15 font-medium text-accent border border-accent/30"
                        : "text-slate-300 hover:bg-slate-800/60 hover:text-slate-100"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <main id="main-content" className="flex-1 overflow-y-auto p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
