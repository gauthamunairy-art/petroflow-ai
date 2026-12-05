"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Upload, AlertCircle, ChevronRight } from "lucide-react"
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

const REQUIRED_FILES = [
  { name: "RUNSPEC section (.DATA)", key: "RUNSPEC" },
  { name: "GRID section (.GRDECL/.INC)", key: "GRID" },
  { name: "PROPS section (PVT/rock tables)", key: "PROPS" },
  { name: "SOLUTION section", key: "SOLUTION" },
  { name: "SCHEDULE section (wells/controls)", key: "SCHEDULE" },
]

export function DropZoneAudit({
  onStudyCreated,
}: { onStudyCreated?: (studyId: string) => void } = {}) {
  const [studyId, setStudyId] = useState<string | null>(null)
  const [status, setStatus] = useState<StudyStatus | null>(null)
  const [study, setStudy] = useState<StudyState | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [gapDialogOpen, setGapDialogOpen] = useState(false)
  const [showChecklist, setShowChecklist] = useState(false)
  const [gapFiles, setGapFiles] = useState<File[]>([])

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
      setUploading(true)
      setError(null)
      try {
        const result = await createStudy(files[0])
        setStudyId(result.study_id)
        setStatus(result.status)
        setShowChecklist(true)
        onStudyCreated?.(result.study_id)
        startPolling(result.study_id)
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed")
      } finally {
        setUploading(false)
      }
    },
    [startPolling],
  )

  const handleSubmitGaps = useCallback(async () => {
    if (!studyId) return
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
      setGapDialogOpen(false)
      setGapFiles([])
      setUploading(false)
      const updated = await getStudy(studyId)
      setStudy(updated)
      setStatus(updated.status)
      startPolling(studyId)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit missing files")
      setUploading(false)
    }
  }, [studyId, gapFiles, startPolling])

  const missingFiles = study?.audit_report?.missing_files ?? []

  return (
    <Card className="w-full max-w-2xl">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Upload className="h-5 w-5" />
          Field Data Intake
        </CardTitle>
        <CardDescription>
          Drag and drop a .zip or folder of reservoir deck files (.DATA, .INC,
          .GRDECL, CSV, PDF). Required sections: RUNSPEC, GRID, PROPS,
          SOLUTION, SCHEDULE.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Drop zone */}
        <div
          className="border-2 border-dashed border-input rounded-xl p-8 text-center transition-colors hover:border-primary/50"
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            handleDrop(Array.from(e.dataTransfer.files))
          }}
        >
          <Upload className="mx-auto h-10 w-10 text-muted-foreground mb-2" />
          <p className="text-sm font-medium">Drop files here</p>
          <p className="text-xs text-muted-foreground mt-1">
            or click to browse
          </p>
          <input
            type="file"
            accept=".zip,.data,.inc,.grdecl,.csv,.pdf,.txt"
            multiple
            className="sr-only"
            onChange={(e) => {
              if (e.target.files) handleDrop(Array.from(e.target.files))
            }}
          />
        </div>

        {uploading && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            Uploading and auditing…
          </div>
        )}

        {error && (
          <div className="rounded-lg bg-destructive/10 border border-destructive/20 p-3 text-[12px] text-destructive flex items-center gap-2">
            <AlertCircle className="h-4 w-4" />
            {error}
          </div>
        )}

        {/* Required-data checklist */}
        {showChecklist && (
          <>
            <Separator className="my-2" />
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                <span>Required data checklist</span>
                <span className="font-mono text-xs">
                  {status === "AWAITING_GAPS" ? "Gaps detected" : "Auditing…"}
                </span>
              </div>
              {REQUIRED_FILES.map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-3 px-2 py-1.5 rounded hover:bg-muted/50"
                >
                  <span className="text-sm">{item.name}</span>
                  <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                </div>
              ))}
            </div>
          </>
        )}

        {/* Gap prompting action */}
        {status === "AWAITING_GAPS" && missingFiles.length > 0 && (
          <CardFooter className="pt-4">
            <Button
              variant="destructive"
              onClick={() => setGapDialogOpen(true)}
              className="w-full"
            >
              <AlertCircle className="h-4 w-4 mr-2" />
              Submit missing files ({missingFiles.length})
            </Button>
          </CardFooter>
        )}
      </CardContent>

      {/* Gap-prompting modal */}
      <Dialog open={gapDialogOpen} onOpenChange={setGapDialogOpen}>
        <DialogContent>
          <DialogTitle>Submit missing files</DialogTitle>
          <DialogDescription>
            Upload the missing file(s) reported by the intake audit to unblock
            the study. Missing: {missingFiles.join(", ")}.
          </DialogDescription>
          <div className="mt-4 space-y-2">
            <input
              type="file"
              multiple
              className="block w-full text-sm text-muted-foreground file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-primary file:text-primary-foreground hover:file:bg-primary/90"
              onChange={(e) => {
                if (e.target.files) setGapFiles(Array.from(e.target.files))
              }}
            />
            {gapFiles.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {gapFiles.length} file(s) selected
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
