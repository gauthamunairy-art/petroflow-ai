export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8000"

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
  | "BLOCKED"
  | "CANCELLED"
  | "FAILED"

export type SimulationRunStatus =
  | "succeeded"
  | "failed_input"
  | "failed_convergence"
  | "timeout"
  | "cancelled"

export interface Provenance {
  source:
    | "measured"
    | "user_input"
    | "assumption"
    | "correlation"
    | "analytic_model"
    | "simulator"
    | "surrogate"
    | "llm_extracted"
  method: string
  version: string
  input_hashes: Record<string, string>
}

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
  status: SimulationRunStatus
  converged: boolean
  time_series_path: string
  final_oil_rate: number | null
  final_water_cut: number | null
  avg_bottom_hole_pressure: number | null
  cumulative_oil: number | null
  end_day: number | null
  runtime_seconds: number | null
  warnings: string[]
  error: string | null
  units: Record<string, string>
  provenance: Provenance | null
}

export interface StudyState {
  study_id: string
  status: StudyStatus
  upload_path: string
  audit_report: AuditReport | null
  missing_files: string[]
  doe_runs: DoERun[]
  optimization_result: OptimizationResult | null
  report: Record<string, unknown>
  error: string | null
}

export interface StudyEvent {
  study_id: string
  status: StudyStatus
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
  tornado: Array<Record<string, unknown>>
  top3: Array<Record<string, unknown>>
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

export interface StudyPhysicsSummary {
  solver_tier: string | null
  ooip: number | null
  heterogeneity_vdp_lorenz: {
    vdp: number | null
    lorenz_lc: number | null
  } | null
  mbe_drive: string | null
  dca_eur: number | null
  waterflood_breakthrough: WaterfloodBreakthrough | null
  well_ipr_summary: WellIPRSummary[]
}

export interface WaterfloodBreakthrough {
  sw_breakthrough: number | null
  fw_at_breakthrough: number | null
}

export interface WellIPRSummary {
  well: string | number
  qmax: number | null
  pi: number | null
  bhp_psia: number | null
  rate_stb_d: number | null
}

export interface Readiness {
  status: "ready" | "degraded" | string
  opm_flow_available: boolean
  nim: Record<string, unknown>
  settings: {
    max_rpm: number
    study_root: string
  }
}

async function readError(response: Response): Promise<string> {
  const text = await response.text().catch(() => "")
  if (!text) return `${response.status} ${response.statusText}`

  try {
    const parsed = JSON.parse(text) as { detail?: string }
    return parsed.detail ?? text
  } catch {
    return text
  }
}

export async function createStudy(
  file: File,
): Promise<{ study_id: string; status: StudyStatus; upload_path: string }> {
  const form = new FormData()
  form.append("file", file)

  const response = await fetch(`${API_BASE}/studies`, {
    method: "POST",
    body: form,
  })

  if (!response.ok) throw new Error(await readError(response))
  return response.json()
}

export async function getStudy(studyId: string): Promise<StudyState> {
  const response = await fetch(
    `${API_BASE}/studies/${encodeURIComponent(studyId)}`,
    { cache: "no-store" },
  )

  if (!response.ok) throw new Error(await readError(response))
  return response.json()
}

export async function submitGaps(
  studyId: string,
  files: File[],
): Promise<void> {
  const form = new FormData()
  files.forEach((file) => form.append("files", file))

  const response = await fetch(
    `${API_BASE}/studies/${encodeURIComponent(studyId)}/gaps`,
    {
      method: "POST",
      body: form,
    },
  )

  if (!response.ok) throw new Error(await readError(response))
}

export async function readyz(): Promise<Readiness> {
  const response = await fetch(`${API_BASE}/readyz`, { cache: "no-store" })

  const body = (await response.json().catch(() => ({
    status: "degraded",
    opm_flow_available: false,
    nim: {},
    settings: { max_rpm: 35, study_root: "" },
  }))) as Readiness

  return body
}

export function subscribeToStudyEvents(
  studyId: string,
  onUpdate: (state: StudyState) => void,
  onConnectionChange?: (connected: boolean) => void,
): () => void {
  const source = new EventSource(
    `${API_BASE}/studies/${encodeURIComponent(studyId)}/events`,
  )

  const consume = (event: MessageEvent<string>) => {
    try {
      const parsed = JSON.parse(event.data) as StudyState
      onUpdate(parsed)
    } catch {
      // Polling remains active if a malformed event is received.
    }
  }

  source.addEventListener("status", consume as EventListener)
  source.onmessage = consume
  source.onopen = () => onConnectionChange?.(true)
  source.onerror = () => onConnectionChange?.(false)

  return () => source.close()
}