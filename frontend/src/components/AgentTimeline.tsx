"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  Activity,
  BarChart,
  Clock,
  Play,
  StopCircle,
  CheckCircle2,
  AlertTriangle,
  Bot,
  Server,
  Zap,
  Terminal,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import {
  subscribeToStudyEvents,
  readyz,
  getStudy,
  type StudyState,
  type StudyStatus,
} from "@/lib/api"
import { cn } from "@/lib/utils"

const AGENTS: Array<{
  key: string
  label: string
  icon: React.ElementType
}> = [
  { key: "intake", label: "Intake & Audit", icon: UploadIcon },
  { key: "doe", label: "DOE Sampler", icon: Server },
  { key: "surrogate", label: "Surrogate Trainer", icon: Bot },
  { key: "optimizer", label: "Bayesian Optimizer", icon: Activity },
  { key: "validator", label: "OPM Physics Validator", icon: CheckCircle2 },
  { key: "critic", label: "Critic", icon: AlertTriangle },
]

function UploadIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </svg>
  )
}

const AGENT_LABELS: Record<string, string> = Object.fromEntries(
  AGENTS.map((a) => [a.key, a.label]),
)

const STATUS_COLOR: Record<StudyStatus, string> = {
  INTAKE: "bg-slate-500/10 text-slate-300 border-slate-500/20",
  AUDIT: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  AWAITING_GAPS: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  SUBSURFACE_SCREENING: "bg-cyan-500/10 text-cyan-400 border-cyan-500/20",
  SUBSURFACE_COMPLETE: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  WELL_PLANNING: "bg-indigo-500/10 text-indigo-400 border-indigo-500/20",
  WELL_PLAN_COMPLETE: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  DOE_SAMPLING: "bg-blue-500/10 text-blue-400 border-blue-500/20",
  SURROGATE_TRAINING: "bg-purple-500/10 text-purple-400 border-purple-500/20",
  OPTIMIZATION: "bg-indigo-500/10 text-indigo-400 border-indigo-500/20",
  PHYSICS_VALIDATION: "bg-cyan-500/10 text-cyan-400 border-cyan-500/20",
  REPORTING: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  COMPLETED: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  BLOCKED: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  CANCELLED: "bg-slate-500/10 text-slate-400 border-slate-500/20",
  FAILED: "bg-rose-500/10 text-rose-400 border-rose-500/20",
}

