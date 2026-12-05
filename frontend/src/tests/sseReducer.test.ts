import { describe, it, expect } from "vitest";
import { applyStatusEvent, shouldPoll, isPausedOrTerminal } from "@/lib/realtime/sseReducer";
import { StudyStatus, StudyView } from "@/lib/api/types";

type StatusEvent = {
  study_id: string;
  status: string;
  report?: Record<string, unknown> | null;
  error?: string | null;
};

describe("applyStatusEvent", () => {
  it("preserves audit_report and doe_runs when applying a status event", () => {
    const prev: StudyView = {
      study_id: "s1",
      status: "QC",
      audit_report: { is_complete: false, missing_files: ["GRID"] },
      doe_runs: [{ run_id: "r1", status: "RUNNING" }],
    } as StudyView;
    const ev: StatusEvent = { study_id: "s1", status: "RUNNING", report: null };
    const next = applyStatusEvent(prev, ev);
    expect(next.status).toBe("RUNNING");
    expect(next.audit_report).toEqual({ is_complete: false, missing_files: ["GRID"] });
    expect(next.doe_runs).toEqual([{ run_id: "r1", status: "RUNNING" }]);
  });

  it("does not clobber existing report when ev.report is null", () => {
    const prev: StudyView = {
      study_id: "s1",
      status: "QC",
      report: { foo: "bar" },
    } as StudyView;
    const ev: StatusEvent = { study_id: "s1", status: "RUNNING", report: null };
    const next = applyStatusEvent(prev, ev);
    expect(next.report).toEqual({ foo: "bar" });
  });

  it("returns a fresh study when prev is null", () => {
    const ev: StatusEvent = { study_id: "s2", status: "CREATED", report: null };
    const next = applyStatusEvent(null, ev);
    expect(next.study_id).toBe("s2");
    expect(next.status).toBe("CREATED");
  });

  it("ignores events for a different study_id", () => {
    const prev: StudyView = { study_id: "s1", status: "QC" } as StudyView;
    const ev: StatusEvent = { study_id: "s9", status: "RUNNING" };
    const next = applyStatusEvent(prev, ev);
    expect(next).toBe(prev);
  });
});

describe("shouldPoll", () => {
  it.each([
    "CREATED",
    "QC",
    "RUNNING",
    "AWAITING_DATA",
    "AWAITING_APPROVAL",
    "BLOCKED",
    "FAILED",
    "CANCELLED",
    "COMPLETED",
    "COMPLETED_WITH_WARNINGS",
  ])("returns %s for %s", (raw: string) => {
    const expected = !["AWAITING_DATA", "AWAITING_APPROVAL", "BLOCKED", "FAILED", "CANCELLED", "COMPLETED", "COMPLETED_WITH_WARNINGS"].includes(raw);
    expect(shouldPoll(raw)).toBe(expected);
  });
});

describe("isPausedOrTerminal", () => {
  it.each(["AWAITING_DATA", "AWAITING_APPROVAL", "BLOCKED", "FAILED", "CANCELLED", "COMPLETED", "COMPLETED_WITH_WARNINGS"])(
    "is true for %s",
    (s) => expect(isPausedOrTerminal(s as StudyStatus)).toBe(true)
  );
  it.each(["CREATED", "QC", "RUNNING"])("is false for %s", (s) => expect(isPausedOrTerminal(s as StudyStatus)).toBe(false));
});
