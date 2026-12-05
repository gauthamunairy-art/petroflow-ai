"use client";

import Link from "next/link";
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import { StudyStatus } from "@/lib/api/types";

type BannerMeta = {
  tone: "info" | "success" | "warning" | "danger";
  label: string;
  actionLabel?: string;
  actionHref?: (id: string) => string;
};

function metaFor(status: StudyStatus): BannerMeta {
  switch (status) {
    case "CREATED":
      return { tone: "info", label: "Study Created — Awaiting Audit" };
    case "QC":
      return { tone: "info", label: "Auditing Deck & INCLUDE Tree" };
    case "RUNNING":
      return {
        tone: "info",
        label: "Parallel Agents & Simulation Running",
        actionLabel: "View Run Monitor",
        actionHref: (id) => `/studies/${id}/runs`,
      };
    case "AWAITING_DATA":
      return {
        tone: "warning",
        label: "Blocked: Missing Required Files",
        actionLabel: "Fix Missing Files",
        actionHref: (id) => `/studies/${id}/qc`,
      };
    case "AWAITING_APPROVAL":
      return {
        tone: "warning",
        label: "Awaiting Human Approval",
        actionLabel: "Open Approvals",
        actionHref: (id) => `/studies/${id}/approvals`,
      };
    case "BLOCKED":
      return {
        tone: "warning",
        label: "Study Blocked by Gate",
        actionLabel: "Inspect QC",
        actionHref: (id) => `/studies/${id}/qc`,
      };
    case "COMPLETED":
      return { tone: "success", label: "Completed & Verified" };
    case "COMPLETED_WITH_WARNINGS":
      return { tone: "warning", label: "Completed With Warnings" };
    case "FAILED":
      return { tone: "danger", label: "Execution Failed" };
    case "CANCELLED":
      return { tone: "danger", label: "Study Cancelled" };
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

const TONE_CLS = {
  info: "border-sky-500/30 bg-sky-950/30 text-sky-200",
  success: "border-emerald/40 bg-emerald/10 text-emerald-200",
  warning: "border-amber/40 bg-amber/10 text-amber-200",
  danger: "border-rose/40 bg-rose/10 text-rose-200",
};

export function StatusBanner({
  studyId,
  status,
  reason,
}: {
  studyId: string;
  status: StudyStatus;
  reason?: string | null;
}) {
  const m = metaFor(status);
  const Icon =
    m.tone === "success" ? CheckCircle2 : m.tone === "danger" ? XCircle : m.tone === "warning" ? AlertTriangle : Info;

  return (
    <div
      role={m.tone === "danger" ? "alert" : "status"}
      className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-2.5 ${TONE_CLS[m.tone]}`}
    >
      <div className="flex items-center gap-2.5">
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="font-mono text-xs font-semibold uppercase tracking-wide">{status}</span>
        <span className="text-sm font-medium">{m.label}</span>
        {reason && <span className="text-xs opacity-80">— {reason}</span>}
      </div>
      {m.actionLabel && m.actionHref && (
        <Link
          href={m.actionHref(studyId)}
          className="rounded-md border border-current/30 bg-slate-900/60 px-3 py-1 text-xs font-semibold hover:bg-slate-900"
        >
          {m.actionLabel}
        </Link>
      )}
    </div>
  );
}
