/** PetroFlow AI v2 — Typed REST & SSE API client + Advanced Workstation Contracts. */

export type UnitMode = 'METRIC' | 'FIELD';

export interface PublicDataset {
  id: string;
  name: string;
  field_name: string;
  kind: string;
  description: string;
  licence: string;
  unit_system: UnitMode;
  file_count: number;
  size_bytes: number;
  available: boolean;
}

export interface StudySummary {
  solver_tier?: string;
  hm_status?: string;
  init_qc_passed?: boolean;
  ooip_sm3?: number;
  recovery_factor?: number;
  final_water_cut?: number;
  npv_mmusd?: number;
  base_npv_mmusd?: number;
  delta_npv_vs_base_mmusd?: number;
  irr_pct?: number | null;
  breakeven_usd_bbl?: number | null;
  p90_npv_mmusd?: number;
  p50_npv_mmusd?: number;
  p10_npv_mmusd?: number;
  active_cells?: number;
  well_count?: number;
  new_wells?: number;
  guardrails_passed?: boolean;
}

export interface StudyFile {
  id: string;
  rel_path: string;
  kind: string;
  size_bytes: number;
  sha256: string;
  created_at: number;
}

export interface QCIssue {
  severity: 'ERROR' | 'WARN' | 'INFO';
  location: string;
  issue: string;
  fix: string;
}

export interface MissingFile {
  filename: string;
  referenced_at: string;
  reason: string;
}

export interface QCReport {
  status?: string;
  data_kind?: string;
  unit_system?: UnitMode;
  is_complete?: boolean;
  error_count?: number;
  warning_count?: number;
  missing_files?: MissingFile[];
  issues?: QCIssue[];
  sections?: Record<string, boolean> | null;
  detected?: {
    deck_file?: string | null;
    grid_dims?: number[] | null;
    deck_wells?: number;
    production_rows?: number;
    production_wells?: number;
    production_date_range?: [string, string] | null;
    well_logs?: number;
    pdf_reports?: number;
  };
  available_workflows?: string[];
}

export interface AssumptionItem {
  key: string;
  label: string;
  value: number;
  unit: string;
  group: string;
  source: string;
  note?: string;
  approved: boolean;
  min?: number | null;
  max?: number | null;
}

export interface StudyRecord {
  id: string;
  owner_id: string;
  name: string;
  field_name: string;
  asset_type: string;
  unit_system: UnitMode;
  status: string;
  solver_tier: string;
  data_kind: string;
  assumptions: AssumptionItem[];
  qc: QCReport;
  summary: StudySummary;
  results?: Record<string, any>;
  files?: StudyFile[];
  created_at: number;
  updated_at: number;
}

export interface RunStep {
  id: string;
  label: string;
  stage: number;
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
  duration_s: number;
  detail: string;
}

export interface RunLogEntry {
  ts: string;
  level: string;
  stage?: string;
  message: string;
}

export interface RunRecord {
  id: string;
  study_id: string;
  workflow: string;
  status: string;
  progress: number;
  steps: RunStep[];
  logs: RunLogEntry[];
  error?: string | null;
  started_at?: number;
  finished_at?: number;
}

export interface ApprovalRecord {
  id: string;
  study_id: string;
  category: string;
  title: string;
  payload: Record<string, any>;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  decided_by?: string | null;
  decided_at?: number | null;
  comment?: string;
  created_at: number;
}

