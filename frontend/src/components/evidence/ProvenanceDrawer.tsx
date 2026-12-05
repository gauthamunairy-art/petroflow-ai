"use client";

import { QuantityDto } from "@/lib/api/types";
import { X } from "lucide-react";

export function ProvenanceDrawer({
  item,
  onClose,
}: {
  item: QuantityDto | null;
  onClose: () => void;
}) {
  if (!item) return null;

  return (
    <aside
      aria-label="Quantity provenance details"
      className="fixed inset-y-0 right-0 z-50 w-96 border-l border-slate-800 bg-panel p-6 shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-slate-800 pb-4">
        <h2 className="text-base font-semibold text-slate-50">Provenance &amp; Audit</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close provenance drawer"
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <dl className="mt-4 space-y-3 text-sm">
        <div>
          <dt className="text-xs text-slate-400">Exact Value</dt>
          <dd className="font-mono text-slate-100">{String(item.value)} {item.unit}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-400">Tier &amp; Method</dt>
          <dd className="font-mono text-slate-200">{item.tier} — {item.method} ({item.method_version})</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-400">Validity Envelope</dt>
          <dd className="font-mono text-slate-200">{item.validity}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-400">Artifact ID</dt>
          <dd className="break-all font-mono text-xs text-slate-300">{item.artifact_id ?? "N/A"}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-400">Input SHA-256 Hashes</dt>
          <dd className="mt-1 space-y-1 rounded border border-slate-800 bg-canvas p-2 font-mono text-xs text-slate-400">
            {Object.entries(item.input_hashes).length === 0
              ? "None recorded"
              : Object.entries(item.input_hashes).map(([k, v]) => (
                  <div key={k} className="truncate">{k}: {v}</div>
                ))}
          </dd>
        </div>
      </dl>
    </aside>
  );
}
