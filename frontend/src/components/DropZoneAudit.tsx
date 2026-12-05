"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  Upload,
  AlertCircle,
  ChevronRight,
  FileText,
  RefreshCw,
  X,
  CheckCircle,
  CircleAlert,
  Database,
  Layers,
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
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { createStudy, getStudy, StudyStatus, type StudyState } from "@/lib/api"
import { cn } from "@/lib/utils"

const REQUIRED_DECKS = [
  { key: "RUNSPEC", label: "RUNSPEC", hint: ".DATA" },
  { key: "GRID", label: "GRID", hint: ".GRDECL / .INC" },
  { key: "PROPS", label: "PROPS", hint: "PVT / rock tables" },
  { key: "SOLUTION", label: "SOLUTION", hint: "" },
  { key: "SCHEDULE", label: "SCHEDULE", hint: "wells / controls" },
]

// Hint keywords used to heuristically validate each deck from the audit report.
const DECK_HINTS: Record<string, string[]> = {
  RUNSPEC: [".data"],
  GRID: [".grdecl", ".inc"],
  PROPS: ["pvt", "rock", "relperm"],
  SOLUTION: [],
  SCHEDULE: ["schedule", ".sch"],
}

const ACCEPTED_FORMATS = [".DATA", ".INC", ".GRDECL", ".CSV", ".PDF"]

interface DropZoneAuditProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onStudyCreated?: (studyId: string) => void
}