export interface GridPayload {
  study_id: string;
  variant: string;
  solver_tier: string;
  grid_meta: {
    nx: number;
    ny: number;
    nz: number;
    orig_dims?: [number, number, number];
    dx_m: number;
    dy_m: number;
    dz_m: number;
    top_depth_m: number;
    active_cells: number;
    actnum_frac?: number;
    ntg_mean?: number;
    poro_raw_mean?: number;
    poro_eff_mean?: number;
    bulk_vol_m3?: number;
    pore_vol_m3?: number;
    owc_m?: number | null;
    goc_m?: number | null;
    poro: number[];
    permx_md: number[];
    top_surface_m?: number[] | null;
    has_real_structure?: boolean;
    faults?: { name: string; throw_m: number; a: number; b: number; c: number; face?: string; segments?: number; source?: string }[];
    has_real_faults?: boolean;
  };
  wells: {
    name: string;
    type: 'PRODUCER' | 'INJECTOR';
    i: number;
    j: number;
    k1: number;
    k2: number;
    bhp_bar: number;
    cum_oil_sm3: number;
    cum_water_sm3: number;
    cum_winj_sm3: number;
    trajectory: { x: number; y: number; z: number; md: number }[];
  }[];
  snapshots: {
    step: number;
    day: number;
    pressure_bar: number[];
    sw: number[];
    oil_sat: number[];
  }[];
}

// --- Advanced Screen Payloads ---
export interface WellLogTrack {
  well_name: string;
  well_type?: string;
  source_file: string;
  provenance_tier: 'measured_las' | 'grid_petrophysical_column';
  depth_unit: 'ft' | 'm';
  md: number[];
  gr_api: number[];
  res_deep_ohmm: number[];
  nphi_frac: number[];
  rhob_gcc: number[];
  perforations: { top_md: number; bottom_md: number }[];
  stats: {
    mean_gr_api: number;
    mean_nphi: number;
    mean_rhob: number;
    max_res_ohmm: number;
    net_pay_intervals: number;
  };
}

export interface CorrelationPayload {
  study_id: string;
  study_name: string;
  unit_system: UnitMode;
  provenance_tier: 'measured_las' | 'grid_petrophysical_column';
  wells: WellLogTrack[];
  default_well: string | null;
}

export interface NodalPayload {
  study_id: string;
  well_name: string;
  available_wells: string[];
  unit_system: UnitMode;
  tvd_ft: number;
  parameters: {
    p_res_psia: number;
    water_cut_pct: number;
    gor_scf_stb: number;
    skin: number;
    choke_64: number;
  };
  kpis: {
    operating_rate_stbd: number;
    operating_rate_sm3d: number;
    flowing_bhp_psia: number;
    flowing_bhp_bar: number;
    choke_label: string;
    lift_status: string;
    lift_severity: 'emerald' | 'cyan' | 'rose';
    aof_qmax_stbd: number;
  };
  curves: {
    rates_stbd: number[];
    ipr_psia: number[];
    vlp_3_5_psia: number[];
    vlp_4_5_psia: number[];
    vlp_5_5_psia: number[];
  };
  intersections: Record<string, { rate_stbd: number | null; bhp_psia: number | null }>;
  esp_table: {
    stages: number;
    head_ft: number;
    dp_psi: number;
    calculated_bhp_psia: number;
    calculated_bhp_bar: number;
    projected_rate_stbd: number;
    lift_status: 'Optimal' | 'Low Head' | 'High Head';
  }[];
}

export interface RigSchedulePayload {
  study_id: string;
  study_name: string;
  unit_system: UnitMode;
  summary: {
    active_rigs: number;
    total_wells: number;
    total_capex_mmusd: number;
    peak_cash_exposure_mmusd: number;
    payback_years: number;
    breakeven_month: number | null;
    end_cum_dcf_mmusd: number;
  };
  rigs: string[];
  horizon_months: number;
  gantt: {
    well: string;
    rig: string;
    well_type: string;
    is_infill: boolean;
    capex_mmusd: number;
    first_oil_month: number;
    phases: { name: string; start_month: number; end_month: number; color: string }[];
  }[];
  cashflow: {
    months: number[];
    monthly_capex_mmusd: number[];
    cum_discounted_cashflow_mmusd: number[];
  };
}

