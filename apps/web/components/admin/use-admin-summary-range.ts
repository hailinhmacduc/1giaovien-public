"use client";
import { useEffect, useRef, useState } from "react";
import type { AdminRange } from "../../lib/admin/mock-data.js";
import type { AdminLiveAnalytics } from "../../lib/admin/admin-live-types.js";

export function useAdminSummaryRange(surface: "overview" | "traffic", initial: AdminLiveAnalytics | undefined, remote: boolean) {
  const [requestedRange, setRange] = useState<AdminRange>("today");
  const [committed, setCommitted] = useState({ range: "today" as AdminRange, data: initial });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [revision, retry] = useState(0);
  const firstRead = useRef(true);
  const generation = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);
  const refresh = () => {
    // Fence pre-mutation reads synchronously, before the next effect cleanup.
    // Leave committed data intact while the fresh request waits or fails.
    generation.current += 1;
    activeRequest.current?.abort();
    retry(value => value + 1);
  };
  useEffect(() => {
    if (!remote) return;
    if (firstRead.current) { firstRead.current = false; return; }
    const controller = new AbortController();
    activeRequest.current = controller;
    const requestGeneration = generation.current;
    const isCurrent = () => !controller.signal.aborted && requestGeneration === generation.current;
    setLoading(true); setError(false);
    void fetch(`/api/admin/summary?surface=${surface}&range=${requestedRange}`, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("admin_summary_failed");
      const data = await response.json() as AdminLiveAnalytics;
      if (!data.traffic?.totals?.[requestedRange]) throw new Error("admin_summary_failed");
      if (isCurrent()) setCommitted({ range: requestedRange, data });
    }).catch(() => { if (isCurrent()) setError(true); }).finally(() => { if (isCurrent()) setLoading(false); });
    return () => controller.abort();
  }, [remote, requestedRange, revision, surface]);
  return { requestedRange, setRange, range: remote ? committed.range : requestedRange, data: remote ? committed.data : initial, loading, error, retry: refresh, refresh };
}
