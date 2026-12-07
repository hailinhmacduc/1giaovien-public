"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

function shouldTrack(pathname: string): boolean {
  return pathname !== "/"
    && !pathname.startsWith("/admin")
    && !pathname.startsWith("/login")
    && !pathname.startsWith("/signup")
    && !pathname.startsWith("/auth")
    && !pathname.startsWith("/demo")
    && !pathname.startsWith("/_next")
    && !pathname.startsWith("/api/");
}

function sessionId(): string {
  try {
    const existing = window.sessionStorage.getItem("1giaovien-analytics-session");
    if (existing) return existing;
    const next = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    window.sessionStorage.setItem("1giaovien-analytics-session", next);
    return next;
  } catch {
    return `ephemeral-${Date.now()}`;
  }
}

/** Records real page views; admin routes are intentionally excluded. */
export function AnalyticsTrafficTracker(): null {
  const pathname = usePathname() ?? "";
  const lastTracked = useRef<string | null>(null);

  useEffect(() => {
    if (!shouldTrack(pathname) || lastTracked.current === pathname) return;
    lastTracked.current = pathname;
    void fetch("/api/analytics/page-view", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: pathname, sessionId: sessionId() }),
      keepalive: true,
    }).catch(() => undefined);
  }, [pathname]);

  return null;
}
