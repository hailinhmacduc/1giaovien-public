"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/**
 * Plays a short fade + rise-in animation on the wrapped content each time the
 * relevant part of the route changes, so switching screens feels smooth instead
 * of the new page popping in. The animation replays by remounting the subtree
 * (via `key`); the actual motion + reduced-motion opt-out live in globals.css
 * (`.page-transition` / `@keyframes page-enter`).
 *
 * `scope` controls WHAT counts as a change so a transition only fires where the
 * content it wraps actually swaps:
 *  - "section" (top-level nav): keys on the first path segment, so switching
 *    sidebar items animates but navigating deeper within one section does not
 *    remount (and, crucially, class-tab switches don't re-animate the whole
 *    class shell — the inner "path" transition handles those).
 *  - "path" (default): keys on the full pathname, e.g. the content below the
 *    class tab bar, which swaps on every tab.
 */
export function PageTransition({
  children,
  scope = "path",
}: {
  children: ReactNode;
  scope?: "section" | "path";
}) {
  const pathname = usePathname() ?? "";
  const key = scope === "section" ? pathname.split("/").filter(Boolean)[0] ?? "" : pathname;

  return (
    <div key={key} className="page-transition">
      {children}
    </div>
  );
}
