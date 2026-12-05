"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { StudyView } from "../api/types";
import { applyStatusEvent, shouldPoll, StatusEvent } from "./sseReducer";

export type ConnectionState = "live" | "stale" | "reconnecting" | "offline";

export function useStudyEvents(studyId: string, currentStatus?: string) {
  const qc = useQueryClient();
  const [conn, setConn] = useState<ConnectionState>("reconnecting");
  const [lastHeartbeat, setLastHeartbeat] = useState<number>(Date.now());
  const active = shouldPoll(currentStatus);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!studyId || !active) {
      setConn("live");
      return;
    }

    const es = new EventSource(`/api/backend/studies/${encodeURIComponent(studyId)}/events`);
    es.onopen = () => {
      setConn("live");
      setLastHeartbeat(Date.now());
    };

    const handlePayload = (raw: string) => {
      setLastHeartbeat(Date.now());
      setConn("live");
      try {
        const ev = JSON.parse(raw) as StatusEvent;
        qc.setQueryData<StudyView | undefined>(["study", studyId], (prev) =>
          applyStatusEvent(prev ?? null, ev)
        );
      } catch {
        // Ignore heartbeat ping comments
      }
    };

    es.addEventListener("status", (e) => handlePayload((e as MessageEvent).data));
    es.onmessage = (e) => handlePayload(e.data);
    es.onerror = () => {
      setConn(navigator.onLine ? "reconnecting" : "offline");
    };

    // Stale detection (30s silence -> stale)
    timerRef.current = setInterval(() => {
      if (Date.now() - lastHeartbeat > 30_000) {
        setConn("stale");
      }
    }, 5_000);

    return () => {
      es.close();
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [studyId, active, qc, lastHeartbeat]);

  return { conn, lastHeartbeat };
}
