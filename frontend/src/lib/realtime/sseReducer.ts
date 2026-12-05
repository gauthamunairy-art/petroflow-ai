import { normalizeStatus, StudyStatus, StudyView } from "../api/types";

export interface StatusEvent {
  study_id: string;
  status: string;
  report?: Record<string, unknown> | null;
  error?: string | null;
  nim_rpm?: number;
}

export function isPausedOrTerminal(status: StudyStatus): boolean {
  return (
    status === "AWAITING_DATA" ||
    status === "AWAITING_APPROVAL" ||
    status === "BLOCKED" ||
    status === "FAILED" ||
    status === "CANCELLED" ||
    status === "COMPLETED" ||
    status === "COMPLETED_WITH_WARNINGS"
  );
}

export function applyStatusEvent(prev: StudyView | null, ev: StatusEvent): StudyView {
  if (prev && prev.study_id !== ev.study_id) return prev;
  const base: StudyView = prev ?? { study_id: ev.study_id, status: ev.status, error: null };
  const next: StudyView = {
    ...base,
    status: ev.status,
    error: ev.error ?? null,
  };
  if (ev.report != null) {
    next.report = ev.report;
  }
  return next;
}

export function shouldPoll(statusRaw: string | undefined): boolean {
  return !isPausedOrTerminal(normalizeStatus(statusRaw));
}
