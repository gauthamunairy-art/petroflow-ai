"use client"

import {
  AlertTriangle,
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
  Upload,
  Waves,
  X,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import {
  createStudy,
  getStudy,
  readyz,
  subscribeToStudyEvents,
  type DoERun,
  type Readiness,
  type StudyState,
  type StudyStatus,
} from "@/lib/api"

const TERMINAL = new Set<StudyStatus>([
  "COMPLETED",
  "BLOCKED",
  "FAILED",
  "CANCELLED",
])

const WORKFLOW: Array<{ status: StudyStatus; label: string }> = [
  { status: "INTAKE", label: "Secure intake" },
  { status: "AUDIT", label: "Deck audit" },
  { status: "DOE_SAMPLING", label: "OPM execution" },
  { status: "PHYSICS_VALIDATION", label: "Physics validation" },
  { status: "REPORTING", label: "Decision pack" },
  { status: "COMPLETED", label: "Engineer review" },
]

function formatNumber(
  value: number | null | undefined,
  options?: Intl.NumberFormatOptions,
): string {
  if (value == null || !Number.isFinite(value)) return "Not available"
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 2,
    ...options,
  }).format(value)
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null) return "Not available"
  if (seconds < 60) return `${seconds.toFixed(1)} s`
  return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`
}

function statusTone(status: StudyStatus | undefined): string {
  if (status === "COMPLETED") return "success"
  if (status === "BLOCKED") return "warning"
  if (status === "FAILED" || status === "CANCELLED") return "danger"
  return "active"
}

function runTone(run: DoERun | undefined): string {
  if (run?.status === "succeeded") return "success"
  if (run?.status === "timeout") return "warning"
  if (run) return "danger"
  return "neutral"
}

export default function Workbench(): React.ReactElement {
  const inputRef = useRef<HTMLInputElement>(null)
  const [study, setStudy] = useState<StudyState | null>(null)
  const [readiness, setReadiness] = useState<Readiness | null>(null)
  const [uploading, setUploading] = useState(false)
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)

  const refresh = useCallback(async (studyId: string) => {
    try {
      const next = await getStudy(studyId)
      setStudy(next)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Study refresh failed.")
    }
  }, [])

  useEffect(() => {
    void readyz().then(setReadiness).catch(() => {
      setReadiness({
        status: "degraded",
        opm_flow_available: false,
        nim: {},
        settings: { max_rpm: 35, study_root: "" },
      })
    })

    const timer = window.setInterval(() => {
      void readyz().then(setReadiness).catch(() => undefined)
    }, 15000)

    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!study?.study_id || TERMINAL.has(study.status)) return

    const unsubscribe = subscribeToStudyEvents(
      study.study_id,
      setStudy,
      setConnected,
    )

    const polling = window.setInterval(() => {
      void refresh(study.study_id)
    }, 3000)

    return () => {
      unsubscribe()
      window.clearInterval(polling)
    }
  }, [refresh, study?.study_id, study?.status])

  const handleFile = useCallback(async (file: File | undefined) => {
    if (!file) return

    const allowed =
      file.name.toUpperCase().endsWith(".ZIP") ||
      file.name.toUpperCase().endsWith(".DATA")

    if (!allowed) {
      setError("Upload a .zip deck package or a main .DATA file.")
      return
    }

    setUploading(true)
    setError(null)

    try {
      const created = await createStudy(file)
      await refresh(created.study_id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Upload failed.")
    } finally {
      setUploading(false)
    }
  }, [refresh])

  const baseRun = study?.doe_runs?.[0]
  const metricCards = useMemo(
    () => [
      {
        label: "Final oil rate",
        value: formatNumber(baseRun?.final_oil_rate),
        unit: baseRun?.units?.final_oil_rate ?? "stb/d",
        icon: Waves,
      },
      {
        label: "Cumulative oil",
        value: formatNumber(baseRun?.cumulative_oil, { notation: "compact" }),
        unit: baseRun?.units?.cumulative_oil ?? "stb",
        icon: Database,
      },
      {
        label: "Final water cut",
        value:
          baseRun?.final_water_cut == null
            ? "Not available"
            : formatNumber(baseRun.final_water_cut * 100),
        unit: "%",
        icon: Gauge,
      },
      {
        label: "Simulation wall time",
        value: formatDuration(baseRun?.runtime_seconds),
        unit: "",
        icon: Clock3,
      },
    ],
    [baseRun],
  )

  return (
    <main className="app-shell">
      <header className="command-bar">
        <div className="brand">
          <div className="brand-mark">
            <Layers3 size={19} strokeWidth={1.8} />
          </div>
          <div>
            <strong>PetroFlow</strong>
            <span>AI reservoir workbench</span>
          </div>
        </div>

        <div className="command-status">
          <StatusPill
            tone={readiness?.opm_flow_available ? "success" : "warning"}
            label={
              readiness?.opm_flow_available
                ? "OPM Flow ready"
                : "OPM Flow unavailable"
            }
            icon={Server}
          />
          <StatusPill
            tone={connected ? "success" : "neutral"}
            label={connected ? "Live telemetry" : "Polling"}
            icon={connected ? Waves : Clock3}
          />
          <button
            className="primary-button"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? (
              <LoaderCircle className="spin" size={16} />
            ) : (
              <Upload size={16} />
            )}
            New study
          </button>
          <input
            ref={inputRef}
            hidden
            type="file"
            accept=".zip,.DATA,.data"
            onChange={(event) => {
              void handleFile(event.target.files?.[0])
              event.target.value = ""
            }}
          />
        </div>
      </header>

      <section className="workspace">
        <aside className="sidebar">
          <div className="sidebar-heading">
            <div>
              <span className="eyebrow">ACTIVE STUDY</span>
              <h1>{study?.study_id.slice(0, 12) ?? "No study loaded"}</h1>
            </div>
            {study && (
              <span className={`status-badge ${statusTone(study.status)}`}>
                {study.status.replaceAll("_", " ")}
              </span>
            )}
          </div>

          <button
            className={`drop-zone ${dragging ? "dragging" : ""}`}
            onClick={() => inputRef.current?.click()}
            onDragEnter={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragging(false)
              void handleFile(event.dataTransfer.files?.[0])
            }}
          >
            <FileArchive size={23} />
            <strong>Drop a reservoir deck</strong>
            <span>.zip package or main .DATA file</span>
          </button>

          <div className="workflow-heading">
            <span className="eyebrow">WORKFLOW</span>
            <span>{study ? "Live state" : "Waiting"}</span>
          </div>

          <div className="workflow">
            {WORKFLOW.map((step, index) => (
              <WorkflowStep
                key={step.status}
                index={index + 1}
                label={step.label}
                active={study?.status === step.status}
                complete={
                  Boolean(study) &&
                  WORKFLOW.findIndex((item) => item.status === study?.status) >
                    index
                }
              />
            ))}
          </div>

          <div className="provenance-card">
            <ShieldCheck size={17} />
            <div>
              <strong>Evidence-first results</strong>
              <p>
                Numerical results must come from OPM, an audited analytic model
                or an approved input. Missing physics blocks the workflow.
              </p>
            </div>
          </div>
        </aside>

        <section className="main-stage">
          {error && (
            <div className="message danger">
              <X size={17} />
              <div>
                <strong>Request failed</strong>
                <p>{error}</p>
              </div>
            </div>
          )}

          {study?.error && (
            <div
              className={`message ${
                study.status === "BLOCKED" ? "warning" : "danger"
              }`}
            >
              {study.status === "BLOCKED" ? (
                <CircleStop size={18} />
              ) : (
                <AlertTriangle size={18} />
              )}
              <div>
                <strong>
                  {study.status === "BLOCKED"
                    ? "Workflow blocked safely"
                    : "Workflow error"}
                </strong>
                <p>{study.error}</p>
              </div>
            </div>
          )}

          {!study ? (
            <EmptyWorkbench
              simulatorReady={Boolean(readiness?.opm_flow_available)}
              onUpload={() => inputRef.current?.click()}
            />
          ) : (
            <>
              <section className="metrics-grid">
                {metricCards.map((metric) => (
                  <article className="metric-card" key={metric.label}>
                    <div className="metric-icon">
                      <metric.icon size={17} />
                    </div>
                    <span>{metric.label}</span>
                    <strong>{metric.value}</strong>
                    <small>{metric.unit || " "}</small>
                  </article>
                ))}
              </section>

              <section className="stage-grid">
                <article className="viewport-panel">
                  <div className="panel-header">
                    <div>
                      <span className="eyebrow">RESERVOIR VIEW</span>
                      <h2>Grid geometry</h2>
                    </div>
                    <span className="tier-chip">
                      <Box size={13} />
                      Awaiting grid API
                    </span>
                  </div>

                  <div className="viewport-empty">
                    <div className="grid-orbit">
                      <Layers3 size={38} />
                    </div>
                    <strong>No illustrative geometry</strong>
                    <p>
                      PetroFlow will render cells only after the backend exposes
                      real corner-point geometry and property arrays for this
                      study. This prevents random grids from being mistaken for
                      simulator evidence.
                    </p>
                  </div>
                </article>

                <article className="run-panel">
                  <div className="panel-header">
                    <div>
                      <span className="eyebrow">SIMULATION EVIDENCE</span>
                      <h2>Base run</h2>
                    </div>
                    <span className={`status-badge ${runTone(baseRun)}`}>
                      {baseRun?.status?.replaceAll("_", " ") ?? "not started"}
                    </span>
                  </div>

                  <dl className="evidence-list">
                    <Evidence
                      label="Method"
                      value={baseRun?.provenance?.method ?? "No result available"}
                    />
                    <Evidence
                      label="Simulator version"
                      value={baseRun?.provenance?.version ?? "Not available"}
                    />
                    <Evidence
                      label="End day"
                      value={
                        baseRun?.end_day == null
                          ? "Not available"
                          : formatNumber(baseRun.end_day)
                      }
                    />
                    <Evidence
                      label="Average BHP"
                      value={
                        baseRun?.avg_bottom_hole_pressure == null
                          ? "Not available"
                          : `${formatNumber(baseRun.avg_bottom_hole_pressure)} ${
                              baseRun.units.avg_bottom_hole_pressure ?? "psia"
                            }`
                      }
                    />
                    <Evidence
                      label="Input hash"
                      value={
                        baseRun?.provenance?.input_hashes?.deck_family?.slice(
                          0,
                          18,
                        ) ?? "Not available"
                      }
                      mono
                    />
                    <Evidence
                      label="Warnings"
                      value={String(baseRun?.warnings?.length ?? 0)}
                    />
                  </dl>

                  {baseRun?.error && (
                    <div className="inline-error">{baseRun.error}</div>
                  )}
                </article>
              </section>

              <section className="audit-panel">
                <div className="panel-header">
                  <div>
                    <span className="eyebrow">INPUT QUALITY</span>
                    <h2>Deck audit</h2>
                  </div>
                  <span
                    className={`status-badge ${
                      study.audit_report?.is_complete ? "success" : "warning"
                    }`}
                  >
                    {study.audit_report?.is_complete ? "complete" : "needs review"}
                  </span>
                </div>

                <div className="audit-grid">
                  <Evidence label="Unit system" value={study.audit_report?.unit_system ?? "Unknown"} />
                  <Evidence label="Files found" value={String(study.audit_report?.found_files?.length ?? 0)} />
                  <Evidence label="Missing files" value={String(study.audit_report?.missing_files?.length ?? 0)} />
                  <Evidence label="Audit warnings" value={String(study.audit_report?.warnings?.length ?? 0)} />
                </div>
              </section>
            </>
          )}
        </section>
      </section>
    </main>
  )
}

function StatusPill({
  tone,
  label,
  icon: Icon,
}: {
  tone: string
  label: string
  icon: typeof Server
}): React.ReactElement {
  return (
    <span className={`status-pill ${tone}`}>
      <Icon size={13} />
      {label}
    </span>
  )
}

function WorkflowStep({
  index,
  label,
  active,
  complete,
}: {
  index: number
  label: string
  active: boolean
  complete: boolean
}): React.ReactElement {
  return (
    <div className={`workflow-step ${active ? "active" : ""}`}>
      <div className={`step-index ${complete ? "complete" : ""}`}>
        {complete ? <Check size={13} /> : index}
      </div>
      <div>
        <strong>{label}</strong>
        <span>{active ? "In progress" : complete ? "Complete" : "Pending"}</span>
      </div>
      {active && <LoaderCircle className="spin step-loader" size={14} />}
    </div>
  )
}

function Evidence({
  label,
  value,
  mono = false,
}: {
  label: string
  value: string
  mono?: boolean
}): React.ReactElement {
  return (
    <div className="evidence-row">
      <dt>{label}</dt>
      <dd className={mono ? "mono" : ""}>{value}</dd>
    </div>
  )
}

function EmptyWorkbench({
  simulatorReady,
  onUpload,
}: {
  simulatorReady: boolean
  onUpload: () => void
}): React.ReactElement {
  return (
    <div className="empty-workbench">
      <div className="empty-visual">
        <div className="empty-ring ring-one" />
        <div className="empty-ring ring-two" />
        <div className="empty-core">
          <Layers3 size={42} />
        </div>
      </div>

      <span className="eyebrow">RESERVOIR DECISION WORKBENCH</span>
      <h2>Start with a real simulation deck</h2>
      <p>
        Upload a complete Eclipse-format deck package. PetroFlow audits the
        files, runs OPM Flow and records the source of every reported value.
      </p>

      <div className="empty-actions">
        <button className="primary-button large" onClick={onUpload}>
          <Upload size={17} />
          Upload deck package
        </button>
        <span className={`readiness-line ${simulatorReady ? "ready" : ""}`}>
          {simulatorReady ? <Check size={15} /> : <AlertTriangle size={15} />}
          {simulatorReady
            ? "OPM Flow is ready"
            : "OPM Flow must be installed before calculation"}
        </span>
      </div>
    </div>
  )
}