export function AgentTimeline({ studyId }: { studyId?: string | null }) {
  const [events, setEvents] = useState<StudyState[]>([])
  const [status, setStatus] = useState<StudyStatus | null>(null)
  const [rpmHeadroom, setRpmHeadroom] = useState<number | null>(null)
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [openLogs, setOpenLogs] = useState<Set<string>>(new Set())

  const esRef = useRef<(() => void) | null>(null)
  const agentStartTimes = useRef<Record<string, number>>({})

  const connect = useCallback(() => {
    if (!studyId || studyId === "spe9" || studyId === "spe1") return
    if (esRef.current) {
      esRef.current()
      esRef.current = null
    }
    esRef.current = subscribeToStudyEvents(studyId, (ev) => {
      setEvents((prev) => [...prev, ev])
      setStatus(ev.status)
      setConnected(true)
      const key = ev.status
      if (!agentStartTimes.current[key]) {
        agentStartTimes.current[key] = Date.now()
      }
    })
  }, [studyId])

  useEffect(() => {
    connect()
    return () => {
      if (esRef.current) {
        esRef.current()
        esRef.current = null
      }
    }
  }, [connect])

  // RPM headroom from /readyz
  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const data = await readyz()
        setRpmHeadroom(data.settings?.max_rpm ?? 35)
      } catch {
        // Silent
      }
    }, 5000)
    return () => clearInterval(timer)
  }, [])

  // HTTP polling fallback for status updates
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => {
    if (!studyId || studyId === "spe9" || studyId === "spe1") return
    pollTimerRef.current = setInterval(async () => {
      try {
        const data = await getStudy(studyId)
        setStatus(data.status)
        if (
          data.status === "COMPLETED" ||
          data.status === "FAILED" ||
          data.status === "AWAITING_GAPS"
        ) {
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current)
            pollTimerRef.current = null
          }
        }
      } catch {
        // Silent
      }
    }, 2000)
    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current)
        pollTimerRef.current = null
      }
    }
  }, [studyId])

  const latest = events[events.length - 1]
  const currentStatus = latest ? latest.status : status

  const agentStatusFor = (key: string): StudyStatus | null => {
    const ev = [...events]
      .reverse()
      .find((e) => e.status.toLowerCase() === key.toLowerCase())
    return ev ? ev.status : null
  }

  const durationFor = (key: string): string => {
    const start = agentStartTimes.current[key]
    if (!start) return "–"
    const ms = Date.now() - start
    const s = Math.floor(ms / 1000)
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
  }

  const toggleLogs = (key: string) => {
    setOpenLogs((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <Card className="w-full bg-canvas/60 border border-glass-border shadow-none">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3 pb-2">
        <CardTitle className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-300">
          <Activity className="h-3.5 w-3.5 text-accent-cyan" />
          AI Agent Pipeline
        </CardTitle>
        <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-glass-border bg-panel text-[10px] font-mono">
          <div
            className={`h-1.5 w-1.5 rounded-full ${connected ? "bg-emerald-400 animate-pulse" : "bg-slate-500"}`}
          />
          <span className={cn("text-[10px] font-medium", connected ? "text-emerald-400" : "text-slate-400")}>
            {connected ? "Live SSE" : "Standby"}
          </span>
        </div>
      </CardHeader>

      <CardContent className="p-3 pt-0 space-y-2.5">
        {/* Status pill */}
        {currentStatus && (
          <div className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md border ${STATUS_COLOR[currentStatus]}`}>
            <Bot className="h-3.5 w-3.5 shrink-0" />
            <span className="text-[10px] font-mono font-semibold uppercase tracking-wider">
              {currentStatus.replace(/_/g, " ")}
            </span>
          </div>
        )}

        {/* Compact 6-step vertical stepper */}
        <div className="relative space-y-1">
          {AGENTS.map((agent, idx) => {
            const agentStatus = agentStatusFor(agent.key)
            const isOpen = openLogs.has(agent.key)
            const isDemoDone = (studyId === "spe9" || studyId === "spe1") && !agentStatus
            const colorClass = agentStatus
              ? STATUS_COLOR[agentStatus as StudyStatus]
              : isDemoDone
              ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
              : "bg-slate-500/10 text-slate-400 border border-slate-500/20"
            const iconDone = agentStatus === "COMPLETED" || isDemoDone
            return (
              <div
                key={agent.key}
                className="relative flex flex-col gap-1 px-1.5 py-1.5 rounded-md hover:bg-panel/60 transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  {/* Step number / status circle */}
                  <div
                    className={cn(
                      "relative z-10 flex shrink-0 items-center justify-center h-6 w-6 rounded-full border text-[10px] font-mono font-bold",
                      iconDone
                        ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-400"
                        : "bg-panel border-glass-border text-slate-300",
                    )}
                  >
                    {iconDone ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <span>{idx + 1}</span>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-medium text-slate-200 truncate">
                        {agent.label}
                      </span>
                      <span
                        className={cn(
                          "px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold shrink-0",
                          colorClass,
                        )}
                      >
                        {agentStatus
                          ? agentStatus.replace(/_/g, " ")
                          : isDemoDone
                          ? "Ready"
                          : "Idle"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between mt-0.5">
                      <button
                        type="button"
                        onClick={() => toggleLogs(agent.key)}
                        className="text-[10px] font-mono text-accent-cyan/80 hover:text-accent-cyan hover:underline flex items-center gap-1"
                      >
                        <Terminal className="h-2.5 w-2.5" />
                        {isOpen ? "Hide log" : "Show log"}
                      </button>
                      <span className="text-[10px] font-mono text-slate-500 tabular-nums">
                        {durationFor(agent.key)}
                      </span>
                    </div>
                  </div>
                </div>
                {isOpen && (
                  <div className="ml-8 rounded border border-glass-border bg-panel p-1.5 text-[10px] font-mono text-slate-400">
                    {agentStatus
                      ? `last event: ${agentStatus.replace(/_/g, " ")}`
                      : isDemoDone
                      ? "demo telemetry ready"
                      : "no events yet"}
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {/* Event list (compact) */}
        {events.length > 0 && (
          <div className="space-y-1 max-h-[140px] overflow-y-auto pr-1 pt-1 border-t border-glass-border">
            {events.slice().reverse().map((ev, idx) => (
              <div
                key={idx}
                className="flex items-start gap-1.5 px-2 py-1 rounded border border-glass-border bg-panel/50 text-[10px]"
              >
                <Clock className="h-3 w-3 text-accent-cyan shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-medium text-slate-200 truncate">
                      {AGENT_LABELS[ev.status.toLowerCase()] ?? ev.status}
                    </span>
                    <span className="text-[9px] font-mono text-slate-400">
                      {new Date().toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  <div className="text-slate-400 font-mono text-[9px]">
                    Study {(ev.study_id ?? "").slice(0, 8)} — {ev.status}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <CardFooter className="p-3 pt-0 flex flex-col items-stretch gap-1.5">
        {!studyId ? (
          <Button variant="outline" size="sm" disabled className="w-full h-7 text-xs border-glass-border">
            <Play className="h-3 w-3 mr-1.5" />
            Start a study to stream telemetry
          </Button>
        ) : (
          <Button variant="outline" size="sm" onClick={() => connect()} className="w-full h-7 text-xs border-glass-border bg-panel hover:bg-accent">
            <Zap className="h-3 w-3 mr-1.5 text-accent-cyan" />
            Reconnect Telemetry
          </Button>
        )}
        {error && (
          <div className="text-xs text-rose-400 flex items-center gap-1">
            <AlertTriangle className="h-3 w-3" />
            {error}
          </div>
        )}
      </CardFooter>
    </Card>
  )
}