export interface ScenariosPayload {
  study_id: string;
  study_name: string;
  unit_system: UnitMode;
  recommended_scenario_id: string;
  scenarios: {
    id: string;
    name: string;
    tagline: string;
    p50_npv_mmusd: number;
    p90_npv_mmusd: number;
    p10_npv_mmusd: number;
    recovery_factor_pct: number;
    irr_pct: number | null;
    capex_mmusd: number;
    peak_oil_rate: number;
    peak_oil_unit: string;
    water_handling: number;
    water_unit: string;
    carbon_intensity_kgco2_boe: number;
    solver_verified: string;
    opm_verified: boolean;
    recommended: boolean;
    sparkline: number[];
    radar_scores: number[];
  }[];
  radar_axes: string[];
  radar_series: { id: string; name: string; values: number[] }[];
}

// --- Autonomous Agent & Eval Payloads ---
export type AgentRoute = 'workstation' | 'correlation' | 'nodal' | 'rig-schedule' | 'scenarios' | 'analytics' | 'qc';

export interface AgentToolStep {
  tool: string;
  args: Record<string, any>;
  output: Record<string, any>;
  thought: string;
}

export interface AgentPopup {
  title: string;
  question: string;
  kind: 'confirm_options' | 'upload_missing' | 'approve_fdp';
  options?: string[];
  missing_files?: string[];
}

export interface CriticVerdict {
  passed: boolean;
  groundedness_score: number;
  checks: { name: string; passed: boolean; detail: string }[];
  warnings: string[];
}

export interface AIConfigInfo {
  provider: string;
  base_url: string;
  model: string;
  has_key: boolean;
  recommended_models?: { id: string; label: string }[];
}

export interface AITestResult {
  connected: boolean;
  http_status: number;
  latency_ms: number;
  model: string;
  detail: string;
}

export interface ChatWidgetSpec {
  type: '3d_model' | 'production_chart' | 'scenarios_table' | 'uncertainty_chart' | 'well_logs';
  property?: 'porosity' | 'permeability' | 'sw' | 'pressure' | 'oil_sat';
  title?: string;
}

export interface CopilotResponse {
  answer: string;
  tool_steps?: AgentToolStep[];
  thinking_steps?: string[];
  web_sources?: { title: string; url: string }[];
  ui_widgets?: ChatWidgetSpec[];
  security_audit?: {
    status: string;
    prompt_injection_checked: boolean;
    secret_redaction_active: boolean;
    numeric_critic_passed: boolean;
  };
  popup?: AgentPopup | null;
  navigate_route?: AgentRoute | null;
  refresh_study?: boolean;
  critic_verdict?: CriticVerdict | null;
  scenario_delta?: {
    changes: string[];
    base_npv_mmusd: number;
    scenario_npv_mmusd: number;
    npv_delta_mmusd: number;
    npv_delta_pct: number;
    base_irr_pct: number | null;
    scenario_irr_pct: number | null;
    irr_delta_pct: number | null;
    breakeven_usd_bbl: number | null;
    payback_yr: number | null;
  } | null;
  reasoning_trace: string;
  source: string;
  citations: {
    study_id: string;
    solver_tier: string;
    quota: { configured: boolean; model: string; used_rpm: number; max_rpm: number; remaining_rpm: number };
  };
}

export interface PersistedAgentMessage {
  id: string;
  study_id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning_trace?: string;
  tool_steps?: AgentToolStep[];
  scenario_delta?: CopilotResponse['scenario_delta'];
  popup?: AgentPopup | null;
  navigate_route?: AgentRoute | null;
  source?: string;
  critic_verdict?: CriticVerdict | null;
  created_at: number;
}

export interface EvalCaseResult {
  id: string;
  category: string;
  prompt: string;
  passed: boolean;
  latency_ms: number;
  called_tools: string[];
  navigate_route?: string | null;
  popup_kind?: string | null;
  groundedness_score: number;
  critic_passed: boolean;
  failures: string[];
}

