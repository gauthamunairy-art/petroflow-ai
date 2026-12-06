'use client';

import { create } from 'zustand';
import {
  AgentPopup,
  AgentToolStep,
  api,
  ApprovalRecord,
  ChatWidgetSpec,
  CorrelationPayload,
  CriticVerdict,
  GridPayload,
  NodalPayload,
  PersistedAgentMessage,
  PublicDataset,
  RigSchedulePayload,
  RunLogEntry,
  RunRecord,
  RunStep,
  ScenariosPayload,
  StudyRecord,
  SystemHealth,
  getStudyEventsUrl,
} from '@/lib/v2api';

let _activeEventSource: EventSource | null = null;
let _activePollTimer: ReturnType<typeof setInterval> | null = null;
let _streamingStudyId: string | null = null;
let _lastSseEventAt = 0;

function _appendUniqueLog(existing: RunLogEntry[], incoming?: RunLogEntry | null): RunLogEntry[] {
  if (!incoming || !incoming.message) return existing;
  const last = existing[existing.length - 1];
  if (last && last.ts === incoming.ts && last.message === incoming.message) return existing;
  if (existing.some((e) => e.ts === incoming.ts && e.message === incoming.message)) return existing;
  return [...existing, incoming].slice(-80);
}

export type PFTheme = 'dark' | 'light';
export type AgentMode = 'Auto' | 'Ask first' | 'Manual';
export type ScreenSlug =
  | 'mission'
  | 'data-hub'
  | 'interpret'
  | 'model-3d'
  | 'agent-plan'
  | 'simulate'
  | 'results-3d'
  | 'forecast'
  | 'history-match'
  | 'develop';

export interface ViewContextSnapshot {
  screen: ScreenSlug;
  widget: string;
  selected_wells?: string[];
  selected_scenario?: string;
  active_property?: string;
  summary?: Record<string, string | number | boolean | null>;
}

export interface AgentMessage {
  id: string;
  role: 'agent' | 'user' | 'tool';
  text?: string;
  reasoning_trace?: string;
  thinking_steps?: string[];
  tool_steps?: AgentToolStep[];
  web_sources?: { title: string; url: string }[];
  ui_widgets?: ChatWidgetSpec[];
  security_audit?: {
    status: string;
    prompt_injection_checked: boolean;
    secret_redaction_active: boolean;
    numeric_critic_passed: boolean;
  };
  critic_verdict?: CriticVerdict | null;
  source?: string;
  popup?: AgentPopup | null;
  scenario_delta?: {
    base_npv_mmusd: number;
    scenario_npv_mmusd: number;
    npv_delta_mmusd: number;
    npv_delta_pct: number;
    breakeven_usd_bbl: number | null;
    payback_yr: number | null;
  } | null;
  created_at?: number;
}

const ROUTE_TO_SCREEN: Record<string, string> = {
  workstation: '/workspace/model-3d',
  correlation: '/workspace/interpret',
  nodal: '/workspace/forecast',
  'rig-schedule': '/workspace/develop',
  scenarios: '/workspace/develop',
  analytics: '/workspace/forecast',
  qc: '/workspace/data-hub',
};

function persistedToUiMessage(m: PersistedAgentMessage): AgentMessage {
  const webSources: { title: string; url: string }[] = [];
  const uiWidgets: ChatWidgetSpec[] = [];
  for (const st of m.tool_steps || []) {
    if (st.tool === 'web_search_petroleum' && Array.isArray(st.output?.results)) {
      for (const r of st.output.results) {
        if (r?.url) webSources.push({ title: String(r.title || r.url), url: String(r.url) });
      }
    }
    if (st.tool === 'embed_chat_widget' && st.args?.widget_type) {
      uiWidgets.push({
        type: st.args.widget_type,
        property: st.args.property,
        title: st.args.title,
      });
    }
  }
  return {
    id: m.id,
    role: m.role === 'user' ? 'user' : 'agent',
    text: m.content,
    reasoning_trace: m.reasoning_trace,
    thinking_steps: m.reasoning_trace
      ? m.reasoning_trace
          .split('\n')
          .map((l) => l.replace(/^Step\s+\d+:\s*/i, '').trim())
          .filter(Boolean)
      : [],
    tool_steps: m.tool_steps,
    web_sources: webSources,
    ui_widgets: uiWidgets,
    critic_verdict: m.critic_verdict,
    source: m.source,
    popup: m.popup,
    scenario_delta: m.scenario_delta,
    created_at: m.created_at,
  };
}

