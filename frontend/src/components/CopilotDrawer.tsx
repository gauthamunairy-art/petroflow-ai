"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  X,
  Send,
  Copy,
  Download,
  FileText,
  Bot,
  Sparkles,
  ChevronDown,
  Clock,
  TrendingUp,
  TrendingDown,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"

interface CopilotDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  studyId: string | null
}

const SUGGESTED_QUESTIONS = [
  "What if oil drops to $55/bbl?",
  "Why was well P-4 moved?",
  "What is the P50 NPV?",
  "Show me the tornado sensitivity drivers.",
  "Compare baseline vs. optimized NPV.",
]

// ---- Lightweight markdown sanitizer (DOMPurify-lite equivalent) ----
// NVIDIA_API_KEY never reaches the browser; all AI calls proxy through FastAPI.
// We still escape any HTML in model output and only allow a tiny, safe subset of
// markdown to be rendered as React elements — no raw dangerouslySetInnerHTML.

const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")

const renderMarkdown = (text: string): React.ReactNode => {
  // Normalise line endings and split into paragraph blocks.
  const blocks = text.replace(/\r\n/g, "\n").split(/\n\s*\n/)

  return (
    <>
      {blocks.map((block, i) => {
        const t = block.trim()
        if (!t) return null

        // Headings
        const h = t.match(/^(#{1,3})\s+(.*)$/)
        if (h) {
          const Tag =
            h[1].length === 1 ? "h3" : h[1].length === 2 ? "h4" : "h5"
          return (
            <Tag
              key={i}
              className="text-xs font-semibold text-foreground mb-1 tracking-tight"
            >
              {renderInline(h[2])}
            </Tag>
          )
        }

        // Bullet lists
        if (t.startsWith("- ") || t.startsWith("* ")) {
          const items = t
            .split(/\n/)
            .map((line) => line.replace(/^[-*]\s+/, "").trim())
            .filter(Boolean)
          return (
            <ul
              key={i}
              className="list-disc pl-4 space-y-1 text-sm text-muted-foreground mb-2"
            >
              {items.map((item, j) => (
                <li key={j}>{renderInline(item)}</li>
              ))}
            </ul>
          )
        }

        return (
          <p
            key={i}
            className="text-sm text-muted-foreground whitespace-pre-line mb-2"
          >
            {renderInline(t)}
          </p>
        )
      })}
    </>
  )
}

// Tiny HTML-escaped markdown tokenizer (DOMPurify-lite equivalent).
// Escapes all HTML, then re-emits only a safe subset: links, bold, italic, code.
const renderInline = (text: string): React.ReactNode => {
  const tokenRegex =
    /(\[[^\]]+\]\([^)]+\))|(\*\*.+?\*\*)|(\*.+?\*)|(`[^`]+`)/g
  const tokens: Array<{ type: "text" | "link" | "bold" | "italic" | "code"; value: string }> = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = tokenRegex.exec(text)) !== null) {
    const literal = text.slice(lastIndex, match.index)
    if (literal) tokens.push({ type: "text", value: literal })
    if (match[1]) tokens.push({ type: "link", value: match[0] })
    else if (match[2]) tokens.push({ type: "bold", value: match[0] })
    else if (match[3]) tokens.push({ type: "italic", value: match[0] })
    else if (match[4]) tokens.push({ type: "code", value: match[0] })
    lastIndex = tokenRegex.lastIndex
  }
  if (lastIndex < text.length) {
    tokens.push({ type: "text", value: text.slice(lastIndex) })
  }

  const nodes: React.ReactNode[] = []
  tokens.forEach((tok, i) => {
    switch (tok.type) {
      case "link": {
        const m = tok.value.match(/^\[([^\]]*)\]\(([^)]+)\)$/)
        if (m) {
          nodes.push(
            <a
              key={i}
              href={m[2]}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent-cyan underline underline-offset-2 hover:text-accent-cyan/80"
            >
              {escapeHtml(m[1])}
            </a>,
          )
        } else {
          nodes.push(escapeHtml(tok.value))
        }
        break
      }
      case "bold":
        nodes.push(
          <strong key={i} className="font-semibold text-foreground">
            {escapeHtml(tok.value.slice(2, -2))}
          </strong>,
        )
        break
      case "italic":
        nodes.push(
          <em key={i} className="text-accent-cyan">
            {escapeHtml(tok.value.slice(1, -1))}
          </em>,
        )
        break
      case "code":
        nodes.push(
          <code
            key={i}
            className="text-[9px] bg-muted/40 rounded px-1 py-0.5 font-mono text-accent-cyan"
          >
            {escapeHtml(tok.value.slice(1, -1))}
          </code>,
        )
        break
      default:
        nodes.push(escapeHtml(tok.value))
    }
  })
  return <span>{nodes}</span>
}

// ---- NPV / IRR delta card -------------------------------------------------
// Parses simple "NPV: $X / IRR: Y%" style delta lines from copilot answers.
const DELTA_RE = /(?:NPV|IRR)[^:\n]{0,40}?([+-]?\$?[\d,]+(?:\.\d+)?(?:\s*[%bbl/]?)?)/i

interface DeltaCardProps {
  label: string
  value: string
  delta: string
  up: boolean
}

const DeltaCard = ({ label, value, delta, up }: DeltaCardProps) => (
  <Card className="rounded-lg border border-glass-border bg-panel/60 p-3">
    <div className="flex items-center justify-between">
      <div>
        <div className="text-[9px] font-semibold text-muted-foreground uppercase tracking-wider">
          {label}
        </div>
        <div className="flex items-baseline gap-1 mt-0.5">
          <span className="text-sm font-mono font-bold text-foreground">{value}</span>
          <span
            className={cn(
              "text-[9px] font-mono font-bold",
              up ? "text-emerald-400" : "text-rose-400",
            )}
          >
            {up ? "+" : "−"}{delta}
          </span>
        </div>
      </div>
      <div className="h-5 w-5 rounded-full flex items-center justify-center">
        {up ? (
          <TrendingUp className="h-2.5 w-2.5 text-emerald-400" />
        ) : (
          <TrendingDown className="h-2.5 w-2.5 text-rose-400" />
        )}
      </div>
    </div>
  </Card>
)

export function CopilotDrawer({
  open,
  onOpenChange,
  studyId,
}: CopilotDrawerProps) {
  const [question, setQuestion] = useState("")
  const [answer, setAnswer] = useState<string | null>(null)
  const [nimTrace, setNimTrace] = useState<string | null>(null)
  const [nimExpanded, setNimExpanded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const messagesRef = useRef<HTMLDivElement>(null)

  const ask = useCallback(async () => {
    if (!question.trim() || !studyId) return
    setLoading(true)
    setError(null)
    setAnswer(null)
    setNimTrace(null)
    const currentQuestion = question
    try {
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
      if (data.nim_trace) setNimTrace(String(data.nim_trace))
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
  }, [answer, error, nimTrace])

  // Extract compact NPV/IRR deltas from the answer for delta cards.
  const deltaLines = answer ? answer.split(/\n/).filter((l) => DELTA_RE.test(l)) : []
  const deltas = deltaLines.map((line) => {
    const m = line.match(DELTA_RE)
    const label = line.split(":")[0]?.trim() || "Metric"
    const value = m ? m[1] : "—"
    const up = !line.toLowerCase().includes("down") && !line.includes("−") && !line.includes("-")
    return { label, value, delta: value, up }
  })

  return (
    <>
      {/* Backdrop */}
      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm"
          onClick={() => onOpenChange(false)}
        />
      )}

      <div
        className={cn(
          "fixed inset-y-0 right-0 z-50 flex flex-col w-full md:w-96",
          "glass border-l border-glass-border shadow-2xl",
          "transform transition-transform duration-300 ease-in-out",
          open ? "translate-x-0" : "translate-x-full",
        )}
      >
        <div className="flex flex-col h-full border-l border-glass-border bg-panel text-foreground">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-glass-border bg-panel/80 backdrop-blur-md">
          <div className="flex items-center gap-2">
            <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary shadow-lg shadow-primary/20">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="flex items-center gap-1 text-sm font-semibold">
                <Bot className="h-3.5 w-3.5" />
                What-If Copilot
              </CardTitle>
              <CardTitle className="text-[10px] text-muted-foreground font-medium">
                Engineering assistant for reservoir studies
              </CardTitle>
            </div>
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
            {!answer && !error && !loading && (
              <div className="flex flex-col items-center justify-center h-full text-center py-10">
                <div className="flex flex-col items-center gap-2 mb-4">
                  <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center">
                    <Bot className="h-5 w-5 text-primary" />
                  </div>
                  <p className="text-xs font-medium text-muted-foreground">
                    Ask a what-if question
                  </p>
                </div>
                <div className="text-xs text-muted-foreground max-w-xs">
                  Structured answers with collapsible NIM thinking traces.
                </div>
              </div>
            )}

            {loading && (
              <div className="flex gap-3 py-4">
                <div className="flex-shrink-0 h-8 w-8 rounded-full bg-primary flex items-center justify-center">
                  <Bot className="h-4 w-4" />
                </div>
                <div className="flex-1 rounded-lg bg-primary/10 p-3 border border-primary/20 animate-pulse">
                  <div className="h-3 bg-primary/40 rounded w-3/4 mb-2" />
                  <div className="h-3 bg-primary/40 rounded w-full" />
                </div>
              </div>
            )}

            {answer && (
              <>
                {/* Compact NPV / IRR delta cards */}
                {deltas.length > 0 && (
                  <div className="grid grid-cols-2 gap-2 mb-3">
                    {deltas.slice(0, 2).map((d, i) => (
                      <DeltaCard
                        key={i}
                        label={d.label}
                        value={d.value}
                        delta={d.delta}
                        up={d.up}
                      />
                    ))}
                  </div>
                )}

                <div className="flex gap-3">
                  <div className="flex-shrink-0 h-8 w-8 rounded-full bg-primary flex items-center justify-center">
                    <Bot className="h-4 w-4" />
                  </div>
                  <div className="flex-1 rounded-lg bg-primary/10 p-3 border border-primary/20">
                    <div className="flex items-center gap-1 text-[10px] font-bold text-primary mb-1">
                      <Clock className="h-3 w-3" />
                      PetroFlow Copilot
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {renderMarkdown(answer)}
                    </div>
                  </div>
                </div>

                {/* Collapsible NIM thinking trace */}
                {nimTrace && (
                  <div className="flex gap-3 mt-3">
                    <div className="flex-shrink-0 h-8 w-8 rounded-full bg-cyan-500/20 flex items-center justify-center">
                      <Clock className="h-4 w-4 text-cyan-500" />
                    </div>
                    <div className="flex-1 rounded-lg bg-cyan-500/5 p-3 border border-cyan-500/20">
                      <div className="flex items-center justify-between mb-2">
                        <button
                          onClick={() => setNimExpanded((v) => !v)}
                          className="flex items-center gap-1 text-[10px] font-bold text-cyan-500 hover:underline"
                        >
                          {nimExpanded ? (
                            <>
                              <ChevronDown className="h-3 w-3" /> Collapse NIM trace
                            </>
                          ) : (
                            <>
                              <ChevronDown className="h-3 w-3" rotate={180} /> Expand NIM thinking trace
                            </>
                          )}
                        </button>
                      </div>
                      <div
                        className={cn(
                          "text-[9px] font-mono text-cyan-400 leading-relaxed max-h-48 overflow-hidden",
                          nimExpanded ? "max-h-[200px]" : "max-h-12",
                        )}
                      >
                        {renderMarkdown(nimTrace)}
                      </div>
                    </div>
                  </div>
                )}

                {error && (
                  <div className="flex gap-3 py-4 mt-3">
                    <div className="flex-shrink-0 h-8 w-8 rounded-full bg-rose-500 flex items-center justify-center">
                      <X className="h-4 w-4" />
                    </div>
                    <div className="flex-1 rounded-lg bg-rose-500/10 p-3 border border-rose-500/20">
                      <div className="text-xs font-medium text-rose-400 mb-1">
                        Error
                      </div>
                      <div className="text-sm text-rose-400">{error}</div>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Suggested questions */}
            {!answer && !loading && !error && (
              <div className="p-3 border-b border-glass-border bg-panel/50">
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

            <Separator className="my-2" />

            {/* Input + export */}
            <div className="p-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && ask()}
                  placeholder="e.g. What if oil drops to $55/bbl?"
                  className="flex-1 rounded-lg border border-glass-border bg-panel px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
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
                  Reasoning through NIM…
                </p>
              )}
            </div>

            <CardFooter className="border-t border-glass-border pt-2 pb-2">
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
                  <Button variant="outline" size="sm" disabled={!answer}>
                    <Download className="h-3 w-3 mr-1.5" />
                    .DATA patch
                  </Button>
                  <Button variant="outline" size="sm" disabled={!answer}>
                    <FileText className="h-3 w-3 mr-1.5" />
                    PDF brief
                  </Button>
                  <Button variant="outline" size="sm" disabled={!answer}>
                    <Download className="h-3 w-3 mr-1.5" />
                    CSV
                  </Button>
                </div>
              </div>
              <p className="text-[9px] text-muted-foreground mt-2">
                All AI calls proxy through FastAPI. NVIDIA_API_KEY is never
                exposed to the browser.
              </p>
            </CardFooter>
          </div>
        </div>
        </div>
      </div>
    </>
  )
}
