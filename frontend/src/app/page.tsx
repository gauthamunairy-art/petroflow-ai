import { studiesApi } from "@/lib/api/client";
import Link from "next/link";
import { Plus } from "lucide-react";

export default async function StudiesHomePage() {
  let studies: { study_id: string; status: string; name?: string; updated_at?: string }[] = [];
  let err: string | null = null;

  try {
    studies = await studiesApi.list();
  } catch (e) {
    err = e instanceof Error ? e.message : "Unable to load studies.";
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-50">Studies</h1>
          <p className="text-slate-400 text-sm">
            Reservoir simulation studies. Upload a deck ZIP to begin.
          </p>
        </div>
        <Link href="/studies/new" className="inline-flex items-center gap-2 rounded-md border border-accent/40 bg-accent/10 px-3 py-2 text-xs font-semibold text-accent hover:bg-accent/20">
          <Plus className="h-4 w-4" aria-hidden="true" />
          New Study
        </Link>
      </div>

      {err && (
        <div className="rounded-lg border border-rose/40 bg-rose/10 p-4 text-rose-200 text-sm">
          {err}
        </div>
      )}

      <div className="rounded-xl border border-slate-800/60 bg-panel">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-800/40">
              <th className="px-6 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Study ID</th>
              <th className="px-6 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Status</th>
              <th className="px-6 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Updated</th>
              <th className="px-6 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wider text-right">Open</th>
            </tr>
          </thead>
          <tbody>
            {studies.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-6 py-8 text-center text-slate-500 text-sm">
                  No studies yet.{" "}
                  <Link href="/studies/new" className="text-accent hover:underline">
                    Upload a deck ZIP to create one.
                  </Link>
                </td>
              </tr>
            ) : (
              studies.map((s) => (
                <tr key={s.study_id} className="border-b border-slate-800/30 last:border-0">
                  <td className="px-6 py-4 font-mono text-xs text-slate-200">{s.study_id}</td>
                  <td className="px-6 py-4">
                    <span className="inline-flex items-center gap-1.5 rounded border border-current/20 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                      {s.status}
                    </span>
                  </td>
                  <td className="px-6 py-4 font-mono text-xs text-slate-500">
                    {s.updated_at ?? "—"}
                  </td>
                  <td className="px-6 py-4 text-right">
                    <Link
                      href={`/studies/${s.study_id}`}
                      className="rounded-md border border-slate-700 bg-slate-900/60 px-3 py-1 text-xs font-semibold text-slate-200 hover:border-accent/60 hover:bg-accent/10"
                    >
                      Open
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