interface PFState {
  theme: PFTheme;
  setTheme: (t: PFTheme) => void;
  toggleTheme: () => void;

  unitMode: 'FIELD' | 'METRIC';
  toggleUnitMode: () => void;

  agentMode: AgentMode;
  setAgentMode: (m: AgentMode) => void;
  webSearchEnabled: boolean;
  setWebSearchEnabled: (v: boolean) => void;

  agentCollapsed: boolean;
  setAgentCollapsed: (v: boolean) => void;
  agentExpanded: boolean;
  setAgentExpanded: (v: boolean) => void;
  mobileAgentOpen: boolean;
  setMobileAgentOpen: (v: boolean) => void;

  commandOpen: boolean;
  setCommandOpen: (v: boolean) => void;

  newStudyModalOpen: boolean;
  setNewStudyModalOpen: (v: boolean) => void;

  aiSettingsOpen: boolean;
  setAiSettingsOpen: (v: boolean) => void;

  // Source Values & Live Parameter Tweak Drawer
  tweakDrawerOpen: boolean;
  tweakDrawerTitle: string;
  tweakDrawerFocusGroup: 'all' | 'pressure' | 'fluid' | 'rock' | 'economics';
  tweakBusy: boolean;
  openTweakDrawer: (title?: string, group?: 'all' | 'pressure' | 'fluid' | 'rock' | 'economics') => void;
  closeTweakDrawer: () => void;
  tweakParameters: (updates: Record<string, number>) => Promise<void>;
  optimizeParameters: () => Promise<void>;
  resetToOptimum: () => Promise<void>;

  // Live backend synchronization state
  backendOnline: boolean;
  bootstrapped: boolean;
  loadingStudy: boolean;
  systemHealth: SystemHealth | null;
  publicDatasets: PublicDataset[];
  liveStudies: StudyRecord[];

  activeStudyId: string;
  activeStudyName: string;
  activeFieldName: string;
  activeStudy: StudyRecord | null;
  activeRuns: RunRecord[];
  activeApprovals: ApprovalRecord[];
  activeGrid: GridPayload | null;
  activeCorrelation: CorrelationPayload | null;
  activeScenarios: ScenariosPayload | null;
  activeRigSchedule: RigSchedulePayload | null;
  activeNodal: NodalPayload | null;

  bootstrapBackend: () => Promise<void>;
  refreshActiveStudy: (studyId?: string) => Promise<void>;
  selectStudy: (studyId: string, skipAutostart?: boolean) => Promise<void>;
  setActiveStudy: (id: string, name: string, field: string) => void;
  loadLiveStudies: () => Promise<void>;
  deleteStudyById: (id: string) => Promise<void>;
  launchActiveSimulation: (workflow?: string) => Promise<void>;

  // Live SSE Autonomous Pipeline Decision Trail
  liveRunActive: boolean;
  liveRunStudyId: string | null;
  liveRunStatus: string;
  liveRunProgress: number;
  liveRunSteps: RunStep[];
  liveRunLogs: RunLogEntry[];
  connectStudyStream: (studyId: string) => void;
  disconnectStudyStream: () => void;

  // Cross-filtering & UI interaction
  selectedWells: string[];
  toggleWell: (wellId: string) => void;
  clearWells: () => void;

  selectedScenario: string;
  setSelectedScenario: (sc: string) => void;

  droppedCandidates: string[];
  toggleDropCandidate: (well: string) => void;

  // Live screen/chart/table/3D context sent to the Agent
  activeViewContext: ViewContextSnapshot | null;
  setActiveViewContext: (ctx: ViewContextSnapshot | null) => void;

  // Interactive Agent Popup (missing files / engineering decision / FDP approval)
  activePopup: AgentPopup | null;
  setActivePopup: (p: AgentPopup | null) => void;
  pendingRoute: string | null;
  clearPendingRoute: () => void;

