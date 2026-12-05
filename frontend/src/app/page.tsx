"use client"

import { useEffect, useState } from "react"
import dynamic from "next/dynamic"
import {
  Sparkles,
  Play,
  Plus,
  Monitor,
  Download,
  FileText,
  ChevronDown,
  Upload,
  CheckCircle2,
  Circle,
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
import { DropZoneAudit } from "@/components/DropZoneAudit"
import { AgentTimeline } from "@/components/AgentTimeline"
import { CopilotDrawer } from "@/components/CopilotDrawer"
import { cn } from "@/lib/utils"
import { readyz } from "@/lib/api"

const Reservoir3DView = dynamic(
  () =>
    import("@/components/Reservoir3DView").then(
      (mod) => mod.Reservoir3DView,
    ),
  { ssr: false, loading: () => null },
)
const EconomicsCharts = dynamic(
  () =>
    import("@/components/EconomicsCharts").then((mod) => mod.EconomicsCharts),
  { ssr: false, loading: () => null },
)
const SubsurfacePhysicsTab = dynamic(
  () =>
    import("@/components/SubsurfacePhysicsTab").then(
      (mod) => mod.SubsurfacePhysicsTab,
    ),
  { ssr: false, loading: () => null },
)

const DEMO_FIELDS = [
  { label: "SPE9 Field", value: "spe9" },
  { label: "SPE1", value: "spe1" },
  { label: "+ New Study", value: "new" },
]

export default function Workbench() {
  const [copilotOpen, setCopilotOpen] = useState(false)
  const [studyId, setStudyId] = useState<string | null>("spe9")
  const [dropZoneOpen, setDropZoneOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [deckView, setDeckView] = useState<"economics" | "physics">(
    "economics",
  )
  const [nimRpm, setNimRpm] = useState<{ current: number; max: number }>({
    current: 12,
    max: 35,
  })

  // NIM Quota Gauge: poll /readyz for RPM headroom, wired to readyz()
  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const data = await readyz()
        const max = data.settings?.max_rpm ?? 35
        const nim: Record<string, unknown> = (data.nim ?? {}) as Record<
          string,
          unknown
        >
        const current =
          (nim.current_rpm ?? nim.rpm ?? nim.used ?? 0) as number
        setNimRpm({ current: Math.max(0, current), max })
      } catch {
        // Keep last known value when the gateway is unreachable.
      }
    }, 5000)
    return () => clearInterval(timer)
  }, [])

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-canvas text-foreground">
      {/* ===================== TOP COMMAND BAR (56px / h-14) ===================== */}
      <header className="h-14 sticky top-0 z-50 border-b border-glass-border bg-panel/90 backdrop-blur-md flex items-center justify-between px-4 shrink-0">
        {/* Left: branding + study selector + actions */}
        <div className="flex items-center gap-3">
          {/* PetroFlow AI monogram */}
          <div className="flex items-center gap-2">
            <div className="h-7 w-7 rounded-md bg-gradient-to-br from-sky-400 to-cyan-600 flex items-center justify-center text-canvas shadow-lg shadow-sky-500/20">
              <span className="text-[11px] font-black tracking-tighter">PF</span>
            </div>
            <span className="text-sm font-bold tracking-tight text-foreground">
              PetroFlow <span className="text-accent-cyan">AI</span>
            </span>
          </div>

          <div className="w-px h-4 bg-glass-border mx-0.5" />

          {/* Active Field Selector dropdown */}
          <div className="relative flex items-center gap-1.5 border border-glass-border rounded-md bg-canvas/70 px-2.5 py-1 text-xs">
            <select
              aria-label="Active field selector"
              className="bg-transparent border-none text-xs font-medium text-foreground focus:outline-none pr-5 appearance-none cursor-pointer"
              value={studyId === "spe9" || studyId === "spe1" ? studyId : "spe9"}
              onChange={(e) => {
                const v = e.target.value
                if (v === "new") {
                  setDropZoneOpen(true)
                } else {
                  setStudyId(v)
                }
              }}
            >
              {DEMO_FIELDS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
            <ChevronDown className="h-3 w-3 text-muted-foreground pointer-events-none absolute right-2" />
          </div>

          {/* Load Demo Field CTA */}
          <Button
            size="sm"
            onClick={() => setStudyId("spe9")}
            className="h-7 px-2.5 text-xs bg-primary text-primary-foreground hover:bg-primary/90"
          >
            <Play className="h-3 w-3 mr-1.5" />
            Load Demo
          </Button>

          {/* + New Study (opens View 3 DropZoneAudit dialog) */}
          <Button
            size="sm"
            variant="outline"
            onClick={() => setDropZoneOpen(true)}
            className="h-7 px-2.5 text-xs border-glass-border bg-canvas/50 hover:bg-accent"
          >
            <Plus className="h-3 w-3 mr-1" />
            <span className="font-semibold">+ New Study</span>
          </Button>
        </div>

        {/* Right: status + quota + export + copilot */}
        <div className="flex items-center gap-2.5 ml-auto">
          {/* Live Study Status badge */}
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-emerald-500/30 bg-emerald-500/10">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-mono text-[10px] font-medium text-emerald-300">
              {studyId ? (studyId === "spe9" ? "SPE9 Live" : studyId === "spe1" ? "SPE1 Live" : `Live ${studyId.slice(0, 8)}`) : "Standby"}
            </span>
          </div>

          {/* NIM API Quota Pill (wired to /readyz) */}
          <div className="flex items-center gap-2 px-2.5 py-1 rounded-full border border-emerald-500/30 bg-emerald-500/10">
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                nimRpm.current >= nimRpm.max * 0.8
                  ? "bg-rose-400 animate-pulse"
                  : "bg-emerald-400",
              )}
            />
            <span className="font-mono text-[10px] font-semibold text-emerald-300">
              NIM Quota
            </span>
            <span className="font-mono text-[10px] text-slate-200 tabular-nums">
              {nimRpm.current}/{nimRpm.max} RPM
            </span>
          </div>

          {/* Export Menu dropdown */}
          <div className="relative inline-block">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setExportOpen((v) => !v)}
              className="h-7 px-2.5 text-xs border-glass-border bg-canvas/50 hover:bg-accent"
            >
              <Download className="h-3 w-3 mr-1.5" />
              Export
              <ChevronDown className="ml-1 h-3 w-3" />
            </Button>
            {exportOpen && (
              <div className="absolute right-0 mt-1.5 w-44 rounded-lg border border-glass-border bg-panel shadow-2xl py-1 z-50">
                <button
                  type="button"
                  onClick={() => setExportOpen(false)}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-slate-200 hover:bg-accent text-left"
                >
                  <Download className="h-3.5 w-3.5 text-accent-cyan" />
                  <span>Dataset (.CSV)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setExportOpen(false)}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-slate-200 hover:bg-accent text-left"
                >
                  <FileText className="h-3.5 w-3.5 text-accent-cyan" />
                  <span>PDF Decision Brief</span>
                </button>
                <button
                  type="button"
                  onClick={() => setExportOpen(false)}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-slate-200 hover:bg-accent text-left"
                >
                  <Monitor className="h-3.5 w-3.5 text-accent-cyan" />
                  <span>3D Snapshot (.PNG)</span>
                </button>
              </div>
            )}
          </div>

          {/* What-If Copilot drawer toggle */}
          <Button
            size="sm"
            onClick={() => setCopilotOpen(true)}
            disabled={!studyId}
            className="h-7 px-2.5 text-xs bg-sky-500/15 text-sky-300 border border-sky-400/30 hover:bg-sky-500/25"
          >
            <Sparkles className="h-3 w-3 mr-1.5" />
            What-If Copilot
          </Button>
        </div>
      </header>

      {/* ===================== BODY ===================== */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* LEFT SIDEBAR (320px / w-80): Compact Intake Checklist + 6-Step Agent Pipeline */}
        <aside className="w-80 shrink-0 h-full overflow-y-auto border-r border-glass-border bg-panel p-3 flex flex-col gap-3 text-sm">
          {/* Compact drag-and-drop .DATA/.INC/.GRDECL intake checklist */}
          <div className="rounded-lg border border-glass-border bg-canvas/60 p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                Input Files
              </span>
              <button
                type="button"
                onClick={() => setDropZoneOpen(true)}
                className="text-[10px] font-mono text-accent-cyan hover:underline flex items-center gap-1"
              >
                <Upload className="h-2.5 w-2.5" />
                Upload / Audit
              </button>
            </div>
            <button
              type="button"
              onClick={() => setDropZoneOpen(true)}
              className="w-full rounded-md border border-dashed border-glass-border bg-panel/60 hover:border-sky-400/50 px-2.5 py-2 text-left transition-colors"
            >
              <div className="flex items-center gap-2 text-[11px] font-mono text-slate-300">
                <Upload className="h-3.5 w-3.5 text-accent-cyan shrink-0" />
                <span>.DATA / .INC / .GRDECL</span>
              </div>
              <p className="text-[10px] text-slate-400 mt-0.5 pl-5">
                Drop deck package or click to audit
              </p>
            </button>
            <div className="space-y-1 pt-0.5">
              {["RUNSPEC", "GRID", "PROPS", "SOLUTION", "SCHEDULE"].map((sec) => {
                const active = Boolean(studyId)
                return (
                  <div
                    key={sec}
                    className="flex items-center justify-between px-1.5 py-0.5 rounded text-[11px] font-mono"
                  >
                    <div className="flex items-center gap-2">
                      {active ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <Circle className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                      )}
                      <span className={active ? "text-slate-200" : "text-slate-400"}>
                        {sec}
                      </span>
                    </div>
                    <span
                      className={cn(
                        "text-[9px] px-1.5 py-0.5 rounded",
                        active
                          ? "text-emerald-400 bg-emerald-500/10"
                          : "text-slate-500 bg-slate-500/10",
                      )}
                    >
                      {active ? "OK" : "—"}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          <DropZoneAudit
            open={dropZoneOpen}
            onOpenChange={setDropZoneOpen}
            onStudyCreated={setStudyId}
          />
          <AgentTimeline studyId={studyId ?? undefined} />
        </aside>

        {/* MAIN WORKSPACE (flex-1): 58% 3D + 42% analytics */}
        <main className="flex-1 min-w-0 h-full overflow-hidden flex flex-col bg-canvas">
          {/* Center-Top 3D WebGL Viewport = Reservoir3DView, 58% height */}
          <div className="h-[58%] min-h-0 border-b border-glass-border overflow-hidden relative">
            <Reservoir3DView studyId={studyId} />
          </div>
          {/* Bottom Analytics Deck = tabbed EconomicsCharts / SubsurfacePhysicsTab, 42% height */}
          <div className="h-[42%] min-h-0 overflow-hidden flex flex-col bg-canvas">
            {/* Deck view toggle */}
            <div className="flex items-center justify-between border-b border-glass-border px-3 py-1 bg-panel/80 shrink-0">
              <div className="flex gap-1">
                <button
                  onClick={() => setDeckView("economics")}
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors",
                    deckView === "economics"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                  )}
                >
                  <ActivityIcon className="h-3 w-3" />
                  Economics &amp; Production
                </button>
                <button
                  onClick={() => setDeckView("physics")}
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors",
                    deckView === "physics"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                  )}
                >
                  <FlameIcon className="h-3 w-3" />
                  Subsurface Physics &amp; Well Engineering
                </button>
              </div>
              <span className="text-[10px] font-mono text-muted-foreground">
                {studyId ? `Study: ${studyId.slice(0, 8)}` : "— No study loaded —"}
              </span>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">
              {deckView === "economics" ? (
                <EconomicsCharts studyId={studyId} />
              ) : (
                <SubsurfacePhysicsTab studyId={studyId} />
              )}
            </div>
          </div>
        </main>
      </div>

      {/* RIGHT SLIDE-OVER DRAWER (What-If Copilot) */}
      <CopilotDrawer
        open={copilotOpen}
        onOpenChange={setCopilotOpen}
        studyId={studyId}
      />
    </div>
  )
}

function ActivityIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
    </svg>
  )
}

function FlameIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M8.5 3.5c1.5 1.5 2 3 2 4 0 2-2 4-2 6 0 2 2 2 2 4s-1 2-2 2c-3 0-3-3-3-6 0-3 2-4 2-6 0-1 0-2-1-2" />
    </svg>
  )
}
