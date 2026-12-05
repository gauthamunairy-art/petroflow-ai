/**
 * PetroFlow AI — API client for the FastAPI backend.
 *
 * All AI calls proxy through FastAPI; the NVIDIA_API_KEY is never exposed to
 * the browser. Uses fetch for REST and EventSource for SSE telemetry.
 */

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8000"

export type StudyStatus =
  | "INTAKE"
  | "AUDIT"
  | "AWAITING_GAPS"
  | "SUBSURFACE_SCREENING"
  | "SUBSURFACE_COMPLETE"
  | "WELL_PLANNING"
  | "WELL_PLAN_COMPLETE"
  | "DOE_SAMPLING"
  | "SURROGATE_TRAINING"
  | "OPTIMIZATION"
  | "PHYSICS_VALIDATION"
  | "REPORTING"
  | "COMPLETED"
  | "FAILED"

export interface AuditReport {
  study_id: string
  is_complete: boolean
  unit_system: string
  missing_files: string[]
  found_files: string[]
  warnings: string[]
  extracted_constraints: Record<string, unknown>
  economics_defaults_used: Record<string, unknown>
  deck_sha256: string
}

export interface DoERun {
  run_id: string
  seed: number
  parameters: Record<string, number>
  deck_path: string
  converged: boolean
  time_series_path: string
  final_oil_rate: number | null
  final_water_cut: number | null
  avg_bottom_hole_pressure: number | null
  cumulative_oil: number | null
}

export interface OptimizationTrial {
  trial_id: number
  parameters: Record<string, number>
  npv: number
  recovery_factor: number
  water_cut: number
  avg_bhp: number
  constraints_ok: boolean
}

export interface OptimizationResult {
  study_name: string
  n_trials: number
  best_parameters: Record<string, number>
  best_npv: number
  best_recovery_factor: number
  trials: OptimizationTrial[]
  p10_npv: number
  p50_npv: number
  p90_npv: number
  tornado: Record<string, number>[]
  top3: Record<string, unknown>[]
}

export interface CriticReport {
  passed: boolean
  violations: string[]
  drift_detected: boolean
  resample_recommended: boolean
  max_surrogate_error_percent: number | null
}

export interface StudyManifest {
  study_id: string
  status: StudyStatus
  random_seeds: Record<string, number>
  opm_flow_version: string | null
  deck_sha256: string
  surrogate_metrics: {
    r2: Record<string, number>
    rmse: Record<string, number>
    rel_l2: Record<string, number>
    held_out_runs: number
  }
  economics: Record<string, unknown>
  nim_traces: Record<string, unknown>[]
  artifacts: string[]
}

export interface WellIPRSummary {
  well: string | null
  wi: number | null
  pi: number | null
  qmax: number | null
  rate_stb_d: number | null
  bhp_psia: number | null
}

export interface WaterfloodBreakthrough {
  sw_breakthrough: number | null
  fw_at_breakthrough: number | null
  water_cut_at_breakthrough: number | null
}

export interface HeterogeneityVDPLorenz {
  vdp: number | null
  lorenz_lc: number | null
}

export interface StudyPhysicsSummary {
  ooip: number | null
  mbe_drive: string | null
  waterflood_breakthrough: WaterfloodBreakthrough | null
  dca_eur: number | null
  well_ipr_summary: WellIPRSummary[]
  heterogeneity_vdp_lorenz: HeterogeneityVDPLorenz | null
  solver_tier: string | null
}

export interface StudyState {
  study_id: string
  status: StudyStatus
  upload_path: string
  audit_report: AuditReport | null
  missing_files: string[]
  doe_runs: DoERun[]
  subsurface_report: Record<string, unknown> | null
  well_plan: Record<string, unknown> | null
  surrogate_path: string
  surrogate_metrics: {
    r2: Record<string, number>
    rmse: Record<string, number>
    rel_l2: Record<string, number>
    held_out_runs: number
  }
  optimization_result: OptimizationResult | null
  top3: Record<string, unknown>[]
  validation: CriticReport | null
  report: Record<string, unknown>
  nim_traces: Record<string, unknown>[]
  manifest: StudyManifest | null
  error: string | null
  physics_summary: StudyPhysicsSummary | null
}

export interface StudyEvent {
  event: string
  data: {
    study_id: string
    status: StudyStatus
    report: Record<string, unknown> | null
    error: string | null
  }
}

export interface GapSubmission {
  study_id: string
  files: { name: string; content: ArrayBuffer }[]
}

/** Create a study by uploading a zip/folder. */
export async function createStudy(file: File): Promise<{ study_id: string; status: StudyStatus; upload_path: string }> {
  const form = new FormData()
  form.append("file", file)

  const res = await fetch(`${API_BASE}/studies`, {
    method: "POST",
    body: form,
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`Failed to create study (${res.status}): ${text}`)
  }

  return res.json()
}

/** Fetch current study state + report. */
export async function getStudy(studyId: string): Promise<StudyState> {
  const res = await fetch(`${API_BASE}/studies/${encodeURIComponent(studyId)}`, {
    method: "GET",
    cache: "no-store",
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`Failed to fetch study (${res.status}): ${text}`)
  }

  return res.json()
}

/** Submit missing files to unblock AWAITING_GAPS. */
export async function submitGaps(studyId: string, files: File[]): Promise<void> {
  const form = new FormData()
  for (const f of files) {
    form.append("files", f)
  }
  form.append("study_id", studyId)

  const res = await fetch(`${API_BASE}/studies/${encodeURIComponent(studyId)}/gaps`, {
    method: "POST",
    body: form,
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`Failed to submit gaps (${res.status}): ${text}`)
  }
}

/**
 * Subscribe to SSE telemetry for a study. Calls `onEvent` with each parsed
 * StudyEvent. Returns an abort function.
 */
export function subscribeToStudyEvents(
  studyId: string,
  onEvent: (event: StudyEvent) => void,
): () => void {
  const es = new EventSource(`${API_BASE}/studies/${encodeURIComponent(studyId)}/events`)

  es.onmessage = (ev: MessageEvent) => {
    try {
      const parsed: StudyEvent = JSON.parse(ev.data)
      onEvent(parsed)
    } catch {
      // Ignore unparseable messages
    }
  }

  es.onerror = () => {
    es.close()
  }

  return () => {
    es.close()
  }
}

/** Health check. */
export async function healthz(): Promise<{ status: string }> {
  const res = await fetch(`${API_BASE}/healthz`, { cache: "no-store" })
  if (!res.ok) throw new Error(`healthz failed (${res.status})`)
  return res.json()
}

/** Readiness check (includes NIM RPM headroom). */
export async function readyz(): Promise<{
  status: string
  opm_flow_available: boolean
  nim: unknown
  settings: { max_rpm: number; study_root: string }
}> {
  const res = await fetch(`${API_BASE}/readyz`, { cache: "no-store" })
  if (!res.ok) throw new Error(`readyz failed (${res.status})`)
  return res.json()
}