  // Legacy Kestrel fallback decision state (only when backend offline)
  f2Decision: 'pending' | 'applied-0.05' | 'keep-sealed' | 'upload-revised';
  decisionModalOpen: boolean;
  setDecisionModalOpen: (v: boolean) => void;
  applyF2Decision: (choice: 'applied-0.05' | 'keep-sealed' | 'upload-revised') => void;

  // Persistent study agent memory
  messages: AgentMessage[];
  sending: boolean;
  sendingStage: string;
  sendMessage: (screen: ScreenSlug, prompt: string, overrideContext?: ViewContextSnapshot) => Promise<void>;
  clearMemory: () => Promise<void>;
  triggerAutostart: (studyId: string, trigger?: string) => Promise<void>;
}

const OFFLINE_WELCOME: AgentMessage[] = [
  {
    id: 'offline-1',
    role: 'agent',
    text: 'PetroFlow AI is currently running in offline demo mode (FastAPI backend not detected on port 8000). Start the backend server (`python run_server.py`) to connect real 3D TPFA-IMPES simulation, Equinor Volve / SPE9 / SPE1 / Norne datasets, persistent SQLite memory, live web search, and NVIDIA NIM reasoning.',
    thinking_steps: [
      'Checked /api/v1/system/health on local FastAPI gateway',
      'Falling back to deterministic Kestrel synthetic preview until backend is reachable',
    ],
    source: 'offline_fallback',
  },
];

