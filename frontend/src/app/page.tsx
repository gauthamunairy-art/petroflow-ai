"use client"

import dynamic from "next/dynamic"
import {
  AlertTriangle,
  BarChart3,
  Box,
  Check,
  CircleStop,
  Clock3,
  Database,
  FileArchive,
  Gauge,
  Layers3,
  LoaderCircle,
  Server,
  ShieldCheck,
  Telescope,
  TrendingUp,
  Upload,
  Waves,
  X,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import {
  cancelRun,
  createStudy,
  getEconomics,
  getGridMeta,
  getStudy,
  getTimeseries,
  getWells,
  readyz,
  submitGaps,
  subscribeToStudyEvents,
  type DoERun,
  type EconomicsResult,
  type GridMeta,
  type Readiness,
  type StudyState,
  type StudyStatus,
  type TimeseriesResult,
  type WellSummary,
} from "@/lib/api"
import { cn, fmt, fmtCompact, fmtDuration, fmtPct } from "@/lib/utils"

// ── Lazy-load heavy canvas components ────────────────────────────────────────
const ProductionChart  = dynamic(() => import("@/components/ProductionChart"),  { ssr: false })
const GridViewport     = dynamic(() => import("@/components/GridViewport"),      { ssr: false })

// ── Constants ─────────────────────────────────────────────────────────────────
const TERMINAL = new Set<StudyStatus>([
  "COMPLETED", "BLOCKED", "FAILED", "CANCELLED",
])

type WorkspaceId = "model" | "surveillance" | "simulation" | "development" | "economics"

const WORKSPACES: Array<{ id: WorkspaceId; label: string; icon: typeof Box }> = [
  { id: "model",        label: "Model",        icon: Layers3   },
  { id: "surveillance", label: "Surveillance",  icon: Telescope },
  { id: "simulation",   label: "Simulation",    icon: Server    },
  { id: "development",  label: "Development",   icon: TrendingUp},
  { id: "economics",    label: "Economics",     icon: BarChart3 },
]

const WORKFLOW: Array<{ key: StudyStatus; label: string; sub: string }> = [
  { key: "INTAKE",           label: "Secure intake",    sub: "Upload and sandbox files"      },
  { key: "AUDIT",            label: "Deck audit",       sub: "QC includes and keywords"      },
  { key: "DOE_SAMPLING",     label: "OPM execution",    sub: "Full-physics base run"         },
  { key: "PHYSICS_VALIDATION", label: "Validation",    sub: "Mass balance and gates"        },
  { key: "REPORTING",        label: "Decision pack",    sub: "Report and exports"            },
  { key: "COMPLETED",        label: "Engineer review",  sub: "Approved by engineer"          },
]

// ── Utility helpers ───────────────────────────────────────────────────────────
function statusTone(status: StudyStatus | undefined): string {
  if (status === "COMPLETED")                     return "success"
  if (status === "BLOCKED" || status === "AWAITING_GAPS") return "warning"
  if (status === "FAILED"  || status === "CANCELLED")     return "danger"
  if (status && !TERMINAL.has(status))            return "active"
  return "neutral"
}

function runTone(run: DoERun | undefined): string {
  if (!run) return "neutral"
  switch (run.status) {
    case "succeeded": return "success"
    case "timeout":   return "warning"
    default:          return "danger"
  }
}

// ── Main component ────────────────────────────────────────────────────────────
export default function Workbench(): React.ReactElement {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const gapInputRef  = useRef<HTMLInputElement>(null)

  const [study,       setStudy]       = useState<StudyState | null>(null)
  const [readiness,   setReadiness]   = useState<Readiness | null>(null)
  const [workspace,   setWorkspace]   = useState<WorkspaceId>("model")
  const [uploading,   setUploading]   = useState(false)
  const [connected,   setConnected]   = useState(false)
  const [dragging,    setDragging]    = useState(false)
  const [error,       setError]       = useState<string | null>(null)
  const [timeseries,  setTimeseries]  = useState<TimeseriesResult | null>(null)
  const [wells,       setWells]       = useState<WellSummary[] | null>(null)
  const [economics,   setEconomics]   = useState<EconomicsResult | null>(null)
  const [gridMeta,    setGridMeta]    = useState<GridMeta | null>(null)

  // Poll readiness every 15 s
  useEffect(() => {
    void readyz().then(setReadiness)
    const id = window.setInterval(() => void readyz().then(setReadiness), 15_000)
    return () => window.clearInterval(id)
  }, [])

  const refresh = useCallback(async (studyId: string) => {
    try { setStudy(await getStudy(studyId)) } catch { /* polling continues */ }
  }, [])

  // SSE + 3 s polling while study is running
  useEffect(() => {
    if (!study?.study_id || TERMINAL.has(study.status)) return
    const unsub   = subscribeToStudyEvents(study.study_id, setStudy, setConnected)
    const polling = window.setInterval(() => void refresh(study.study_id), 3_000)
    return () => { unsub(); window.clearInterval(polling) }
  }, [study?.study_id, study?.status, refresh])

  // Load extra data when study is COMPLETED
  useEffect(() => {
    if (!study?.study_id || study.status !== "COMPLETED") return
    const id = study.study_id
    void getTimeseries(id).then(setTimeseries)
    void getWells(id).then(setWells)
    void getEconomics(id).then(setEconomics)
    void getGridMeta(id).then(setGridMeta)
  }, [study?.study_id, study?.status])

  const handleFile = useCallback(async (file: File | undefined) => {
    if (!file) return
    const name = file.name.toUpperCase()
    if (!name.endsWith(".ZIP") && !name.endsWith(".DATA")) {
      setError("Upload a .zip deck package or a .DATA main file.")
      return
    }
    setUploading(true); setError(null)
    try {
      const created = await createStudy(file)
      await refresh(created.study_id)
      setWorkspace("model")
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.")
    } finally {
      setUploading(false)
    }
  }, [refresh])

  const handleGaps = useCallback(async (files: FileList | null) => {
    if (!files || !study?.study_id) return
    try {
      await submitGaps(study.study_id, Array.from(files))
      await refresh(study.study_id)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gap upload failed.")
    }
  }, [study?.study_id, refresh])

  const baseRun = study?.doe_runs?.[0]

  const metricCards = useMemo(() => [
    {
      label: "Final oil rate",
      value: fmt(baseRun?.final_oil_rate),
      unit:  baseRun?.units?.["final_oil_rate"] ?? "stb/d",
      tone:  "oil",
      icon:  Waves,
    },
    {
      label: "Cumulative oil",
      value: fmtCompact(baseRun?.cumulative_oil),
      unit:  baseRun?.units?.["cumulative_oil"] ?? "stb",
      tone:  "oil",
      icon:  Database,
    },
    {
      label: "Final water cut",
      value: fmtPct(baseRun?.final_water_cut),
      unit:  "",
      tone:  "water",
      icon:  Gauge,
    },
    {
      label: "Sim wall time",
      value: fmtDuration(baseRun?.runtime_seconds),
      unit:  "",
      tone:  "pressure",
      icon:  Clock3,
    },
  ], [baseRun])

  return (
    <div className="app-shell">
      {/* ── Command bar ── */}
      <header className="command-bar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <Layers3 size={18} strokeWidth={1.8} />
          </div>
          <div>
            <div className="brand-name">PetroFlow AI</div>
            <div className="brand-sub">OPM reservoir workstation</div>
          </div>
        </div>

        <div className="bar-centre" role="status" aria-live="polite">
          {study && (
            <span className={cn("badge", statusTone(study.status))}>
              {study.status.replaceAll("_", " ")}
            </span>
          )}
          {!TERMINAL.has(study?.status ?? "COMPLETED") && study && (
            <span className={cn("badge", connected ? "success" : "neutral")}>
              {connected ? "Live" : "Polling"}
            </span>
          )}
        </div>

        <div className="bar-actions">
          <span
            className={cn("badge", readiness?.opm_flow_available ? "success" : "warning")}
            data-tip={readiness?.opm_flow_available ? "OPM Flow ready" : "OPM Flow unavailable — install backend[sim] on Linux"}
          >
            <Server size={12} />
            {readiness?.opm_flow_available ? "OPM ready" : "OPM unavailable"}
          </span>
          <button
            className="btn-primary"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            aria-label="Upload a new deck and start a study"
          >
            {uploading
              ? <LoaderCircle size={14} className="spin" aria-hidden="true" />
              : <Upload size={14} aria-hidden="true" />}
            New study
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".zip,.DATA,.data"
          hidden
          aria-label="Deck file input"
          onChange={(e) => { void handleFile(e.target.files?.[0]); e.target.value = "" }}
        />
        <input
          ref={gapInputRef}
          type="file"
          multiple
          hidden
          aria-label="Gap file input"
          onChange={(e) => { void handleGaps(e.target.files); e.target.value = "" }}
        />
      </header>

      {/* ── Workspace nav ── */}
      <nav className="workspace-nav" aria-label="Workspace tabs">
        {WORKSPACES.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            aria-selected={workspace === id}
            className={cn("nav-tab", workspace === id ? "active" : "")}
            onClick={() => setWorkspace(id)}
          >
            <Icon size={14} aria-hidden="true" />
            <span className="nav-label">{label}</span>
          </button>
        ))}
      </nav>

      {/* ── Body ── */}
      {!study ? (
        <EmptyWorkbench
          simulatorReady={Boolean(readiness?.opm_flow_available)}
          dragging={dragging}
          onUpload={() => fileInputRef.current?.click()}
          onDragEnter={(e) => { e.preventDefault(); setDragging(true)  }}
          onDragOver ={(e) =>  e.preventDefault()}
          onDragLeave={() =>  setDragging(false)}
          onDrop={(e) => {
            e.preventDefault(); setDragging(false)
            void handleFile(e.dataTransfer.files?.[0])
          }}
        />
      ) : (
        <div className="workspace-body" role="tabpanel">
          {/* ── Sidebar ── */}
          <aside className="sidebar" aria-label="Study pipeline">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <span className="eyebrow">Study</span>
                <div style={{ marginTop: 4, fontFamily: "var(--font-jetbrains-mono, monospace)", fontSize: 11, color: "#c8d2d9" }}>
                  {study.study_id.slice(0, 16)}
                </div>
              </div>
              <span className={cn("badge", statusTone(study.status))}>
                {study.status.replaceAll("_", " ")}
              </span>
            </div>

            {/* Drop zone for gap files if blocked */}
            {study.status === "AWAITING_GAPS" && (
              <button
                className="drop-zone"
                style={{ marginTop: 14 }}
                onClick={() => gapInputRef.current?.click()}
                aria-label="Upload missing include files"
              >
                <FileArchive size={20} aria-hidden="true" />
                <strong>Upload missing includes</strong>
                <span>
                  {study.missing_files.length} file(s) needed:{" "}
                  {study.missing_files.slice(0, 3).join(", ")}
                  {study.missing_files.length > 3 ? ` + ${study.missing_files.length - 3} more` : ""}
                </span>
              </button>
            )}

            <div
              style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 16, marginBottom: 6 }}
            >
              <span className="eyebrow">Pipeline</span>
              <span style={{ color: "var(--quiet)", fontSize: 9 }}>
                {TERMINAL.has(study.status) ? "Ended" : "Running"}
              </span>
            </div>

            <div className="workflow" role="list">
              {WORKFLOW.map((step, idx) => {
                const currentIdx = WORKFLOW.findIndex((s) => s.key === study.status)
                const done   = currentIdx > idx
                const active = study.status === step.key
                return (
                  <div key={step.key} className="workflow-step" role="listitem">
                    <div className={cn("step-num", done ? "done" : active ? "active" : "")} aria-hidden="true">
                      {done ? <Check size={11} /> : idx + 1}
                    </div>
                    <div>
                      <div className="step-label">{step.label}</div>
                      <div className="step-sub">
                        {active ? "In progress" : done ? "Complete" : step.sub}
                      </div>
                    </div>
                    {active && <LoaderCircle size={13} className="spin step-spin" aria-label="In progress" />}
                  </div>
                )
              })}
            </div>

            <div
              style={{
                marginTop: 20, padding: 11, border: "1px solid var(--line)", borderRadius: 10,
                background: "rgba(76,201,215,0.03)", color: "var(--cyan)", display: "flex", gap: 8,
              }}
            >
              <ShieldCheck size={15} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <div>
                <strong style={{ display: "block", fontSize: 10 }}>Evidence-first</strong>
                <p style={{ margin: "4px 0 0", color: "var(--muted)", fontSize: 9, lineHeight: 1.55 }}>
                  OPM Flow produces every simulation number. Missing physics blocks the workflow rather than substituting generated data.
                </p>
              </div>
            </div>
          </aside>

          {/* ── Main stage ── */}
          <main className="main-stage">
            {/* Global error */}
            {error && (
              <div className="message danger" role="alert">
                <X size={15} aria-hidden="true" />
                <div>
                  <strong>Request failed</strong>
                  <p>{error}</p>
                </div>
                <button
                  className="btn-icon" style={{ marginLeft: "auto" }}
                  onClick={() => setError(null)} aria-label="Dismiss error"
                >
                  <X size={12} />
                </button>
              </div>
            )}

            {/* Study-level error / block */}
            {study.error && (
              <div className={cn("message", study.status === "BLOCKED" ? "warning" : "danger")} role="alert">
                {study.status === "BLOCKED"
                  ? <CircleStop size={15} aria-hidden="true" />
                  : <AlertTriangle size={15} aria-hidden="true" />}
                <div>
                  <strong>{study.status === "BLOCKED" ? "Workflow blocked safely" : "Workflow error"}</strong>
                  <p>{study.error}</p>
                </div>
              </div>
            )}

            {/* KPI strip */}
            <div className="metrics-grid" style={{ marginBottom: 10 }}>
              {metricCards.map((card) => (
                <div key={card.label} className="metric-card" aria-label={`${card.label}: ${card.value} ${card.unit}`}>
                  <div className={cn("metric-icon", card.tone)} aria-hidden="true">
                    <card.icon size={15} />
                  </div>
                  <span className="metric-label">{card.label}</span>
                  <span className="metric-value">
                    {baseRun ? card.value : <span className="skeleton" style={{ display: "block", width: 80, height: 22 }} />}
                  </span>
                  <span className="metric-unit">{card.unit || " "}</span>
                </div>
              ))}
            </div>

            {/* Workspace panels */}
            {workspace === "model"        && <ModelWorkspace   study={study} gridMeta={gridMeta} baseRun={baseRun} />}
            {workspace === "surveillance" && <SurveillanceWorkspace study={study} timeseries={timeseries} wells={wells} />}
            {workspace === "simulation"   && <SimulationWorkspace  study={study} onCancel={cancelRun} />}
            {workspace === "development"  && <DevelopmentWorkspace study={study} />}
            {workspace === "economics"    && <EconomicsWorkspace   study={study} economics={economics} />}
          </main>

          {/* ── Inspector (right rail) ── */}
          <aside className="inspector" aria-label="Evidence inspector">
            <span className="eyebrow" style={{ marginBottom: 12, display: "block" }}>Evidence</span>

            {baseRun ? (
              <>
                <div className="inspector-section">
                  <div className="inspector-section-title">Base run</div>
                  <dl>
                    <div className="inspector-row">
                      <dt>Status</dt>
                      <dd><span className={cn("badge", runTone(baseRun))}>{baseRun.status.replaceAll("_", " ")}</span></dd>
                    </div>
                    <div className="inspector-row"><dt>Simulator</dt><dd>{baseRun.provenance?.version ?? "—"}</dd></div>
                    <div className="inspector-row"><dt>End day</dt><dd>{fmt(baseRun.end_day)}</dd></div>
                    <div className="inspector-row"><dt>Wall time</dt><dd>{fmtDuration(baseRun.runtime_seconds)}</dd></div>
                    <div className="inspector-row"><dt>Warnings</dt><dd>{baseRun.warnings.length}</dd></div>
                  </dl>
                </div>

                <div className="inspector-section">
                  <div className="inspector-section-title">Provenance</div>
                  <dl>
                    <div className="inspector-row"><dt>Source</dt>
                      <dd><span className={cn("prov-pill", baseRun.provenance?.source ?? "assumption")}>{baseRun.provenance?.source ?? "unknown"}</span></dd>
                    </div>
                    <div className="inspector-row"><dt>Method</dt><dd style={{ fontSize: 9 }}>{baseRun.provenance?.method ?? "—"}</dd></div>
                    <div className="inspector-row">
                      <dt>Input hash</dt>
                      <dd style={{ fontFamily: "var(--font-jetbrains-mono,monospace)", fontSize: 8 }}>
                        {baseRun.provenance?.input_hashes?.["deck_family"]?.slice(0, 14) ?? "—"}
                      </dd>
                    </div>
                  </dl>
                </div>

                {baseRun.warnings.length > 0 && (
                  <div className="inspector-section">
                    <div className="inspector-section-title">Simulator warnings</div>
                    <div style={{ maxHeight: 160, overflowY: "auto" }}>
                      {baseRun.warnings.slice(0, 20).map((w, i) => (
                        <div key={i} style={{ padding: "5px 0", borderBottom: "1px solid var(--line)", fontSize: 9, color: "var(--warning)", lineHeight: 1.5 }}>
                          {w}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div style={{ color: "var(--quiet)", fontSize: 10, marginTop: 8 }}>
                No simulation run yet.
              </div>
            )}

            {study.audit_report && (
              <div className="inspector-section" style={{ marginTop: 20 }}>
                <div className="inspector-section-title">Deck audit</div>
                <dl>
                  <div className="inspector-row"><dt>Unit system</dt><dd>{study.audit_report.unit_system}</dd></div>
                  <div className="inspector-row"><dt>Files found</dt><dd>{study.audit_report.found_files.length}</dd></div>
                  <div className="inspector-row"><dt>Missing</dt><dd style={{ color: study.audit_report.missing_files.length > 0 ? "var(--warning)" : "var(--success)" }}>{study.audit_report.missing_files.length}</dd></div>
                  <div className="inspector-row"><dt>Warnings</dt><dd>{study.audit_report.warnings.length}</dd></div>
                  <div className="inspector-row">
                    <dt>SHA-256</dt>
                    <dd style={{ fontFamily: "var(--font-jetbrains-mono,monospace)", fontSize: 8 }}>
                      {study.audit_report.deck_sha256.slice(0, 14)}
                    </dd>
                  </div>
                </dl>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════════════════════
// WORKSPACE PANELS
// ════════════════════════════════════════════════════════════════════════════════════════

function ModelWorkspace({
  study, gridMeta, baseRun,
}: {
  study:    StudyState
  gridMeta: GridMeta | null
  baseRun:  DoERun | undefined
}) {
  return (
    <div className="stage-split">
      <div className="panel-card viewport-panel">
        <div className="panel-header">
          <div>
            <span className="eyebrow">Reservoir view</span>
            <h2>Corner-point grid</h2>
          </div>
          {gridMeta?.available
            ? <span className={cn("tier-chip", "simulator")}><Check size={11} /> Grid loaded</span>
            : <span className={cn("tier-chip", "pending")}><Box size={11} /> Awaiting grid API</span>}
        </div>
        <GridViewport gridMeta={gridMeta} />
      </div>

      <div className="panel-card" style={{ borderRadius: 13 }}>
        <div className="panel-header">
          <div>
            <span className="eyebrow">Simulation evidence</span>
            <h2>Base run</h2>
          </div>
          {baseRun && (
            <span className={cn("badge", baseRun.status === "succeeded" ? "success" : "danger")}>
              {baseRun.status.replaceAll("_", " ")}
            </span>
          )}
        </div>

        {baseRun ? (
          <>
            <dl className="evidence-list">
              <EvidenceRow label="Method"      value={baseRun.provenance?.method   ?? "—"} />
              <EvidenceRow label="Version"     value={baseRun.provenance?.version  ?? "—"} />
              <EvidenceRow label="End day"     value={`${fmt(baseRun.end_day)} d`}         />
              <EvidenceRow label="FOPR"        value={`${fmt(baseRun.final_oil_rate)} ${baseRun.units?.["final_oil_rate"] ?? "stb/d"}`} />
              <EvidenceRow label="FWCT"        value={fmtPct(baseRun.final_water_cut)}      />
              <EvidenceRow label="Avg BHP"     value={`${fmt(baseRun.avg_bottom_hole_pressure)} ${baseRun.units?.["avg_bottom_hole_pressure"] ?? "psia"}`} />
              <EvidenceRow label="FOPT"        value={fmtCompact(baseRun.cumulative_oil, "stb")} />
              <EvidenceRow label="Wall time"   value={fmtDuration(baseRun.runtime_seconds)} />
              <EvidenceRow label="Input hash"  value={(baseRun.provenance?.input_hashes?.["deck_family"] ?? "—").slice(0, 18)} mono />
            </dl>
            {baseRun.error && <div className="inline-error">{baseRun.error}</div>}
          </>
        ) : (
          <div style={{ padding: "24px 16px", color: "var(--quiet)", fontSize: 10 }}>
            {TERMINAL.has(study.status)
              ? "No simulation run was produced."
              : "Waiting for OPM Flow to complete the base run…"}
          </div>
        )}
      </div>
    </div>
  )
}

function SurveillanceWorkspace({
  study, timeseries, wells,
}: {
  study:      StudyState
  timeseries: TimeseriesResult | null
  wells:      WellSummary[] | null
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="panel-card" style={{ borderRadius: 13 }}>
        <div className="panel-header">
          <div>
            <span className="eyebrow">Field production</span>
            <h2>FOPR · FWPR · FWCT</h2>
          </div>
          {timeseries
            ? <span className={cn("tier-chip", "simulator")}>OPM summary</span>
            : <span className={cn("tier-chip", "pending")}>Awaiting timeseries API</span>}
        </div>
        <ProductionChart timeseries={timeseries} />
      </div>

      {wells && wells.length > 0 && (
        <div className="panel-card" style={{ borderRadius: 13 }}>
          <div className="panel-header">
            <div><span className="eyebrow">Wells</span><h2>Final state</h2></div>
          </div>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 10 }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--line)" }}>
                {["Name", "Type", "Oil rate", "Water cut", "BHP"].map((h) => (
                  <th key={h} style={{ textAlign: "left", padding: "8px 16px", color: "var(--muted)", fontWeight: 600, fontSize: 9, letterSpacing: "0.08em", textTransform: "uppercase" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {wells.map((w) => (
                <tr key={w.name} style={{ borderBottom: "1px solid var(--line)" }}>
                  <td style={{ padding: "9px 16px", fontFamily: "var(--font-jetbrains-mono,monospace)", fontSize: 9 }}>{w.name}</td>
                  <td style={{ padding: "9px 16px" }}>
                    <span className={cn("badge", w.type === "producer" ? "success" : "active")}>{w.type}</span>
                  </td>
                  <td style={{ padding: "9px 16px" }}>{fmt(w.final_oil_rate)} {w.units?.["final_oil_rate"] ?? "stb/d"}</td>
                  <td style={{ padding: "9px 16px" }}>{fmtPct(w.final_water_cut)}</td>
                  <td style={{ padding: "9px 16px" }}>{fmt(w.final_bhp)} {w.units?.["final_bhp"] ?? "psia"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {study.status !== "COMPLETED" && !timeseries && (
        <EmptyPanel
          icon={Waves}
          title="No time series yet"
          body="Production vectors will appear once OPM Flow completes and the backend exposes the /timeseries endpoint."
        />
      )}
    </div>
  )
}

function SimulationWorkspace({
  study, onCancel,
}: {
  study:    StudyState
  onCancel: (runId: string) => Promise<void>
}) {
  const run = study.doe_runs?.[0]
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="panel-card" style={{ borderRadius: 13 }}>
        <div className="panel-header">
          <div><span className="eyebrow">OPM Flow</span><h2>Run log</h2></div>
          {run?.status === "succeeded"
            ? <span className={cn("tier-chip", "simulator")}><Check size={11} /> Succeeded</span>
            : run
            ? <span className="tier-chip" style={{ color: "var(--danger)" }}>Failed</span>
            : <span className={cn("tier-chip", "pending")}>Not started</span>}
        </div>

        {run ? (
          <dl className="evidence-list">
            <EvidenceRow label="Run ID"    value={run.run_id.slice(0, 24)} mono />
            <EvidenceRow label="Status"    value={run.status.replaceAll("_", " ")} />
            <EvidenceRow label="Converged" value={run.converged ? "Yes" : "No"} />
            <EvidenceRow label="End day"   value={`${fmt(run.end_day)} d`} />
            <EvidenceRow label="Wall time" value={fmtDuration(run.runtime_seconds)} />
            <EvidenceRow label="Warnings"  value={String(run.warnings.length)} />
          </dl>
        ) : (
          <div style={{ padding: "24px 16px", color: "var(--quiet)", fontSize: 10 }}>
            {TERMINAL.has(study.status) ? "No run was started." : "Waiting for OPM Flow…"}
          </div>
        )}

        {run?.error && <div className="inline-error">{run.error}</div>}

        {run?.warnings && run.warnings.length > 0 && (
          <details style={{ padding: "0 16px 14px" }}>
            <summary style={{ fontSize: 10, color: "var(--warning)", cursor: "pointer", marginBottom: 6 }}>
              {run.warnings.length} simulator warning{run.warnings.length !== 1 ? "s" : ""}
            </summary>
            <div style={{ maxHeight: 200, overflowY: "auto" }}>
              {run.warnings.map((w, i) => (
                <div key={i} style={{ padding: "4px 0", borderBottom: "1px solid var(--line)", fontSize: 9, color: "var(--muted)", lineHeight: 1.5 }}>{w}</div>
              ))}
            </div>
          </details>
        )}

        {run && !TERMINAL.has(study.status) && (
          <div style={{ padding: "0 16px 14px" }}>
            <button
              className="btn-ghost"
              style={{ color: "var(--danger)", borderColor: "rgba(255,117,111,0.28)" }}
              onClick={() => void onCancel(run.run_id)}
            >
              <CircleStop size={12} /> Cancel run
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function DevelopmentWorkspace({ study }: { study: StudyState }) {
  if (study.status !== "COMPLETED") {
    return (
      <EmptyPanel
        icon={TrendingUp}
        title="Development planning blocked"
        body="Well optimisation and infill planning require a completed base simulation and typed deck-override support (Phase 1). This panel will unlock automatically."
      />
    )
  }
  return (
    <EmptyPanel
      icon={TrendingUp}
      title="Phase 1 — not yet built"
      body="DOE sampling, surrogate training, and well planning are Phase 1 deliverables. The base run is complete and the deck is ready. See the build spec Section 17 Phase 1 prompt."
    />
  )
}

function EconomicsWorkspace({
  study, economics,
}: {
  study:     StudyState
  economics: EconomicsResult | null
}) {
  if (!economics) {
    return (
      <EmptyPanel
        icon={BarChart3}
        title="No economic result yet"
        body={
          study.status !== "COMPLETED"
            ? "Economics require a completed simulation. Run OPM Flow on a complete deck first."
            : "The backend /economics endpoint is not yet implemented. See Phase 2 of the build spec."
        }
      />
    )
  }

  return (
    <div className="panel-card" style={{ borderRadius: 13 }}>
      <div className="panel-header">
        <div><span className="eyebrow">Economics</span><h2>Field development NPV</h2></div>
        <span className={cn("tier-chip", economics.provenance?.source === "simulator" ? "simulator" : "analytic")}>
          {economics.provenance?.source ?? "unknown"}
        </span>
      </div>
      <dl className="evidence-list">
        <EvidenceRow label="NPV"             value={fmtCompact(economics.npv_usd, "USD")} />
        <EvidenceRow label="IRR"             value={economics.irr != null ? `${(economics.irr * 100).toFixed(1)} %` : "—"} />
        <EvidenceRow label="Payback"         value={economics.payback_years != null ? `${economics.payback_years.toFixed(1)} yr` : "—"} />
        <EvidenceRow label="P90 NPV (low)"   value={fmtCompact(economics.p90_npv, "USD")} />
        <EvidenceRow label="P50 NPV"         value={fmtCompact(economics.p50_npv, "USD")} />
        <EvidenceRow label="P10 NPV (high)"  value={fmtCompact(economics.p10_npv, "USD")} />
        <EvidenceRow label="Oil price"       value={economics.oil_price_per_bbl != null ? `$${economics.oil_price_per_bbl}/bbl` : "—"} />
        <EvidenceRow label="OPEX"            value={economics.opex_per_bbl != null ? `$${economics.opex_per_bbl}/bbl` : "—"} />
        <EvidenceRow label="CAPEX"           value={fmtCompact(economics.capex_usd, "USD")} />
      </dl>
      {economics.note && (
        <div style={{ padding: "10px 16px 14px", fontSize: 9, color: "var(--muted)", lineHeight: 1.55, borderTop: "1px solid var(--line)" }}>
          {economics.note}
        </div>
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════════════════════
// SHARED SUB-COMPONENTS
// ════════════════════════════════════════════════════════════════════════════════════════

function EvidenceRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="evidence-row">
      <dt>{label}</dt>
      <dd className={mono ? "mono" : ""}>{value}</dd>
    </div>
  )
}

function EmptyPanel({ icon: Icon, title, body }: { icon: typeof Box; title: string; body: string }) {
  return (
    <div className="panel-card viewport-panel" style={{ borderRadius: 13 }}>
      <div className="viewport-empty">
        <div className="viewport-empty-icon" aria-hidden="true"><Icon size={34} /></div>
        <strong style={{ marginTop: 20, fontSize: 13 }}>{title}</strong>
        <p style={{ maxWidth: 440 }}>{body}</p>
      </div>
    </div>
  )
}

function EmptyWorkbench({
  simulatorReady, dragging, onUpload,
  onDragEnter, onDragOver, onDragLeave, onDrop,
}: {
  simulatorReady: boolean
  dragging:       boolean
  onUpload:       () => void
  onDragEnter:    (e: React.DragEvent) => void
  onDragOver:     (e: React.DragEvent) => void
  onDragLeave:    () => void
  onDrop:         (e: React.DragEvent) => void
}) {
  return (
    <div
      className="empty-workbench"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="empty-visual" aria-hidden="true">
        <div className="empty-ring r1" />
        <div className="empty-ring r2" />
        <div className="empty-core"><Layers3 size={36} /></div>
      </div>

      <span className="eyebrow">Reservoir decision workbench</span>
      <h2>Upload a real simulation deck</h2>
      <p>
        Drop an Eclipse-format .zip package or .DATA file. PetroFlow audits every
        include, runs OPM Flow, and records the source of every reported value.
        No fabricated data is ever shown as a result.
      </p>

      <div className="empty-actions">
        <button
          className={cn("drop-zone", dragging ? "dragging" : "")}
          style={{ maxWidth: 380, minHeight: 110 }}
          onClick={onUpload}
          aria-label="Click or drop to upload a deck"
        >
          <FileArchive size={22} aria-hidden="true" />
          <strong>Drop deck or click to browse</strong>
          <span>.zip package or main .DATA file · max 1 GB</span>
        </button>

        <button className="btn-primary large" onClick={onUpload}>
          <Upload size={16} aria-hidden="true" /> Upload deck package
        </button>

        <span className={cn("readiness-line", simulatorReady ? "ready" : "")}>
          {simulatorReady
            ? <><Check size={13} /> OPM Flow is ready</>
            : <><AlertTriangle size={13} /> OPM Flow unavailable — install backend[sim] on Linux x86-64</>}
        </span>
      </div>
    </div>
  )
}
