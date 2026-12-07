/**
 * Instant loading skeleton for every class tab. Because each tab is a dynamic
 * server page that fetches its own data, without a Suspense fallback the old
 * content stays frozen until the new page is ready — which reads as lag when
 * switching tabs. This skeleton (the shared class header + tab bar stay in the
 * layout above it) shows immediately on navigation so the switch feels instant.
 */
export default function ClassTabLoading() {
  return (
    <div className="flex animate-pulse flex-col gap-4" aria-hidden="true">
      {/* KPI row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-24 rounded-xl border border-canvas-300 bg-canvas-50" />
        ))}
      </div>
      {/* Two content rows */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-56 rounded-xl border border-canvas-300 bg-canvas-50" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-56 rounded-xl border border-canvas-300 bg-canvas-50" />
        ))}
      </div>
      <span className="sr-only">Đang tải…</span>
    </div>
  );
}