export interface EvalRunRecord {
  id: string;
  suite_version: string;
  total_cases: number;
  passed_cases: number;
  score_pct: number;
  metrics: {
    tool_selection_accuracy_pct: number;
    numeric_groundedness_pct: number;
    routing_accuracy_pct: number;
    prompt_injection_defense_pct: number;
    avg_latency_ms: number;
  };
  results: EvalCaseResult[];
  created_at: number;
}

export interface LiveTweakKPIs {
  ooip_sm3: number;
  cum_oil_sm3: number;
  cum_gas_sm3: number;
  cum_condensate_sm3: number;
  peak_oil_rate_sm3d: number;
  avg_oil_rate_sm3d: number;
  peak_gas_rate_sm3d: number;
  avg_gas_rate_sm3d: number;
  peak_water_rate_sm3d: number;
  avg_water_rate_sm3d: number;
  peak_condensate_rate_sm3d: number;
  avg_condensate_rate_sm3d: number;
  initial_pressure_bar: number;
  final_pressure_bar: number;
  recovery_factor: number;
  final_water_cut: number;
  material_balance_error: number;
  npv_mmusd: number;
  irr_pct?: number | null;
  breakeven_usd_bbl?: number | null;
}

export interface AgentOptimumRecord {
  label?: string;
  assumptions: Record<string, number>;
  kpis: LiveTweakKPIs;
  rationale?: string;
  candidates_tested?: number;
  computed_at?: number;
}

export interface LiveTweakResponse {
  study: StudyRecord;
  grid: GridPayload;
  live_kpis: LiveTweakKPIs;
  agent_optimum: AgentOptimumRecord;
  is_at_optimum: boolean;
}

export interface SystemHealth {
  status: string;
  version: string;
  env: string;
  opm_flow_available: boolean;
  builtin_3d_fv_available: boolean;
  workers: number;
  nim: { configured: boolean; model: string; used_rpm: number; max_rpm: number; remaining_rpm: number };
  studies_count: number;
}

// Direct backend URL for large file uploads (>10MB) and long-running LLM thinking turns (bypasses Next.js 30s rewrite proxy cap)
const API_BASE = '';
export function getDirectBackendUrl(): string {
  if (process.env.NEXT_PUBLIC_API_URL) return process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '');
  if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    return `${window.location.protocol}//${window.location.hostname}:8000`;
  }
  return '';
}

export function getStudyEventsUrl(studyId: string): string {
  const direct = getDirectBackendUrl();
  return direct ? `${direct}/api/v1/studies/${studyId}/events` : `${API_BASE}/api/v1/studies/${studyId}/events`;
}