export const usePFStore = create<PFState>((set, get) => ({
  theme: 'dark',
  setTheme: (theme) => set({ theme }),
  toggleTheme: () => set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' })),

  unitMode: 'FIELD',
  toggleUnitMode: () => {
    set((s) => ({ unitMode: s.unitMode === 'FIELD' ? 'METRIC' : 'FIELD' }));
    const id = get().activeStudyId;
    if (id && id !== 'kestrel-demo') {
      get().refreshActiveStudy(id);
    }
  },

  agentMode: 'Auto',
  setAgentMode: (agentMode) => set({ agentMode }),
  webSearchEnabled: true,
  setWebSearchEnabled: (webSearchEnabled) => set({ webSearchEnabled }),

  agentCollapsed: false,
  setAgentCollapsed: (agentCollapsed) => set({ agentCollapsed }),
  agentExpanded: false,
  setAgentExpanded: (agentExpanded) => set({ agentExpanded, agentCollapsed: false }),
  mobileAgentOpen: false,
  setMobileAgentOpen: (mobileAgentOpen) => set({ mobileAgentOpen }),

  commandOpen: false,
  setCommandOpen: (commandOpen) => set({ commandOpen }),

  newStudyModalOpen: false,
  setNewStudyModalOpen: (newStudyModalOpen) => set({ newStudyModalOpen }),

  aiSettingsOpen: false,
  setAiSettingsOpen: (aiSettingsOpen) => set({ aiSettingsOpen }),

  tweakDrawerOpen: false,
  tweakDrawerTitle: 'Reservoir & Production Parameters',
  tweakDrawerFocusGroup: 'all',
  tweakBusy: false,
  openTweakDrawer: (title, group) =>
    set({
      tweakDrawerOpen: true,
      tweakDrawerTitle: title || 'Reservoir & Production Parameters',
      tweakDrawerFocusGroup: group || 'all',
    }),
  closeTweakDrawer: () => set({ tweakDrawerOpen: false }),

  tweakParameters: async (updates) => {
    const id = get().activeStudyId;
    if (!id || id === 'kestrel-demo' || !get().backendOnline) return;
    set({ tweakBusy: true });
    try {
      const res = await api.tweakParameters(id, updates);
      set({
        activeStudy: res.study,
        activeGrid: res.grid,
      });
      // Refresh secondary derived screens in background so Develop/Forecast/Nodal stay 100% synced
      const unit = get().unitMode;
      Promise.all([
        api.getScenarios(id, unit).catch(() => null),
        api.getRigSchedule(id, unit).catch(() => null),
        api.getNodal(id, unit).catch(() => null),
      ]).then(([sc, rig, nod]) => {
        if (get().activeStudyId === id) {
          set({
            activeScenarios: sc ?? get().activeScenarios,
            activeRigSchedule: rig ?? get().activeRigSchedule,
            activeNodal: nod ?? get().activeNodal,
          });
        }
      });
    } finally {
      set({ tweakBusy: false });
    }
  },

  optimizeParameters: async () => {
    const id = get().activeStudyId;
    if (!id || id === 'kestrel-demo' || !get().backendOnline) return;
    set({ tweakBusy: true });
    try {
      const res = await api.optimizeParameters(id);
      set({
        activeStudy: res.study,
        activeGrid: res.grid,
      });
      const unit = get().unitMode;
      Promise.all([
        api.getScenarios(id, unit).catch(() => null),
        api.getRigSchedule(id, unit).catch(() => null),
        api.getNodal(id, unit).catch(() => null),
      ]).then(([sc, rig, nod]) => {
        if (get().activeStudyId === id) {
          set({
            activeScenarios: sc ?? get().activeScenarios,
            activeRigSchedule: rig ?? get().activeRigSchedule,
            activeNodal: nod ?? get().activeNodal,
          });
        }
      });
    } finally {
      set({ tweakBusy: false });
    }
  },

  resetToOptimum: async () => {
    const id = get().activeStudyId;
    if (!id || id === 'kestrel-demo' || !get().backendOnline) return;
    set({ tweakBusy: true });
    try {
      const res = await api.resetToOptimum(id);
      set({
        activeStudy: res.study,
        activeGrid: res.grid,
      });
      const unit = get().unitMode;
      Promise.all([
        api.getScenarios(id, unit).catch(() => null),
        api.getRigSchedule(id, unit).catch(() => null),
        api.getNodal(id, unit).catch(() => null),
      ]).then(([sc, rig, nod]) => {
        if (get().activeStudyId === id) {
          set({
            activeScenarios: sc ?? get().activeScenarios,
            activeRigSchedule: rig ?? get().activeRigSchedule,
            activeNodal: nod ?? get().activeNodal,
          });
        }
      });
    } finally {
      set({ tweakBusy: false });
    }
  },

  backendOnline: false,
  bootstrapped: false,
  loadingStudy: false,
  systemHealth: null,
  publicDatasets: [],
  liveStudies: [],

  activeStudyId: 'kestrel-demo',
  activeStudyName: 'Loading Study...',
  activeFieldName: 'PetroFlow Workspace',
  activeStudy: null,
  activeRuns: [],
  activeApprovals: [],
  activeGrid: null,
  activeCorrelation: null,
  activeScenarios: null,
  activeRigSchedule: null,
  activeNodal: null,

  liveRunActive: false,
  liveRunStudyId: null,
  liveRunStatus: 'IDLE',
  liveRunProgress: 0,
  liveRunSteps: [],
  liveRunLogs: [],

  disconnectStudyStream: () => {
    if (_activeEventSource) {
      try {
        _activeEventSource.close();
      } catch {
        // ignore
      }
      _activeEventSource = null;
    }
    if (_activePollTimer) {
      clearInterval(_activePollTimer);
      _activePollTimer = null;
    }
    _streamingStudyId = null;
  },

  connectStudyStream: (studyId: string) => {
    if (typeof window === 'undefined' || !studyId || studyId === 'kestrel-demo') return;
    if (_streamingStudyId === studyId && _activeEventSource && _activeEventSource.readyState !== EventSource.CLOSED) {
      return;
    }
    get().disconnectStudyStream();
    _streamingStudyId = studyId;
    _lastSseEventAt = Date.now();

    const latestExisting = get().activeRuns[0];
    if (latestExisting && latestExisting.study_id === studyId) {
      set({
        liveRunStudyId: studyId,
        liveRunStatus: latestExisting.status || 'RUNNING',
        liveRunProgress: Number(latestExisting.progress || 0),
        liveRunSteps: latestExisting.steps || [],
        liveRunLogs: latestExisting.logs || [],
        liveRunActive: latestExisting.status === 'RUNNING',
      });
    } else {
      set({ liveRunStudyId: studyId });
    }

    const finishStream = (finalStatus: string) => {
      get().disconnectStudyStream();
      set({
        liveRunActive: false,
        liveRunStatus: finalStatus,
        liveRunProgress: finalStatus === 'COMPLETED' ? 1 : get().liveRunProgress,
      });
      if (get().activeStudyId === studyId) {
        get()
          .refreshActiveStudy(studyId)
          .then(() => get().loadLiveStudies())
          .then(async () => {
            // Pull the freshly persisted post-run Autonomous Decision Memo into the Agent chat window
            try {
              const msgRes = await api.getAgentMessages(studyId);
              const msgs = (msgRes.messages || []).map(persistedToUiMessage);
              if (get().activeStudyId === studyId && msgs.length > 0) {
                set({ messages: msgs });
              }
            } catch {
              // ignore transient message reload failure
            }
          });
      }
    };

    try {
      const es = new EventSource(getStudyEventsUrl(studyId), { withCredentials: true });
      _activeEventSource = es;

      es.addEventListener('snapshot', (ev: MessageEvent) => {
        _lastSseEventAt = Date.now();
        try {
          const payload = JSON.parse(ev.data);
          const run: RunRecord | undefined = payload?.run;
          if (!run) return;
          const isRunning = run.status === 'RUNNING';
          set({
            liveRunStudyId: studyId,
            liveRunActive: isRunning,
            liveRunStatus: run.status,
            liveRunProgress: Number(run.progress ?? (isRunning ? 0.05 : 1)),
            liveRunSteps: run.steps || [],
            liveRunLogs: run.logs || [],
          });
          if (!isRunning) {
            get().disconnectStudyStream();
          }
        } catch {
          // ignore malformed SSE JSON
        }
      });

      es.addEventListener('run_update', (ev: MessageEvent) => {
        _lastSseEventAt = Date.now();
        try {
          const payload = JSON.parse(ev.data);
          set((s) => ({
            liveRunStudyId: studyId,
            liveRunActive: true,
            liveRunStatus: payload.status || 'RUNNING',
            liveRunProgress: typeof payload.progress === 'number' ? payload.progress : s.liveRunProgress,
            liveRunSteps: Array.isArray(payload.steps) ? payload.steps : s.liveRunSteps,
            liveRunLogs: _appendUniqueLog(s.liveRunLogs, payload.log),
          }));
        } catch {
          // ignore
        }
      });

      es.addEventListener('run_complete', (ev: MessageEvent) => {
        _lastSseEventAt = Date.now();
        try {
          const payload = JSON.parse(ev.data);
          set((s) => ({
            liveRunStudyId: studyId,
            liveRunSteps: Array.isArray(payload.steps) ? payload.steps : s.liveRunSteps,
            liveRunLogs: _appendUniqueLog(s.liveRunLogs, payload.log),
          }));
        } catch {
          // ignore
        }
        finishStream('COMPLETED');
      });

      es.addEventListener('run_failed', (ev: MessageEvent) => {
        _lastSseEventAt = Date.now();
        try {
          const payload = JSON.parse(ev.data);
          set((s) => ({
            liveRunStudyId: studyId,
            liveRunLogs: _appendUniqueLog(
              s.liveRunLogs,
              payload.log || {
                ts: new Date().toTimeString().slice(0, 8),
                level: 'ERROR',
                stage: 'FAILED',
                message: payload.error || 'Workflow failed',
              }
            ),
          }));
        } catch {
          // ignore
        }
        finishStream('FAILED');
      });
    } catch {
      // Fallback poller below handles environments where EventSource fails
    }

    // Resilient poll fallback in case reverse proxy buffers SSE chunks
    let pollTicks = 0;
    _activePollTimer = setInterval(async () => {
      pollTicks += 1;
      if (_streamingStudyId !== studyId || pollTicks > 120) {
        get().disconnectStudyStream();
        return;
      }
      if (Date.now() - _lastSseEventAt < 2800 && get().liveRunLogs.length > 0) return;
      try {
        const detail = await api.getStudy(studyId);
        const latest = (detail.runs || [])[0];
        if (!latest) return;
        const isRunning = latest.status === 'RUNNING';
        set({
          liveRunStudyId: studyId,
          liveRunActive: isRunning,
          liveRunStatus: latest.status,
          liveRunProgress: Number(latest.progress ?? (isRunning ? 0.1 : 1)),
          liveRunSteps: latest.steps || [],
          liveRunLogs: latest.logs || [],
        });
        if (latest.status === 'COMPLETED' || latest.status === 'FAILED') {
          finishStream(latest.status);
        }
      } catch {
        // ignore transient poll errors
      }
    }, 2500);
  },

  bootstrapBackend: async () => {
    if (get().bootstrapped) return;
    set({ bootstrapped: true });
    try {
      const [health, dsRes, stRes] = await Promise.all([
        api.health(),
        api.datasets().catch(() => ({ datasets: [] })),
        api.listStudies(),
      ]);
      const studies = stRes.studies || [];
      set({
        backendOnline: true,
        systemHealth: health,
        publicDatasets: dsRes.datasets || [],
        liveStudies: studies,
      });

      // Pick persisted study from localStorage or best completed study
      let preferredId: string | null = null;
      try {
        preferredId = window.localStorage.getItem('petroflow-active-study');
      } catch {
        // ignore
      }
      const match =
        studies.find((s) => s.id === preferredId) ||
        studies.find((s) => s.status === 'COMPLETED' && (s.summary?.active_cells ?? 0) > 0) ||
        studies.find((s) => s.status === 'COMPLETED') ||
        studies[0];

      if (match) {
        await get().selectStudy(match.id);
      } else {
        set({ messages: OFFLINE_WELCOME });
      }
    } catch {
      set({ backendOnline: false, messages: OFFLINE_WELCOME });
    }
  },

  loadLiveStudies: async () => {
    try {
      const [stRes, dsRes] = await Promise.all([
        api.listStudies(),
        api.datasets().catch(() => ({ datasets: get().publicDatasets })),
      ]);
      set({
        backendOnline: true,
        liveStudies: stRes.studies || [],
        publicDatasets: dsRes.datasets || [],
      });
    } catch {
      set({ backendOnline: false });
    }
  },

  setActiveStudy: (id, name, field) => {
    set({ activeStudyId: id, activeStudyName: name, activeFieldName: field });
    if (id !== 'kestrel-demo') {
      get().selectStudy(id);
    } else {
      set({
        activeStudy: null,
        activeGrid: null,
        activeRuns: [],
        activeCorrelation: null,
        activeScenarios: null,
        activeRigSchedule: null,
        activeNodal: null,
      });
    }
  },

  selectStudy: async (studyId: string, skipAutostart = false) => {
    if (_streamingStudyId && _streamingStudyId !== studyId) {
      get().disconnectStudyStream();
    }
    try {
      window.localStorage.setItem('petroflow-active-study', studyId);
    } catch {
      // ignore
    }
    await get().refreshActiveStudy(studyId);
    // Load persisted SQLite memory for this study (or autostart if empty)
    try {
      const msgRes = await api.getAgentMessages(studyId);
      const msgs = (msgRes.messages || []).map(persistedToUiMessage);
      if (msgs.length > 0) {
        set({ messages: msgs });
      } else if (!skipAutostart) {
        await get().triggerAutostart(studyId, 'open');
      } else {
        set({ messages: [] });
      }
    } catch {
      // keep existing messages
    }
  },

  refreshActiveStudy: async (overrideId?: string) => {
    const id = overrideId || get().activeStudyId;
    if (!id || id === 'kestrel-demo') return;
    set({ loadingStudy: true });
    const unit = get().unitMode;
    try {
      const detail = await api.getStudy(id);
      const st = detail.study;
      const latestRun = (detail.runs || [])[0];
      const latestIsRunning = latestRun?.status === 'RUNNING' || st.status === 'RUNNING';
      const syncLiveFromSnapshot =
        get().liveRunStudyId !== st.id || !get().liveRunActive || !latestIsRunning;
      set({
        backendOnline: true,
        activeStudyId: st.id,
        activeStudyName: st.name,
        activeFieldName: st.field_name || st.name,
        activeStudy: st,
        activeRuns: detail.runs || [],
        activeApprovals: detail.approvals || [],
        ...(syncLiveFromSnapshot
          ? {
              liveRunStudyId: st.id,
              liveRunActive: Boolean(latestIsRunning),
              liveRunStatus: latestRun?.status || (st.status === 'RUNNING' ? 'RUNNING' : 'IDLE'),
              liveRunProgress: Number(latestRun?.progress ?? (st.status === 'COMPLETED' ? 1 : 0)),
              liveRunSteps: latestRun?.steps || [],
              liveRunLogs: latestRun?.logs || [],
            }
          : {}),
      });
      if (latestIsRunning) {
        get().connectStudyStream(st.id);
      }

      // Fetch rich engineering artifacts in parallel (ignore 404 when study hasn't simulated yet)
      const [grid, corr, scen, rig, nodal] = await Promise.all([
        api.getGrid(id, 'optimal').catch(() => api.getGrid(id, 'base').catch(() => null)),
        api.getCorrelation(id, unit).catch(() => null),
        api.getScenarios(id, unit).catch(() => null),
        api.getRigSchedule(id, unit).catch(() => null),
        api.getNodal(id, unit).catch(() => null),
      ]);
      set({
        activeGrid: grid,
        activeCorrelation: corr,
        activeScenarios: scen,
        activeRigSchedule: rig,
        activeNodal: nodal,
        loadingStudy: false,
      });
    } catch {
      set({ loadingStudy: false });
    }
  },

  deleteStudyById: async (id: string) => {
    await api.deleteStudy(id);
    await get().loadLiveStudies();
    const remaining = get().liveStudies;
    if (get().activeStudyId === id) {
      if (remaining[0]) {
        await get().selectStudy(remaining[0].id);
      } else {
        set({ activeStudyId: 'kestrel-demo', activeStudy: null, activeGrid: null, messages: OFFLINE_WELCOME });
      }
    }
  },

  launchActiveSimulation: async (workflow = 'full_fdp') => {
    const id = get().activeStudyId;
    if (!id || id === 'kestrel-demo') return;
    const nowTs = new Date().toTimeString().slice(0, 8);
    set({
      liveRunStudyId: id,
      liveRunActive: true,
      liveRunStatus: 'RUNNING',
      liveRunProgress: 0.02,
      liveRunLogs: [
        {
          ts: nowTs,
          level: 'INFO',
          stage: 'LAUNCH',
          message: `Launching autonomous ${workflow} pipeline — streaming live decisions...`,
        },
      ],
      agentCollapsed: false,
    });
    const started = await api.startRun(id, workflow);
    if (started?.run) {
      set((s) => ({
        activeRuns: [started.run, ...s.activeRuns.filter((r) => r.id !== started.run.id)],
        liveRunSteps: started.run.steps || s.liveRunSteps,
      }));
    }
    get().connectStudyStream(id);
  },

  selectedWells: [],
  toggleWell: (wellId) =>
    set((s) => ({
      selectedWells: s.selectedWells.includes(wellId)
        ? s.selectedWells.filter((w) => w !== wellId)
        : [...s.selectedWells, wellId],
    })),
  clearWells: () => set({ selectedWells: [] }),

  selectedScenario: 'Base waterflood v3',
  setSelectedScenario: (selectedScenario) => set({ selectedScenario }),

  droppedCandidates: [],
  toggleDropCandidate: (well) =>
    set((s) => ({
      droppedCandidates: s.droppedCandidates.includes(well)
        ? s.droppedCandidates.filter((w) => w !== well)
        : [...s.droppedCandidates, well],
    })),

  activeViewContext: null,
  setActiveViewContext: (activeViewContext) => set({ activeViewContext }),

  activePopup: null,
  setActivePopup: (activePopup) => set({ activePopup }),
  pendingRoute: null,
  clearPendingRoute: () => set({ pendingRoute: null }),

  f2Decision: 'pending',
  decisionModalOpen: false,
  setDecisionModalOpen: (decisionModalOpen) => set({ decisionModalOpen }),
  applyF2Decision: (choice) => {
    set({ f2Decision: choice, decisionModalOpen: false });
  },

  messages: [],
  sending: false,
  sendingStage: '',

  triggerAutostart: async (studyId: string, trigger = 'open') => {
    set({
      sending: true,
      sendingStage:
        trigger === 'upload'
          ? 'Auditing uploaded files, checking INCLUDE dependencies & preparing engineering brief...'
          : 'Inspecting study QC, 3D model state & simulation summary...',
    });
    try {
      const res = await api.autostartAgent(studyId, trigger);
      const msgs = (res.messages || []).map(persistedToUiMessage);
      set({
        messages: msgs,
        sending: false,
        sendingStage: '',
        activePopup: res.reply?.popup || null,
      });
      if (res.reply?.refresh_study) {
        await get().refreshActiveStudy(studyId);
      }
    } catch {
      set({ sending: false, sendingStage: '' });
    }
  },

  clearMemory: async () => {
    const id = get().activeStudyId;
    if (id && id !== 'kestrel-demo') {
      try {
        await api.clearAgentMessages(id);
      } catch {
        // ignore
      }
    }
    set({ messages: [] });
  },

  sendMessage: async (screen, prompt, overrideContext) => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    const userMsg: AgentMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
      created_at: Date.now() / 1000,
    };
    set((s) => ({
      sending: true,
      sendingStage: 'Starting PetroFlow Agent...',
      agentCollapsed: false,
      mobileAgentOpen: true,
      messages: [...s.messages, userMsg],
    }));

    const activeId = get().activeStudyId;
    const vc: ViewContextSnapshot = overrideContext ||
      get().activeViewContext || {
        screen,
        widget: `${screen}_view`,
        selected_wells: get().selectedWells,
        selected_scenario: get().selectedScenario,
      };

    if (activeId && activeId !== 'kestrel-demo' && get().backendOnline) {
      try {
        const res = await api.askCopilot(
          activeId,
          trimmed,
          [],
          vc,
          get().webSearchEnabled,
          (stage, elapsed) => {
            set({ sendingStage: elapsed > 0 ? `${stage} (${Math.round(elapsed)}s)` : stage });
          }
        );
        const agentMsg: AgentMessage = {
          id: `a-${Date.now()}`,
          role: 'agent',
          text: res.answer,
          reasoning_trace: res.reasoning_trace,
          thinking_steps:
            res.thinking_steps && res.thinking_steps.length > 0
              ? res.thinking_steps
              : res.reasoning_trace
              ? res.reasoning_trace
                  .split('\n')
                  .map((l) => l.replace(/^Step\s+\d+:\s*/i, '').trim())
                  .filter(Boolean)
              : [],
          tool_steps: res.tool_steps,
          web_sources: res.web_sources,
          ui_widgets: res.ui_widgets,
          security_audit: res.security_audit,
          critic_verdict: res.critic_verdict,
          source: res.source,
          popup: res.popup,
          scenario_delta: res.scenario_delta,
          created_at: Date.now() / 1000,
        };
        const nextRoute = res.navigate_route ? ROUTE_TO_SCREEN[res.navigate_route] || null : null;
        set((s) => ({
          sending: false,
          sendingStage: '',
          messages: [...s.messages, agentMsg],
          activePopup: res.popup || s.activePopup,
          pendingRoute: nextRoute,
        }));
        if (res.refresh_study) {
          await get().refreshActiveStudy(activeId);
          await get().loadLiveStudies();
        }
        return;
      } catch (err) {
        const errMsg: AgentMessage = {
          id: `err-${Date.now()}`,
          role: 'agent',
          text: `Agent request failed: ${err instanceof Error ? err.message : 'Backend error'}. Verify the backend service is awake and reachable.`,
          source: 'error',
        };
        set((s) => ({ sending: false, sendingStage: '', messages: [...s.messages, errMsg] }));
        return;
      }
    }

    // Offline fallback only when backend is truly unreachable
    await new Promise((r) => setTimeout(r, 200));
    const fallback: AgentMessage = {
      id: `off-${Date.now()}`,
      role: 'agent',
      text: `Backend is offline, so I cannot run live Python physics tools or query NVIDIA NIM right now. Start the FastAPI backend (\`cd backend; python run_server.py\`) and click any real study (Volve, SPE9, SPE1, Norne, or your uploaded files) for full tool-backed simulation, web search, and persistent memory.`,
      thinking_steps: ['Backend health probe failed on 127.0.0.1:8000', 'Returned transparent offline notice without fabricating numbers'],
      source: 'offline_fallback',
    };
    set((s) => ({ sending: false, messages: [...s.messages, fallback] }));
  },
}));
