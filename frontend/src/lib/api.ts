// ─────────────────────────────────────────────────────────────────────────────
// PetroFlow AI — typed API client
// All calls go through the FastAPI backend. NVIDIA_API_KEY never touches the
// browser. Uses fetch (REST) and EventSource (SSE).
// ─────────────────────────────────────────────────────────────────────────────

export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8000"

// ── Status types ──────────────────────────────────────────────────────────────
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

export type ValueSource =
  | "measured"
  | "user_input"
  | "assumption"
  | "correlation"
  | "analytic_model"
  | "simulator"
  | "surrogate"
  | "llm_extracted"

export type SolverTier = "simulator" | "surrogate" | "analytic" | "assumption" | "pending"

// ── Shared sub-types ──────────────────────────────────────────────────────────
export interface Provenance {
  source:         ValueSource
  method:         string
  version:        string
  input_hashes:   Record<string, string>
  created_at?:    string
}

export interface AuditReport {
  study_id:                string
  is_complete:             boolean
  unit_system:             string
  missing_files:           string[]
  found_files:             string[]
  warnings:                string[]
  extracted_constraints:   Record<string, unknown>
  economics_defaults_used: Record<string, unknown>
  deck_sha256:             string
}

export interface DoERun {
  run_id:                   string
  seed:                     number
  parameters:               Record<string, number>
  deck_path:                string
  status:                   SimulationRunStatus
  converged:                boolean
  time_series_path:         string
  final_oil_rate:           number | null
  final_water_cut:          number | null
  avg_bottom_hole_pressure: number | null
  cumulative_oil:           number | null
  end_day:                  number | null
  runtime_seconds:          number | null
  warnings:                 string[]
  error:                    string | null
  units:                    Record<string, string>
  provenance:               Provenance | null
}

export interface OptimizationTrial {
  trial_id:        number
  parameters:      Record<string, number>
  npv:             number
  recovery_factor: number
  water_cut:       number
  avg_bhp:         number
  constraints_ok:  boolean
}

export interface OptimizationResult {
  study_name:           string
  n_trials:             number
  best_parameters:      Record<string, number>
  best_npv:             number
  best_recovery_factor: number
  trials:               OptimizationTrial[]
  // PRMS: P90 = conservative, P50 = median, P10 = high
  p10_npv:              number
  p50_npv:              number
  p90_npv:              number
  tornado:              Array<Record<string, unknown>>
  top3:                 Array<Record<string, unknown>>
}

export interface StudyState {
  study_id:            string
  status:              StudyStatus
  upload_path:         string
  audit_report:        AuditReport | null
  missing_files:       string[]
  doe_runs:            DoERun[]
  optimization_result: OptimizationResult | null
  report:              Record<string, unknown>
  error:               string | null
}

export interface Readiness {
  status:            "ready" | "degraded" | string
  opm_flow_available: boolean
  nim:               Record<string, unknown>
  settings: {
    max_rpm:    number
    study_root: string
  }
}

// ── Timeseries (Phase 1 backend endpoint) ─────────────────────────────────────
export interface TimeseriesPoint {
  day:          number
  fopr?:        number   // field oil production rate  stb/d
  fwpr?:        number   // field water production rate stb/d
  fgpr?:        number   // field gas production rate   Mscf/d
  fwct?:        number   // field water cut             fraction
  fopt?:        number   // field cumulative oil        stb
  fpr?:         number   // field average pressure      psia
  [key: string]: number | undefined
}

export interface TimeseriesResult {
  study_id:   string
  run_id:     string
  unit_system: string
  vectors:    string[]
  points:     TimeseriesPoint[]
  provenance: Provenance
}

// ── Wells (Phase 1 backend endpoint) ─────────────────────────────────────────
export interface WellSummary {
  name:            string
  type:            "producer" | "injector" | "unknown"
  final_oil_rate:  number | null
  final_water_cut: number | null
  final_bhp:       number | null
  status:          string
  units:           Record<string, string>
}

// ── Economics (Phase 2 backend endpoint) ─────────────────────────────────────
export interface EconomicsResult {
  study_id:          string
  npv_usd:           number | null
  irr:               number | null
  payback_years:     number | null
  p90_npv:           number | null
  p50_npv:           number | null
  p10_npv:           number | null
  oil_price_per_bbl: number | null
  opex_per_bbl:      number | null
  capex_usd:         number | null
  provenance:        Provenance | null
  note:              string
}

// ── Grid meta (Phase 2 backend endpoint) ──────────────────────────────────────
export interface GridMeta {
  study_id:     string
  nx: number; ny: number; nz: number
  active_cells: number
  total_cells:  number
  unit_system:  string
  available:    boolean
  reason?:      string
}

