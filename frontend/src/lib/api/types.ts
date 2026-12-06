import { z } from "zod";

export type Tier =
  | "simulator"
  | "analytic_model"
  | "surrogate"
  | "correlation"
  | "measured"
  | "user_input"
  | "assumption"
  | "llm_extracted";

export type Validity = "inside" | "edge" | "outside" | "unknown";

export interface QuantityDto {
  value: number | number[] | null;
  unit: string;
  tier: Tier;
  method: string;
  method_version: string;
  validity: Validity;
  input_hashes: Record<string, string>;
  artifact_id: string | null;
  confirmed?: boolean;
  reason_missing?: string;
}

export type StudyStatus =
  | "CREATED"
  | "QC"
  | "AWAITING_DATA"
  | "RUNNING"
  | "AWAITING_APPROVAL"
  | "BLOCKED"
  | "FAILED"
  | "CANCELLED"
  | "COMPLETED"
  | "COMPLETED_WITH_WARNINGS";

export function normalizeStatus(raw: string | undefined | null): StudyStatus {
  const s = (raw ?? "CREATED").toUpperCase();
  switch (s) {
    case "INTAKE":
    case "CREATED":
      return "CREATED";
    case "AUDIT":
    case "QC":
      return "QC";
    case "AWAITING_GAPS":
    case "AWAITING_DATA":
      return "AWAITING_DATA";
    case "AWAITING_APPROVAL":
      return "AWAITING_APPROVAL";
    case "BLOCKED":
      return "BLOCKED";
    case "FAILED":
      return "FAILED";
    case "CANCELLED":
      return "CANCELLED";
    case "COMPLETED_WITH_WARNINGS":
      return "COMPLETED_WITH_WARNINGS";
    case "COMPLETED":
      return "COMPLETED";
    default:
      return "RUNNING";
  }
}

export const StudyViewSchema = z
  .object({
    study_id: z.string(),
    status: z.string(),
    name: z.string().optional(),
    owner: z.string().optional(),
    updated_at: z.string().optional(),
    unit_system: z.enum(["field", "metric"]).optional(),
    error: z.string().nullable().optional(),
    audit_report: z
      .object({
        is_complete: z.boolean().optional(),
        unit_system: z.string().optional(),
        missing_files: z.array(z.string()).optional(),
        warnings: z.array(z.string()).optional(),
        issues: z
          .array(
            z.object({
              severity: z.enum(["ERROR", "WARN", "INFO"]),
              file_line: z.string(),
              message: z.string(),
              suggested_fix: z.string().optional(),
            })
          )
          .optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    doe_runs: z.array(z.record(z.string(), z.unknown())).optional(),
    report: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .passthrough();

export type StudyView = z.infer<typeof StudyViewSchema>;

export interface ApiProblem {
  status: number;
  code: string;
  title: string;
  detail: string;
  request_id: string;
}

export interface TimeseriesPoint {
  day: number;
  fopr?: number | null;
  fwpr?: number | null;
  fwct?: number | null;
  fgpr?: number | null;
}

export interface TimeseriesResult {
  points: TimeseriesPoint[];
  unit_system: string;
  run_id: string;
}

export interface GridMeta {
  available: boolean;
  total_cells: number;
  active_cells: number;
  nx: number;
  ny: number;
  nz: number;
  unit_system: string;
  reason?: string | null;
}
