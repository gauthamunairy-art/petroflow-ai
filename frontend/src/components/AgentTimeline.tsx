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

const AGENT_LABELS: Record<string, string> = {
  intake: "Data Intake & Audit Agent",
  audit: "Audit Review",
  doe: "DOE & Simulation Agent",
  surrogate: "Surrogate Modeling Agent",
  optimizer: "Optimization & Economics Agent",
  critic: "QA / Self-Healing Critic Agent",
  reporting: "Reporting Agent",
}

const STATUS_COLOR: Record<StudyStatus, string> = {
  INTAKE: "bg-muted text-muted-foreground",
  AUDIT: "bg-primary/10 text-primary border border-primary/20",
  AWAITING_GAPS: "bg-amber/10 text-amber-800 border border-amber/20",
  DOE_SAMPLING: "bg-blue/10 text-blue-800 border border-blue/20",
  SURROGATE_TRAINING: "bg-purple/10 text-purple-800 border border-purple/20",
  OPTIMIZATION: "bg-indigo/10 text-indigo-800 border border-indigo/20",
  PHYSICS_VALIDATION: "bg-cyan/10 text-cyan-800 border border-cyan/20",
  REPORTING: "bg-orange/10 text-orange-800 border border-orange/20",
  COMPLETED: "bg-emerald/10 text-emerald-800 border border-emerald/20",
  FAILED: "bg-destructive/10 text-destructive border border-destructive/20",
}

export function AgentTimeline({ studyId }: { studyId?: string | null }) {
  const [events, setEvents] = useState<StudyEvent[]>([])
  const [status, setStatus] = useState<StudyStatus | null>(null)
  const [rpmHeadroom, setRpmHeadroom] = useState<number | null>(null)
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const esRef = useRef<(() => void) | null>(null)

  const connect = useCallback(() => {
    if (!studyId) return
    // Unsubscribe previous
    if (esRef.current) {
      esRef.current()
      esRef.current = null
    }
    esRef.current = subscribeToStudyEvents(studyId, (ev) => {
      setEvents((prev) => [...prev, ev])
      setStatus(ev.data.status)
      setConnected(true)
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

  // Periodically fetch RPM headroom from /readyz
  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const data = await readyz()
        const maxRpm = data.settings?.max_rpm ?? 35
        setRpmHeadroom(maxRpm)
      } catch {
        // Silent
      }
    }, 5000)
    return () => clearInterval(timer)
  }, [])

  // HTTP polling fallback for status updates when SSE (EventSource) does not
  // deliver events reliably (e.g. headless Chromium cross-origin). Keeps the
  // AgentTimeline status pill in sync with the backend.
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => {
    if (!studyId) return
    // Start polling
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

  return (
    <Card className="w-full max-w-3xl">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="flex items-center gap-2">
          <Activity className="h-5 w-5" />
          Agent Timeline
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
              style={{ width: rpmHeadroom ? Math.min((rpmHeadroom / 40) * 100, 100) : 0 }}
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

        {/* Event list */}
        <div className="space-y-2 max-h-[300px] overflow-y-auto pr-2">
          {events.length === 0 ? (
            <div className="text-xs text-muted-foreground text-center py-4">
              Waiting for agent telemetry…
            </div>
          ) : (
            events.slice().reverse().map((ev, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2 px-2 py-1.5 rounded-lg border border-muted/50 text-xs"
              >
                <div className="h-6 w-6 shrink-0 rounded-full bg-muted flex items-center justify-center text-[10px] font-bold">
                  {ev.data.status.charAt(0)}
                </div>
                <div className="flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium">
                      {AGENT_LABELS[ev.data.status.toLowerCase()] ?? ev.data.status}
                    </span>
                    <Clock className="h-3 w-3 text-muted-foreground" />
                    <span className="text-[10px] text-muted-foreground">
                      {new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                  <div className="text-muted-foreground">
                    Study {(ev.data.study_id ?? "").slice(0, 8)} — {ev.data.status}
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