async function reqDirect<T>(path: string, init?: RequestInit): Promise<T> {
  const direct = getDirectBackendUrl();
  const url = direct ? `${direct}${path}` : `${API_BASE}${path}`;
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.detail) msg = String(body.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    ...init,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.detail) msg = String(body.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => req<SystemHealth>('/api/v1/system/health'),
  datasets: () => req<{ datasets: PublicDataset[] }>('/api/v1/datasets'),
  listStudies: () => req<{ studies: StudyRecord[] }>('/api/v1/studies'),
  createStudy: (payload: { name: string; field_name: string; asset_type: string; unit_system: UnitMode }) =>
    req<{ study: StudyRecord }>('/api/v1/studies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  createFromDataset: (dataset_id: string, auto_run = true) =>
    req<{ study: StudyRecord; run: RunRecord | null }>('/api/v1/studies/from-dataset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataset_id, auto_run }),
    }),
  getStudy: (id: string) =>
    req<{ study: StudyRecord; runs: RunRecord[]; approvals: ApprovalRecord[] }>(`/api/v1/studies/${id}`),
  deleteStudy: (id: string) => req<{ status: string }>(`/api/v1/studies/${id}`, { method: 'DELETE' }),
  uploadFiles: async (id: string, files: FileList | File[]) => {
    const fileArr = Array.from(files);
    const totalBytes = fileArr.reduce((acc, f) => acc + (f.size || 0), 0);
    const direct = getDirectBackendUrl();
    const proxyUrl = `${API_BASE}/api/v1/studies/${id}/files`;
    const directUrl = direct ? `${direct}/api/v1/studies/${id}/files` : proxyUrl;
    // Prefer same-origin Next.js proxy for <= 4 MB uploads (eliminates cross-origin CORS preflight failures);
    // use direct backend URL for > 4 MB payloads to avoid Vercel's 4.5 MB proxy body limit, with automatic fallback.
    const urls =
      totalBytes <= 4 * 1024 * 1024
        ? proxyUrl === directUrl
          ? [proxyUrl]
          : [proxyUrl, directUrl]
        : proxyUrl === directUrl
          ? [directUrl]
          : [directUrl, proxyUrl];

    let lastErr: unknown = null;
    for (const url of urls) {
      const fd = new FormData();
      fileArr.forEach((f) => fd.append('files', f));
      try {
        const res = await fetch(url, {
          method: 'POST',
          credentials: 'include',
          body: fd,
        });
        if (!res.ok) {
          let msg = `HTTP ${res.status}`;
          try {
            const body = await res.json();
            if (body?.detail) msg = String(body.detail);
          } catch {
            // ignore
          }
          throw new Error(msg);
        }
        return (await res.json()) as { uploaded: StudyFile[]; qc: QCReport; study: StudyRecord };
      } catch (err) {
        lastErr = err;
        // Only retry alternate route on network-level fetch failures (TypeError: Failed to fetch)
        if (!(err instanceof TypeError)) {
          throw err;
        }
      }
    }
    throw new Error(
      `Upload connection interrupted (${lastErr instanceof Error ? lastErr.message : 'network error'}). ` +
        'Ensure the backend is awake/running and retry.'
    );
  },
  updateAssumptions: (id: string, updates: { key: string; value: number; approved: boolean }[]) =>
    req<{ assumptions: AssumptionItem[] }>(`/api/v1/studies/${id}/assumptions`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates }),
    }),
  tweakParameters: (id: string, updates: Record<string, number>) =>
    reqDirect<LiveTweakResponse>(`/api/v1/studies/${id}/tweak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates }),
    }),
  optimizeParameters: (id: string) =>
    reqDirect<LiveTweakResponse>(`/api/v1/studies/${id}/optimize-params`, {
      method: 'POST',
    }),
  resetToOptimum: (id: string) =>
    reqDirect<LiveTweakResponse>(`/api/v1/studies/${id}/reset-optimum`, {
      method: 'POST',
    }),
  startRun: (id: string, workflow = 'full_fdp') =>
    req<{ run: RunRecord }>(`/api/v1/studies/${id}/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workflow }),
    }),
  getGrid: (id: string, variant: 'optimal' | 'base' = 'optimal') =>
    req<GridPayload>(`/api/v1/studies/${id}/grid?variant=${variant}`),

  // Advanced Design Bible Screens
  getCorrelation: (id: string, unit: UnitMode = 'FIELD') =>
    req<CorrelationPayload>(`/api/v1/studies/${id}/correlation?unit_system=${unit}`),
  getNodal: (id: string, unit: UnitMode = 'FIELD', wellName?: string) =>
    req<NodalPayload>(
      `/api/v1/studies/${id}/nodal?unit_system=${unit}${wellName ? `&well_name=${encodeURIComponent(wellName)}` : ''}`
    ),
  calcNodal: (
    id: string,
    payload: {
      well_name?: string;
      p_res_psia: number;
      water_cut_pct: number;
      gor_scf_stb: number;
      skin: number;
      choke_64: number;
      unit_system: UnitMode;
    }
  ) =>
    req<NodalPayload>(`/api/v1/studies/${id}/nodal/calc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  getRigSchedule: (id: string, unit: UnitMode = 'FIELD') =>
    req<RigSchedulePayload>(`/api/v1/studies/${id}/rig-schedule?unit_system=${unit}`),
  getScenarios: (id: string, unit: UnitMode = 'FIELD') =>
    req<ScenariosPayload>(`/api/v1/studies/${id}/scenarios?unit_system=${unit}`),

  // Approvals & Exports
  decideApproval: (approvalId: string, status: 'APPROVED' | 'REJECTED', comment = '') =>
    req<{ approval: ApprovalRecord }>(`/api/v1/approvals/${approvalId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, comment }),
    }),
  exportUrl: (id: string, kind: 'schedule_patch' | 'pdf_brief' | 'csv' | 'manifest') =>
    `${getDirectBackendUrl()}/api/v1/studies/${id}/exports/${kind}`,

  // Autonomous Agent, Persistent Memory & Formal Evals
  getAgentMessages: (id: string) => req<{ messages: PersistedAgentMessage[] }>(`/api/v1/studies/${id}/agent/messages`),
  clearAgentMessages: (id: string) => req<{ status: string }>(`/api/v1/studies/${id}/agent/messages`, { method: 'DELETE' }),
  autostartAgent: (id: string, trigger = 'open') =>
    reqDirect<{ already_started: boolean; reply?: CopilotResponse; messages: PersistedAgentMessage[] }>(
      `/api/v1/studies/${id}/agent/autostart`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trigger }),
      }
    ),
  askCopilot: async (
    id: string,
    question: string,
    history: { role: string; content: string }[] = [],
    view_context?: Record<string, any> | null,
    enable_web = true,
    onProgress?: (stage: string, elapsedSec: number) => void
  ): Promise<CopilotResponse> => {
    const body = JSON.stringify({ question, history, view_context: view_context ?? null, enable_web });
    // Launch async agent job (<50ms) and poll every 2s so long NVIDIA NIM thinking never hits Render's 100s proxy timeout.
    // Polling reads in-memory FastAPI job state only (0 NVIDIA NIM calls).
    let startRes: { job_id: string; status: string; stage?: string } | null = null;
    try {
      startRes = await reqDirect<{ job_id: string; status: string; stage?: string }>(
        `/api/v1/studies/${id}/copilot/start`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        }
      );
    } catch (err) {
      // Seamless fallback to legacy synchronous endpoint if backend hasn't rolled out /copilot/start yet
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('404') || msg.includes('Not Found')) {
        return reqDirect<CopilotResponse>(`/api/v1/studies/${id}/copilot`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        });
      }
      throw err;
    }

    const jobId = startRes.job_id;
    onProgress?.(startRes.stage || 'Thinking deeply with NVIDIA NIM...', 0);

    // Poll up to 6 minutes (180 polls × 2s) — never triggers proxy timeout
    for (let attempt = 0; attempt < 180; attempt++) {
      await new Promise((r) => setTimeout(r, 2000));
      const poll = await reqDirect<{
        job_id: string;
        status: 'RUNNING' | 'COMPLETED' | 'FAILED';
        stage: string;
        elapsed_s: number;
        result: CopilotResponse | null;
        error: string | null;
      }>(`/api/v1/studies/${id}/copilot/jobs/${jobId}`);

      if (poll.status === 'COMPLETED' && poll.result) {
        return poll.result;
      }
      if (poll.status === 'FAILED') {
        throw new Error(poll.error || 'Agent execution failed');
      }
      onProgress?.(poll.stage || 'Thinking deeply with NVIDIA NIM...', poll.elapsed_s ?? (attempt + 1) * 2);
    }
    throw new Error('Agent job timed out after 6 minutes');
  },
  getAIConfig: () => req<AIConfigInfo>('/api/v1/ai/config'),
  updateAIConfig: (payload: { provider: string; base_url: string; model: string; api_key?: string }) =>
    req<AIConfigInfo>('/api/v1/ai/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  testAIConnection: () => req<AITestResult>('/api/v1/ai/test', { method: 'POST' }),
  getEvals: () => req<{ eval_run: EvalRunRecord }>('/api/v1/ai/evals'),
  runEvals: () => req<{ eval_run: EvalRunRecord }>('/api/v1/ai/evals/run', { method: 'POST' }),
  getValidation: (refresh = false) =>
    req<{ validation: { status: string; passed_count: number; total_checks: number; engine_tier: string; note: string; checks: { id: string; name: string; passed: boolean; measured: string; reference: string; error_pct: number; tolerance: string; source: string }[] } }>(
      `/api/v1/validation${refresh ? '?refresh=true' : ''}`
    ),
  runHistoryMatch: (studyId: string, opts?: { n_ensemble?: number; n_assim?: number; seed?: number }) =>
    reqDirect<{ history_match: Record<string, any> }>(`/api/v1/studies/${studyId}/history-match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(opts || { n_ensemble: 14, n_assim: 4, seed: 42 }),
    }),
  runOpmGithub: (studyId: string, caseVariant: 'base' | 'recommended' = 'base') =>
    req<{
      opm_job: {
        run_id: string;
        case_variant?: string;
        status: string;
        repo: string;
        actions_url: string;
        dispatched_at: number;
      };
    }>(`/api/v1/studies/${studyId}/opm-run?case_variant=${caseVariant}`, { method: 'POST' }),
  getOpmStatus: (studyId: string) =>
    req<{
      opm_job: {
        run_id: string;
        case_variant?: string;
        status: string;
        repo?: string;
        actions_url?: string;
        github_run_id?: number;
        error?: string;
        opm_version?: string;
      } | null;
      solver_tier?: string;
      opm_configured: boolean;
    }>(`/api/v1/studies/${studyId}/opm-status`),
  getVectors: (studyId: string, keys?: string[]) =>
    req<{
      study_id: string;
      available_keys: string[];
      cases: Record<
        string,
        {
          label: string;
          tier: string;
          days: number[];
          vectors: Record<string, number[]>;
          units: Record<string, string>;
        }
      >;
    }>(`/api/v1/studies/${studyId}/vectors${keys?.length ? `?keys=${encodeURIComponent(keys.join(','))}` : ''}`),
  getAgentPlan: (studyId: string) =>
    req<{
      study_id: string;
      plan_history: any[];
      artifacts: any[];
      supervisor: any;
      doctor_report: any;
      verification: any;
      tier_agreement_base: any;
      tier_agreement_recommended: any;
    }>(`/api/v1/studies/${studyId}/plan`),
  runDoctor: (studyId: string) =>
    req<{ doctor_report: any; detail?: string }>(`/api/v1/studies/${studyId}/doctor`, { method: 'POST' }),
  downloadFullPdfReport: async (studyId: string, studyName?: string): Promise<void> => {
    const path = `/api/v1/studies/${studyId}/exports/full_report`;
    const direct = getDirectBackendUrl();
    const urls = direct ? [`${direct}${path}`, `${API_BASE}${path}`] : [`${API_BASE}${path}`];
    let lastErr: unknown = null;
    for (const url of urls) {
      try {
        const res = await fetch(url, { credentials: 'include' });
        if (!res.ok) {
          let detail = `HTTP ${res.status}`;
          try {
            const j = await res.json();
            if (j?.detail) detail = String(j.detail);
          } catch {
            // ignore
          }
          throw new Error(detail);
        }
        const blob = await res.blob();
        const safe = (studyName || studyId).replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_|_$/g, '').slice(0, 48) || studyId;
        const objUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = objUrl;
        a.download = `${safe}_PetroFlow_Full_Report.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => window.URL.revokeObjectURL(objUrl), 4000);
        return;
      } catch (err) {
        lastErr = err;
        if (!(err instanceof TypeError)) throw err;
      }
    }
    throw new Error(lastErr instanceof Error ? lastErr.message : 'PDF report download failed');
  },
};

