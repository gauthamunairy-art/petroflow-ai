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
  const [studyId, setStudyId] = useState<string | null>(null)
  const [dropZoneOpen, setDropZoneOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [deckView, setDeckView] = useState<"economics" | "physics">(
    "economics",
  )
  const [nimRpm, setNimRpm] = useState<{ current: number; max: number }>({
    current: 0,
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
    <div className="h-screen flex flex-col overflow-hidden bg-background text-foreground">
      {/* ===================== TOP COMMAND BAR (h-14) ===================== */}
      <header
        className="h-14 sticky top-0 z-50 border-b border-input bg-background/80 backdrop-blur-md supports-[backdrop-blur]:bg-background/60 flex items-center justify-between px-4 shrink-0"
      >
        {/* Left: branding + study selector + actions */}
        <div className="flex items-center gap-3">
          {/* PetroFlow AI monogram */}
          <div className="h-7 w-7 rounded-md bg-primary flex items-center justify-center text-primary-foreground shadow-lg shadow-primary/20">
            <span className="text-[10px] font-black tracking-tighter">PF</span>
          </div>
          <div className="flex flex-col items-start gap-0.5">
            <div className="text-xs font-bold tracking-tight text-foreground">
              PetroFlow AI
            </div>
            <div className="w-px h-3 bg-input mx-1" />
          </div>

          {/* Study Selector dropdown */}
          <div className="flex items-center gap-2 border border-input rounded-md bg-card px-2.5 py-1 text-xs">
            <span className="font-mono text-[10px] text-muted-foreground">
              Study
            </span>
            <select
              className="bg-transparent border-none text-xs text-foreground focus:ring-0 w-32 appearance-none cursor-pointer"
              defaultValue="none"
              onChange={(e) => {
                const v = e.target.value
                if (v === "new") {
                  setStudyId(null)
                  setExportOpen(false)
                } else {
                  setStudyId(v)
                }
              }}
            >
              <option value="none">— Select field —</option>
              {DEMO_FIELDS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
            <ChevronDown className="h-3 w-3 text-muted-foreground pointer-events-none" />
          </div>

          {/* Load Demo Field CTA */}
          <Button size="sm" onClick={() => setStudyId("spe9")} className="px-2.5">
            <Play className="h-3 w-3 mr-1.5" />
            Load Demo Field
          </Button>

          {/* + New Study (opens View 3 DropZoneAudit dialog) */}
          <Button
            size="sm"
            variant="outline"
            onClick={() => setDropZoneOpen(true)}
            className="px-2.5"
          >
            <Plus className="h-3 w-3 mr-1.5" />
            <span className="font-semibold">+ New Study</span>
          </Button>
        </div>

        {/* Right: status + quota + export + copilot */}
        <div className="flex items-center gap-3 ml-auto">
          {/* Live Study Status badge */}
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-input bg-card">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="font-mono text-[10px] text-muted-foreground">
              Live
            </span>
            <span
              className={cn(
                "font-mono text-[10px]",
                studyId ? "text-foreground font-medium" : "text-muted-foreground",
              )}
            >
              {studyId ? studyId.slice(0, 8) : "—"}
            </span>
          </div>

          {/* NIM API Quota Pill (wired to /readyz) */}
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-input bg-card">
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                nimRpm.current >= nimRpm.max * 0.8
                  ? "bg-rose-500 animate-pulse"
                  : "bg-cyan-500",
              )}
            />
            <span className="font-mono text-[10px] text-muted-foreground">
              NIM Quota
            </span>
            <span className="font-mono text-[10px] text-foreground font-medium">
              {nimRpm.current} / {nimRpm.max} RPM
            </span>
          </div>

          {/* Export Menu dropdown */}
          <div className="relative inline-block">
            <Button size="sm" variant="outline" className="px-2.5">
              <Monitor className="h-3 w-3 mr-1.5" />
              Export
              <ChevronDown className="ml-1 h-3 w-3" />
            </Button>
            <div className="absolute right-0 mt-2 w-48 bg-popover border border-input rounded-md shadow-lg p-2 hidden">
              <div className="flex items-center gap-2 px-3 py-2 text-xs border-b border-input">
                <Download className="h-3.5 w-3.5 text-primary" />
                <span className="font-medium">Dataset (.CSV)</span>
              </div>
              <div className="flex items-center gap-2 px-3 py-2 text-xs">
                <FileText className="h-3.5 w-3.5 text-primary" />
                <span className="font-medium">PDF Brief</span>
              </div>
              <div className="flex items-center gap-2 px-3 py-2 text-xs">
                <Monitor className="h-3.5 w-3.5 text-primary" />
                <span className="font-medium">Snapshot (.PNG)</span>
              </div>
            </div>
          </div>

          {/* What-If Copilot drawer toggle */}
          <Button
            size="sm"
            onClick={() => setCopilotOpen(true)}
            disabled={!studyId}
            className="px-2.5"
          >
            <Sparkles className="h-3 w-3 mr-1.5" />
            What-If Copilot
          </Button>
        </div>
      </header>

      {/* ===================== BODY ===================== */}
      <div className="flex flex-1 overflow-hidden relative">
        {/* LEFT RAIL (w-80): DropZoneAudit + AgentTimeline */}
        <aside
          className="w-80 fixed top-14 h-full overflow-y-auto border-r border-input bg-card shrink-0 z-40 flex flex-col gap-4 p-4 text-sm"
        >
          <DropZoneAudit
            open={dropZoneOpen}
            onOpenChange={setDropZoneOpen}
            onStudyCreated={setStudyId}
          />
          <AgentTimeline studyId={studyId ?? undefined} />
        </aside>

        {/* MAIN WORKSPACE (flex-1 ml-80): 58% 3D + 42% analytics */}
        <main className="flex-1 ml-80 overflow-hidden flex flex-col min-w-0">
          {/* Center-Top 3D WebGL Viewport = Reservoir3DView, 58% height */}
          <div className="h-[58%] min-h-0 border-b border-input overflow-hidden relative">
            <Reservoir3DView studyId={studyId} />
          </div>
          {/* Bottom Analytics Deck = tabbed EconomicsCharts / SubsurfacePhysicsTab, 42% height */}
          <div className="h-[42%] min-h-0 overflow-hidden flex flex-col">
            {/* Deck view toggle */}
            <div className="flex items-center justify-between border-b border-input px-3 py-1 bg-muted/50">
              <div className="flex gap-1">
                <button
                  onClick={() => setDeckView("economics")}
                  className={cn(
                    "flex items-center gap-1 px-3 py-1 rounded-md text-xs font-medium transition-colors",
                    deckView === "economics"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                  )}
                >
                  <ActivityIcon className="h-3 w-3" />
                  Economics
                </button>
                <button
                  onClick={() => setDeckView("physics")}
                  className={cn(
                    "flex items-center gap-1 px-3 py-1 rounded-md text-xs font-medium transition-colors",
                    deckView === "physics"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                  )}
                >
                  <FlameIcon className="h-3 w-3" />
                  Physics
                </button>
              </div>
              <span className="text-[9px] font-mono text-muted-foreground">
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
