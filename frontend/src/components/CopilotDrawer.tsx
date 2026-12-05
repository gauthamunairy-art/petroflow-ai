"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { X, Send, Copy, Download, FileText, Bot, Sparkles } from "lucide-react"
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

interface CopilotDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  studyId: string | null
}

export function CopilotDrawer({
  open,
  onOpenChange,
  studyId,
}: CopilotDrawerProps) {
  const [question, setQuestion] = useState("")
  const [answer, setAnswer] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const messagesRef = useRef<HTMLDivElement>(null)

  const SUGGESTED_QUESTIONS = [
    "What if oil drops to $55/bbl?",
    "Why did well P-4 move?",
    "What is the P50 NPV?",
    "Show me the tornado sensitivity drivers.",
    "Compare baseline vs. optimized NPV.",
  ]

  const ask = useCallback(async () => {
    if (!question.trim() || !studyId) return
    setLoading(true)
    setError(null)
    const currentQuestion = question
    try {
      // Proxy all AI calls through the backend; NVIDIA_API_KEY never reaches the client.
      const res = await fetch(
        `http://localhost:8000/studies/${encodeURIComponent(studyId)}/copilot/ask`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: currentQuestion }),
        },
      )
      if (!res.ok) {
        const text = await res.text().catch(() => "")
        throw new Error(`Copilot request failed (${res.status}): ${text}`)
      }
      const data = await res.json()
      setAnswer(data.answer ?? data.text ?? "No answer returned.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Copilot request failed")
    } finally {
      setLoading(false)
    }
  }, [question, studyId])

  useEffect(() => {
    if (messagesRef.current) {
      messagesRef.current.scrollTop = messagesRef.current.scrollHeight
    }
  }, [answer, error])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-0 bg-background max-w-lg h-[600px]">
        <div className="flex items-center justify-between p-4 border-b border-input">
          <div className="flex items-center gap-2">
            <Bot className="h-5 w-5" />
            <DialogTitle className="flex items-center gap-1">
              <Sparkles className="h-4 w-4" />
              What-If Copilot
            </DialogTitle>
          </div>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex flex-col h-full">
          {/* Conversation area */}
          <div
            ref={messagesRef}
            className="flex-1 overflow-y-auto p-4 space-y-3"
          >
            {answer && (
              <div className="flex gap-3">
                <div className="flex-shrink-0 h-8 w-8 rounded-full bg-primary flex items-center justify-center">
                  <Bot className="h-4 w-4" />
                </div>
                <div className="flex-1 rounded-lg bg-primary/10 p-3 border border-primary/20">
                  <div className="text-xs font-medium text-primary mb-1">
                    PetroFlow Copilot
                  </div>
                  <div className="text-sm text-muted-foreground">{answer}</div>
                </div>
              </div>
            )}
            {error && (
              <div className="flex gap-3">
                <div className="flex-shrink-0 h-8 w-8 rounded-full bg-destructive flex items-center justify-center">
                  <X className="h-4 w-4" />
                </div>
                <div className="flex-1 rounded-lg bg-destructive/10 p-3 border border-destructive/20">
                  <div className="text-xs font-medium text-destructive mb-1">
                    Error
                  </div>
                  <div className="text-sm text-destructive">{error}</div>
                </div>
              </div>
            )}
            {!answer && !error && (
              <div className="text-xs text-muted-foreground text-center py-8">
                Ask a what-if question about the study results.
              </div>
            )}
          </div>

          {/* Suggested questions */}
          {!answer && (
            <div className="p-3 border-b border-input bg-muted/50">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                Suggested
              </div>
              <div className="flex flex-wrap gap-2">
                {SUGGESTED_QUESTIONS.map((q) => (
                  <Button
                    key={q}
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setQuestion(q)
                      ask()
                    }}
                    className="text-xs text-left w-auto"
                  >
                    <FileText className="h-3 w-3 mr-1.5" />
                    {q}
                  </Button>
                ))}
              </div>
            </div>
          )}

          <Separator />

          {/* Input + export */}
          <div className="p-3">
            <div className="flex gap-2">
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && ask()}
                placeholder="e.g. What if oil drops to $55/bbl?"
                className="flex-1 rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                disabled={!studyId}
              />
              <Button
                variant="default"
                size="sm"
                onClick={ask}
                disabled={loading || !question.trim() || !studyId}
              >
                {loading ? null : <Send className="h-3 w-3" />}
              </Button>
            </div>
            {loading && (
              <p className="text-xs text-muted-foreground mt-2">
                Thinking…
              </p>
            )}
          </div>

          <CardFooter className="border-t pt-2 pb-2">
            <div className="flex items-center justify-between gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={!answer}
                onClick={() => {
                  if (answer) navigator.clipboard.writeText(answer)
                }}
              >
                <Copy className="h-3 w-3 mr-1.5" />
                Copy answer
              </Button>
              <div className="flex gap-1">
                <Button variant="outline" size="sm" disabled>
                  <Download className="h-3 w-3 mr-1.5" />
                  .DATA patch
                </Button>
                <Button variant="outline" size="sm" disabled>
                  <FileText className="h-3 w-3 mr-1.5" />
                  PDF brief
                </Button>
                <Button variant="outline" size="sm" disabled>
                  <Download className="h-3 w-3 mr-1.5" />
                  CSV
                </Button>
              </div>
            </div>
            <p className="text-[10px] text-muted-foreground mt-2">
              All AI calls proxy through FastAPI. NVIDIA_API_KEY is never
              exposed to the browser.
            </p>
          </CardFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}