export function DropZoneAudit({
  open,
  onOpenChange,
  onStudyCreated,
}: DropZoneAuditProps) {
  const [studyId, setStudyId] = useState<string | null>(null)
  const [status, setStatus] = useState<StudyStatus | null>(null)
  const [study, setStudy] = useState<StudyState | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [gapFiles, setGapFiles] = useState<File[]>([])
  const [dragActive, setDragActive] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const gapFileInputRef = useRef<HTMLInputElement>(null)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const clearPoll = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current)
      pollRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => clearPoll()
  }, [clearPoll])

  // Reset study state when the modal closes so a fresh intake starts each time.
  useEffect(() => {
    if (!open) {
      clearPoll()
      setStudyId(null)
      setStatus(null)
      setStudy(null)
      setError(null)
      setGapFiles([])
    }
  }, [open, clearPoll])

  const startPolling = useCallback((id: string) => {
    clearPoll()
    pollRef.current = setInterval(async () => {
      try {
        const data = await getStudy(id)
        setStudy(data)
        setStatus(data.status)
        if (
          data.status === "COMPLETED" ||
          data.status === "FAILED" ||
          data.status === "AWAITING_GAPS"
        ) {
          clearPoll()
        }
      } catch {
        // Polling errors are non-fatal.
      }
    }, 2000)
  }, [clearPoll])

  const handleDrop = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return
      setDragActive(false)
      setUploading(true)
      setError(null)
      try {
        const result = await createStudy(files[0])
        setStudyId(result.study_id)
        setStatus(result.status)
        onStudyCreated?.(result.study_id)
        startPolling(result.study_id)
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed")
      } finally {
        setUploading(false)
      }
    },
    [startPolling, onStudyCreated],
  )

  const handleBrowse = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (e.target.files) handleDrop(Array.from(e.target.files))
    },
    [handleDrop],
  )

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setDragActive(true)
  }, [])
  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setDragActive(false)
  }, [])

  const handleSubmitGaps = useCallback(async () => {
    if (!studyId || gapFiles.length === 0) return
    setUploading(true)
    try {
      const form = new FormData()
      for (const f of gapFiles) {
        form.append("files", f)
      }
      form.append("study_id", studyId)
      const res = await fetch(
        `${"http://localhost:8000"}/studies/${encodeURIComponent(studyId)}/gaps`,
        { method: "POST", body: form },
      )
      if (!res.ok) {
        const text = await res.text().catch(() => "")
        throw new Error(`Gap submission failed (${res.status}): ${text}`)
      }
      setUploading(false)
      const updated = await getStudy(studyId)
      setStudy(updated)
      setStatus(updated.status)
      setGapFiles([])
      startPolling(studyId)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit missing files")
      setUploading(false)
    }
  }, [studyId, gapFiles, startPolling])

  const missingFiles = study?.audit_report?.missing_files ?? []
  const foundFiles = study?.audit_report?.found_files ?? []

  const deckPresent = (key: string): boolean | null => {
    const hints = DECK_HINTS[key] ?? []
    if (hints.length === 0) return null
    return foundFiles.some((f) =>
      hints.some((h) => f.toLowerCase().includes(h)),
    )
  }

  const deckBadge = (key: string) => {
    const present = deckPresent(key)
    const isMissing = missingFiles.some((f) =>
      DECK_HINTS[key]?.some((h) => f.toLowerCase().includes(h)),
    )
    if (isMissing) return { label: "Missing", class: "text-rose-400 bg-rose-500/10 border-rose-500/20" }
    if (present === true) return { label: "Validated", class: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20" }
    if (present === false) return { label: "Pending", class: "text-slate-400 bg-slate-500/10 border-slate-500/20" }
    return { label: "Pending", class: "text-slate-400 bg-slate-500/10 border-slate-500/20" }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          "glass max-w-2xl border border-glass-border shadow-2xl",
          "bg-panel text-foreground",
        )}
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary shadow-lg shadow-primary/20">
                <Upload className="h-4 w-4" />
              </div>
              <div>
                <DialogTitle className="text-sm font-semibold tracking-tight">
                  Field Data Intake &amp; Audit
                </DialogTitle>
                <DialogDescription className="text-[10px] text-muted-foreground">
                  Drag and drop a reservoir deck package. Accepted:
                  .DATA .INC .GRDECL .CSV .PDF
                </DialogDescription>
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              <X className="h-4 w-4" />
            </Button>
          </div>

          {/* Accepted format badges */}
          <div className="flex flex-wrap gap-1">
            {ACCEPTED_FORMATS.map((fmt) => (
              <span
                key={fmt}
                className="inline-flex items-center rounded-md border border-glass-border bg-panel/50 px-2 py-0.5 text-[9px] font-mono font-semibold text-muted-foreground"
              >
                {fmt}
              </span>
            ))}
          </div>

          {/* Drag-and-drop intake zone */}
          <div
            className={cn(
              "relative border rounded-xl p-6 text-center transition-colors cursor-pointer flex flex-col items-center justify-center gap-2",
              dragActive
                ? "border-primary bg-primary/10 border-primary/40"
                : "border-glass-border bg-panel/40 hover:border-primary/50",
            )}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={(e) => {
              e.preventDefault()
              handleDrop(Array.from(e.dataTransfer.files))
            }}
            onClick={handleBrowse}
          >
            <Upload className="mx-auto h-10 w-10 text-muted-foreground" />
            <p className="text-sm font-medium">
              {dragActive ? "Drop files here…" : "Drop deck files here"}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              or click to browse
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,.data,.inc,.grdecl,.csv,.pdf,.txt"
              multiple
              className="hidden"
              onChange={handleFileInputChange}
            />
          </div>

          {uploading && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <RefreshCw className="h-3 w-3 animate-spin" />
              Uploading and auditing…
            </div>
          )}

          {error && (
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/20 p-3 text-[11px] text-rose-400 flex items-center gap-2">
              <AlertCircle className="h-3 w-3" />
              {error}
            </div>
          )}

          <Separator className="my-3" />

          {/* Deck completeness checklist */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
              <span>Deck completeness checklist</span>
              <span className="font-mono">
                {status === "AWAITING_GAPS"
                  ? "Gaps detected"
                  : status === "COMPLETED"
                  ? "Complete"
                  : "Auditing…"}
              </span>
            </div>
            {REQUIRED_DECKS.map((item) => {
              const badge = deckBadge(item.key)
              return (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-3 px-2 py-1.5 rounded hover:bg-panel/50"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs">{item.label}</span>
                    {item.hint && (
                      <span className="text-[9px] font-mono text-muted-foreground">
                        {item.hint}
                      </span>
                    )}
                  </div>
                  <span
                    className={cn(
                      "px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border",
                      badge.class,
                    )}
                  >
                    {badge.label}
                  </span>
                </div>
              )
            })}
          </div>

          {/* Validated sections (GRID, PROPS, SOLUTION) + blocks */}
          {study && (
            <div className="mt-2 pt-2 border-t border-glass-border space-y-1">
              <div className="flex items-center justify-between text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                <span>Validated sections</span>
                <span className="font-mono">
                  {study.audit_report?.is_complete ? "All present" : "Partial"}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {["GRID", "PROPS", "SOLUTION"].map((section) => {
                  const badge = deckBadge(section)
                  return (
                    <div
                      key={section}
                      className={cn(
                        "rounded p-1.5 border border-glass-border bg-panel/50",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[9px] font-semibold text-muted-foreground">
                          {section}
                        </span>
                        <span
                          className={cn(
                            "px-1 py-0.5 rounded text-[8px] font-mono font-bold border",
                            badge.class,
                          )}
                        >
                          {badge.label}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
              <div className="mt-1 flex items-center gap-2 text-[9px] text-muted-foreground">
                <Layers className="h-3 w-3 shrink-0" />
                <span>
                  {foundFiles.length} block(s) ingested • SHA256 tracked
                </span>
              </div>
            </div>
          )}

          {/* Amber alert: missing INCLUDE files with targeted single-file upload */}
          {status === "AWAITING_GAPS" && missingFiles.length > 0 && (
            <Card className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/5">
              <CardHeader className="p-3 flex items-start gap-2">
                <CircleAlert className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <CardTitle className="text-xs font-semibold text-amber-400 mb-0.5">
                    Missing INCLUDE file(s)
                  </CardTitle>
                  <CardDescription className="text-[9px] text-amber-300">
                    Upload the missing file(s) below to unblock the study.
                  </CardDescription>
                </div>
              </CardHeader>
              <CardContent className="p-3 pt-1">
                <ul className="text-[9px] font-mono text-amber-200 list-disc pl-4 space-y-0.5">
                  {missingFiles.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              </CardContent>
              <CardFooter className="pt-2 pb-3">
                <div className="flex items-center gap-2">
                  <input
                    type="file"
                    multiple
                    className="hidden"
                    ref={gapFileInputRef}
                    onChange={(e) => {
                      if (e.target.files) setGapFiles(Array.from(e.target.files))
                    }}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => gapFileInputRef.current?.click()}
                    disabled={uploading}
                    className="w-auto text-[10px] px-2"
                  >
                    <FileText className="h-3 w-3 mr-1" />
                    Upload missing file(s)
                  </Button>
                  {gapFiles.length > 0 && (
                    <span className="text-xs text-muted-foreground">
                      {gapFiles.length} selected
                    </span>
                  )}
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={handleSubmitGaps}
                    disabled={gapFiles.length === 0 || uploading}
                    className="text-[10px] px-2"
                  >
                    Submit
                  </Button>
                </div>
              </CardFooter>
            </Card>
          )}

          {/* Study created confirmation */}
          {studyId && status === "COMPLETED" && (
            <div className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 flex items-center gap-2">
              <CheckCircle className="h-4 w-4 text-emerald-400 shrink-0" />
              <div className="text-xs text-emerald-300">
                Study <span className="font-mono">{studyId.slice(0, 8)}</span>{" "}
                audited and validated.
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
