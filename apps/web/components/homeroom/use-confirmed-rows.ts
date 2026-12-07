"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Acknowledged writes render immediately; only a post-write read may replace them.
 * Route refresh, focus, and a bounded post-save reconciliation read server truth.
 * No permanent per-row overlay: external changes and sibling side-effects win
 * once read after the latest local acknowledgement. Reads never erase drafts.
 */
export function useConfirmedRows<T extends { id: string }>(initial: T[], { url, field }: { url: string; field: string }) {
  const [snapshot, setSnapshot] = useState({ url, rows: initial });
  const [writeVersion, setWriteVersion] = useState(0);
  const generation = useRef(0);
  const written = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const previousInitial = useRef(initial);
  const active = useRef(true);

  const refresh = useCallback(async () => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    const version = generation.current;
    try {
      const response = await fetch(url, { signal: current.signal, cache: "no-store" });
      if (!response.ok) return;
      const body = await response.json();
      const rows: unknown = body[field];
      if (!Array.isArray(rows) || rows.some((row) => !row || typeof row.id !== "string")) return;
      if (active.current && !current.signal.aborted && version === generation.current) {
        setSnapshot({ url, rows: rows as T[] });
      }
    } catch { /* Retain confirmed data on read failure; focus/refresh can retry. */ }
  }, [url, field]);

  useEffect(() => {
    active.current = true;
    written.current = false;
    generation.current += 1;
    return () => { active.current = false; generation.current += 1; controller.current?.abort(); };
  }, [url]);

  useEffect(() => {
    if (snapshot.url !== url) {
      setSnapshot({ url, rows: initial });
      previousInitial.current = initial;
      return;
    }
    if (previousInitial.current === initial) return;
    previousInitial.current = initial;
    if (written.current) void refresh();
    else {
      generation.current += 1;
      controller.current?.abort();
      setSnapshot({ url, rows: initial });
    }
  }, [initial, url, snapshot.url, refresh]);

  useEffect(() => {
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  useEffect(() => {
    if (!writeVersion) return;
    const timer = window.setTimeout(() => { void refresh(); }, 15_000);
    return () => window.clearTimeout(timer);
  }, [writeVersion, refresh]);

  function acknowledge() {
    written.current = true;
    generation.current += 1;
    controller.current?.abort();
    setWriteVersion((version) => version + 1);
  }
  function confirm(row: T) {
    acknowledge();
    setSnapshot((previous) => ({ url, rows: previous.rows.some((item) => item.id === row.id)
      ? previous.rows.map((item) => item.id === row.id ? row : item)
      : [...previous.rows, row] }));
  }
  function remove(id: string) {
    acknowledge();
    setSnapshot((previous) => ({ url, rows: previous.rows.filter((row) => row.id !== id) }));
  }
  return { rows: snapshot.url === url ? snapshot.rows : initial, confirm, remove, refresh };
}
