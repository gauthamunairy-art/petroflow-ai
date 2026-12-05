"use client"

import { useState } from "react"
import { Plus, Layout, Timer, Filter } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { DropZoneAudit } from "@/components/DropZoneAudit"
import { AgentTimeline } from "@/components/AgentTimeline"
import { Reservoir3DView } from "@/components/Reservoir3DView"
import { EconomicsCharts } from "@/components/EconomicsCharts"
import { CopilotDrawer } from "@/components/CopilotDrawer"
import { cn } from "@/lib/utils"

export default function Home() {
  const [studyId, setStudyId] = useState<string | null>(null)
  const [copilotOpen, setCopilotOpen] = useState(false)

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b border-input bg-background/50 backdrop-blur-backdrop">
        <div className="flex items-center justify-between gap-4 px-6 py-3">
          <div className="flex items-center gap-2">
            <div className="h-8 w-8 rounded-lg bg-primary flex items-center justify-center">
              <Plus className="h-4 w-4 text-primary-foreground" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight">PetroFlow AI</div>
              <div className="text-xs text-muted-foreground">
                Reservoir Simulation Dashboard
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <div className="flex items-center gap-1">
              <Timer className="h-3 w-3" />
              <span>Dark-first • 60 FPS</span>
            </div>
            <div className="w-px h-3 bg-muted" />
            <div className="flex items-center gap-1">
              <Filter className="h-3 w-3" />
              <span>ECharts canvas • Three.js</span>
            </div>
          </div>
        </div>
      </header>

      <main className="px-6 py-8 space-y-8">
        {/* Hero / intake row */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left column: Intake + Timeline */}
          <div className="lg:col-span-5 space-y-6">
            <DropZoneAudit onStudyCreated={setStudyId} />
            <div className="space-y-6">
              <AgentTimeline studyId={studyId ?? undefined} />
              <Card className="overflow-hidden">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Layout className="h-4 w-4" />
                    Study Status
                  </CardTitle>
                  <CardDescription>
                    Current study: {studyId ? studyId.slice(0, 8) : "—"}
                  </CardDescription>
                </CardHeader>
                <CardContent className="py-4">
                  <div className="text-center py-6 text-muted-foreground">
                    {studyId ? (
                      <>
                        <p className="text-sm font-medium">Study active</p>
                        <p className="text-xs mt-1">
                          Streamed via SSE to Agent Timeline
                        </p>
                      </>
                    ) : (
                      <p>Upload a field data package to begin.</p>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>

          {/* Right column: 3D view + charts */}
          <div className="lg:col-span-7 space-y-6">
            <Reservoir3DView />
            <EconomicsCharts />
          </div>
        </div>

        {/* Copilot drawer trigger */}
        <div className="flex justify-end">
          <Button
            onClick={() => setCopilotOpen(true)}
            disabled={!studyId}
            className="w-auto"
          >
            <Filter className="h-3 w-3 mr-2" />
            Open What-If Copilot
          </Button>
        </div>

        <CopilotDrawer
          open={copilotOpen}
          onOpenChange={setCopilotOpen}
          studyId={studyId}
        />
      </main>

      <footer className="border-t border-input bg-muted/20 px-6 py-4">
        <p className="text-xs text-muted-foreground">
          PetroFlow AI — All AI calls proxy through FastAPI. NVIDIA_API_KEY is
          never exposed to the client.
        </p>
      </footer>
    </div>
  )
}