// ── Create study ──────────────────────────────────────────────────────────────
export async function createStudy(
  file: File,
): Promise<{ study_id: string; status: StudyStatus; upload_path: string }> {
  const form = new FormData()
  form.append("file", file)
  const res = await fetch(`${API_BASE}/studies`, { method: "POST", body: form })
  if (!res.ok) throw new Error(await readError(res))
  return res.json() as Promise<{ study_id: string; status: StudyStatus; upload_path: string }>
}

// ── Get study state ───────────────────────────────────────────────────────────
export async function getStudy(studyId: string): Promise<StudyState> {
  const res = await fetch(
    `${API_BASE}/studies/${encodeURIComponent(studyId)}`,
    { cache: "no-store" },
  )
  if (!res.ok) throw new Error(await readError(res))
  return res.json() as Promise<StudyState>
}

// ── Submit gap files ──────────────────────────────────────────────────────────
export async function submitGaps(studyId: string, files: File[]): Promise<void> {
  const form = new FormData()
  files.forEach((f) => form.append("files", f))
  const res = await fetch(
    `${API_BASE}/studies/${encodeURIComponent(studyId)}/gaps`,
    { method: "POST", body: form },
  )
  if (!res.ok) throw new Error(await readError(res))
}

// ── Readiness ─────────────────────────────────────────────────────────────────
export async function readyz(): Promise<Readiness> {
  try {
    const res = await fetch(`${API_BASE}/readyz`, { cache: "no-store" })
    return res.json() as Promise<Readiness>
  } catch {
    return { status: "degraded", opm_flow_available: false, nim: {}, settings: { max_rpm: 35, study_root: "" } }
  }
}

// ── SSE subscription ─────────────────────────────────────────────────────────
export function subscribeToStudyEvents(
  studyId: string,
  onUpdate: (state: StudyState) => void,
  onConnectionChange?: (connected: boolean) => void,
): () => void {
  const src = new EventSource(
    `${API_BASE}/studies/${encodeURIComponent(studyId)}/events`,
  )
  const consume = (evt: MessageEvent<string>) => {
    try { onUpdate(JSON.parse(evt.data) as StudyState) } catch { /* ignore malformed */ }
  }
  src.addEventListener("status", consume as EventListener)
  src.onmessage = consume
  src.onopen  = () => onConnectionChange?.(true)
  src.onerror = () => onConnectionChange?.(false)
  return () => src.close()
}

// ── Phase 1 endpoints (graceful 404 when backend not yet built) ───────────────
export async function getTimeseries(studyId: string, runId?: string): Promise<TimeseriesResult | null> {
  const url = runId
    ? `${API_BASE}/studies/${encodeURIComponent(studyId)}/timeseries?run_id=${encodeURIComponent(runId)}`
    : `${API_BASE}/studies/${encodeURIComponent(studyId)}/timeseries`
  try {
    const res = await fetch(url, { cache: "no-store" })
    if (!res.ok) return null
    return res.json() as Promise<TimeseriesResult>
  } catch { return null }
}

export async function getWells(studyId: string): Promise<WellSummary[] | null> {
  try {
    const res = await fetch(
      `${API_BASE}/studies/${encodeURIComponent(studyId)}/wells`,
      { cache: "no-store" },
    )
    if (!res.ok) return null
    return res.json() as Promise<WellSummary[]>
  } catch { return null }
}

export async function getEconomics(studyId: string): Promise<EconomicsResult | null> {
  try {
    const res = await fetch(
      `${API_BASE}/studies/${encodeURIComponent(studyId)}/economics`,
      { cache: "no-store" },
    )
    if (!res.ok) return null
    return res.json() as Promise<EconomicsResult>
  } catch { return null }
}

export async function getGridMeta(studyId: string): Promise<GridMeta | null> {
  try {
    const res = await fetch(
      `${API_BASE}/studies/${encodeURIComponent(studyId)}/grid/meta`,
      { cache: "no-store" },
    )
    if (!res.ok) return null
    return res.json() as Promise<GridMeta>
  } catch { return null }
}

export async function cancelRun(runId: string): Promise<void> {
  try {
    await fetch(`${API_BASE}/runs/${encodeURIComponent(runId)}/cancel`, { method: "POST" })
  } catch { /* best-effort */ }
}

// ── Internal helpers ──────────────────────────────────────────────────────────
async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => "")
  if (!text) return `${res.status} ${res.statusText}`
  try {
    const j = JSON.parse(text) as { detail?: string }
    return j.detail ?? text
  } catch { return text }
}
