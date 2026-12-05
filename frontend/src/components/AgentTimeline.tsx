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
  type StudyEvent,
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
  INTAKE: "bg-muted text-muted-foreground",
  AUDIT: "bg-primary/10 text-primary border border-primary/20",
  AWAITING_GAPS: "bg-amber/10 text-amber-700 border border-amber/20",
  SUBSURFACE_SCREENING: "bg-cyan/10 text-cyan-700 border border-cyan/20",
  SUBSURFACE_COMPLETE: "bg-emerald/10 text-emerald-700 border border-emerald/20",
  WELL_PLANNING: "bg-indigo/10 text-indigo-700 border border-indigo/20",
  WELL_PLAN_COMPLETE: "bg-emerald/10 text-emerald-700 border border-emerald/20",
  DOE_SAMPLING: "bg-blue/10 text-blue-700 border border-blue/20",
  SURROGATE_TRAINING: "bg-purple/10 text-purple-700 border border-purple/20",
  OPTIMIZATION: "bg-indigo/10 text-indigo-700 border border-indigo/20",
  PHYSICS_VALIDATION: "bg-cyan/10 text-cyan-700 border border-cyan/20",
  REPORTING: "bg-orange/10 text-orange-700 border border-orange/20",
  COMPLETED: "bg-emerald/10 text-emerald-700 border border-emerald/20",
  FAILED: "bg-destructive/10 text-destructive border border-destructive/20",
}