// Unit display converters (backend canonical: sm3, sm3/d, bar, mmusd)
const SM3_TO_BBL = 1 / 0.158987294928;
const BAR_TO_PSI = 14.503773773;

export function fmtRate(sm3d: number | undefined | null, mode: UnitMode): { val: number; unit: string } {
  const v = Number(sm3d ?? 0);
  if (mode === 'FIELD') return { val: Math.round(v * SM3_TO_BBL), unit: 'stb/d' };
  return { val: Math.round(v), unit: 'Sm³/d' };
}

/** Smart compact scalar formatter (K / M / B) for tight KPI tiles */
export function fmtCompactNum(val: number | undefined | null): string {
  const v = Number(val ?? 0);
  if (!Number.isFinite(v)) return '0';
  const sign = v < 0 ? '-' : '';
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e4) return `${sign}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${Math.round(abs).toLocaleString()}`;
}

/** Smart volume formatter: auto-scales stb / Mstb / MMstb / Bstb (FIELD) or Sm³ / kSm³ / MMSm³ / BSm³ (METRIC) */
export function fmtVolumeMM(sm3: number | undefined | null, mode: UnitMode): string {
  const v = Number(sm3 ?? 0);
  if (!Number.isFinite(v) || v === 0) return mode === 'FIELD' ? '0 stb' : '0 Sm³';
  const sign = v < 0 ? '-' : '';
  const abs = Math.abs(v);
  if (mode === 'FIELD') {
    const bbl = abs * SM3_TO_BBL;
    if (bbl >= 1e9) return `${sign}${(bbl / 1e9).toFixed(2)} Bstb`;
    if (bbl >= 1e6) return `${sign}${(bbl / 1e6).toFixed(1)} MMstb`;
    if (bbl >= 1e3) return `${sign}${(bbl / 1e3).toFixed(1)} Mstb`;
    return `${sign}${Math.round(bbl).toLocaleString()} stb`;
  }
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)} BSm³`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(1)} MMSm³`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)} kSm³`;
  return `${sign}${Math.round(abs).toLocaleString()} Sm³`;
}

/** Exact full-precision volume string for tooltips and formula breakdown popovers */
export function fmtExactVolume(sm3: number | undefined | null, mode: UnitMode): string {
  const v = Number(sm3 ?? 0);
  if (!Number.isFinite(v)) return '—';
  if (mode === 'FIELD') {
    const bbl = v * SM3_TO_BBL;
    return `${Math.round(bbl).toLocaleString()} stb (${(bbl / 1e6).toFixed(2)} MMstb)`;
  }
  return `${Math.round(v).toLocaleString()} Sm³ (${(v / 1e6).toFixed(2)} MMSm³)`;
}

/** Smart USD currency formatter from backend $Millions (`mmusd`): auto-scales $K / $M / $B with proper negative sign */
export function fmtCurrencyMM(mmusd: number | undefined | null, signed = false): string {
  if (mmusd == null || !Number.isFinite(Number(mmusd))) return '—';
  const v = Number(mmusd);
  const sign = v < 0 ? '-' : signed && v > 0 ? '+' : '';
  const abs = Math.abs(v);
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(2)}B`;
  if (abs >= 100) return `${sign}$${abs.toFixed(0)}M`;
  if (abs >= 1) return `${sign}$${abs.toFixed(1)}M`;
  if (abs >= 0.001) return `${sign}$${Math.round(abs * 1000).toLocaleString()}K`;
  return '$0';
}

/** Exact USD currency string from $Millions for tooltips and formula popovers */
export function fmtExactCurrencyMM(mmusd: number | undefined | null): string {
  if (mmusd == null || !Number.isFinite(Number(mmusd))) return '—';
  const v = Number(mmusd);
  const sign = v < 0 ? '-' : '';
  const absM = Math.abs(v);
  return `${sign}$${absM.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Million USD`;
}

export function fmtPressure(bar: number | undefined | null, mode: UnitMode): string {
  const v = Number(bar ?? 0);
  if (mode === 'FIELD') return `${Math.round(v * BAR_TO_PSI).toLocaleString()} psia`;
  return `${v.toFixed(1)} bar`;
}

export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