export function AgentTimeline({ studyId }: { studyId?: string | null }) {
  const [events, setEvents] = useState<StudyEvent[]>([])
  const [status, setStatus] = useState<StudyStatus | null>(null)
  const [rpmHeadroom, setRpmHeadroom] = useState<number | null>(null)
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [openLogs, setOpenLogs] = useState<Set<string>>(new Set())

  const esRef = useRef<(() => void) | null>(null)
  const agentStartTimes = useRef<Record<string, number>>({})

  const connect = useCallback(() => {
    if (!studyId) return
    if (esRef.current) {
      esRef.current()
      esRef.current = null
    }
    esRef.current = subscribeToStudyEvents(studyId, (ev) => {
      setEvents((prev) => [...prev, ev])
      setStatus(ev.data.status)
      setConnected(true)
      const key = ev.data.status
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
    if (!studyId) return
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
  const currentStatus = latest ? latest.data.status : status

  const agentStatusFor = (key: string): StudyStatus | null => {
    const ev = [...events]
      .reverse()
      .find((e) => e.data.status.toLowerCase() === key.toLowerCase())
    return ev ? ev.data.status : null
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
    <Card className="w-full max-w-3xl bg-card border border-input shadow">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="flex items-center gap-2">
          <Activity className="h-5 w-5" />
          Multi-Agent Pipeline
        </CardTitle>
        <div className="flex items-center gap-2 px-2.5 py-1 rounded-md border text-xs font-medium">
          <div
            className={`h-2 w-2 rounded-full ${connected ? "bg-emerald-500 animate-pulse" : "bg-muted"}`}
          />
          <span className={cn("text-xs font-semibold", connected ? "text-emerald-600" : "text-muted-foreground")}>
            {connected ? "Live SSE" : "Disconnected"}
          </span>
        </div>
      </CardHeader>

      <CardContent className="space-y-2">
        {/* RPM meter row */}
        <div className="flex items-center gap-3 border-b pb-2">
          <div className="flex items-center gap-2 text-xs">
            <BarChart className="h-3.5 w-3.5" />
            <span className="font-medium">NIM RPM headroom</span>
          </div>
          <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
            <div
              className="h-full bg-primary transition-all duration-500"
              style={{
                width: rpmHeadroom
                  ? Math.min((rpmHeadroom / 40) * 100, 100)
                  : 0,
              }}
            />
          </div>
          <span className="text-xs font-mono font-medium w-16 text-right">
            {rpmHeadroom !== null ? `${rpmHeadroom}/40 RPM` : "–/40 RPM"}
          </span>
        </div>

        {/* Status pill */}
        {currentStatus && (
          <div className={`flex items-center gap-2 px-3 py-2 rounded-lg border ${STATUS_COLOR[currentStatus]}`}>
            <Bot className="h-3.5 w-3.5 shrink-0" />
            <span className="text-xs font-semibold uppercase tracking-wider">
              {currentStatus.replace(/_/g, " ")}
            </span>
          </div>
        )}

        {/* Compact vertical stepper */}
        <div className="relative space-y-0">
          <div className="absolute left-3 top-4 bottom-0 w-px bg-muted/50" />
          {AGENTS.map((agent) => {
            const agentStatus = agentStatusFor(agent.key)
            const isOpen = openLogs.has(agent.key)
            const colorClass = agentStatus
              ? STATUS_COLOR[agentStatus as StudyStatus]
              : "bg-muted text-muted-foreground"
            const iconDone = agentStatus === "COMPLETED"
            const Icon = agent.icon
            return (
              <div
                key={agent.key}
                className="relative group flex items-start gap-3 px-3 py-2"
              >
                {/* Connector line above/below */}
                <div className="absolute left-4 top-8 bottom-0 w-px bg-muted/30 hidden sm:block" />
                {/* Status icon */}
                <div className="relative z-10 flex shrink-0 items-center justify-center h-7 w-7 rounded-full bg-card border border-input">
                  {iconDone ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Icon className="h-3.5 w-3.5" aria-label={agent.label} />
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-foreground truncate">
                        {agent.label}
                      </span>
                      <span
                        className={cn(
                          "px-2 py-0.5 rounded text-[10px] font-bold",
                          colorClass,
                        )}
                      >
                        {agentStatus ? agentStatus.replace(/_/g, " ") : "Idle"}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-muted-foreground">
                      {durationFor(agent.key)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => toggleLogs(agent.key)}
                      className="text-[10px] font-medium text-primary hover:underline"
                    >
                      {isOpen ? "Hide log" : "Show log"}
                    </button>
                    <Terminal className="h-3 w-3 text-muted-foreground shrink-0" />
                  </div>
                </div>
                {isOpen && (
                  <div className="flex-1 mt-1 pl-10">
                    <div className="rounded-md border border-muted/50 bg-muted/40 p-2 text-[10px] font-mono text-muted-foreground">
                      {agentStatus
                        ? `last event: ${agentStatus.replace(/_/g, " ")}`
                        : "no events yet"}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {/* Event list (compact) */}
        <div className="space-y-1 max-h-[220px] overflow-y-auto pr-2 pt-1">
          {events.length === 0 ? (
            <div className="text-xs text-muted-foreground text-center py-3">
              Waiting for agent telemetry…
            </div>
          ) : (
            events.slice().reverse().map((ev, idx) => (
              <div
                key={idx}
                className="flex items-start gap-1.5 px-2 py-1 rounded-lg border border-muted/50 text-[10px]"
              >
                <div className="h-5 w-5 shrink-0 rounded-full bg-muted flex items-center justify-center text-[9px] font-bold">
                  {ev.data.status.charAt(0)}
                </div>
                <div className="flex-1 space-y-0">
                  <div className="flex items-center gap-1">
                    <span className="font-medium text-xs">
                      {AGENT_LABELS[ev.data.status.toLowerCase()] ??
                        ev.data.status}
                    </span>
                    <Clock className="h-2.5 w-2.5 text-muted-foreground" />
                    <span className="text-[9px] text-muted-foreground">
                      {new Date().toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  <div className="text-muted-foreground text-xs">
                    Study {(ev.data.study_id ?? "").slice(0, 8)} —
                    {ev.data.status}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </CardContent>

      <CardFooter className="pt-2">
        {!studyId ? (
          <Button variant="outline" size="sm" disabled>
            <Play className="h-3 w-3 mr-2" />
            Start a study to stream telemetry
          </Button>
        ) : (
          <Button variant="outline" size="sm" onClick={() => connect()}>
            <Zap className="h-3 w-3 mr-2" />
            Reconnect
          </Button>
        )}
        {error && (
          <div className="text-xs text-destructive flex items-center gap-1">
            <AlertTriangle className="h-3 w-3" />
            {error}
          </div>
        )}
      </CardFooter>
    </Card>
  )
}
