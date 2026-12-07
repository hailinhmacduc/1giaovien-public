import React from "react";

export default function AdminLoading(): JSX.Element {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Đang tải nội dung Admin Console"
      className="min-w-0 space-y-5 motion-safe:animate-pulse"
    >
      <span className="sr-only">Đang tải Admin Console…</span>
      <div className="space-y-3 border-b border-canvas-200 pb-5 sm:pb-6">
        <div className="h-3 w-28 rounded-full bg-canvas-200" />
        <div className="h-8 w-56 max-w-full rounded-lg bg-canvas-200" />
        <div className="h-4 w-full max-w-2xl rounded-full bg-canvas-200" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} data-loading-card className="h-28 rounded-2xl border border-canvas-200 bg-canvas-50" />
        ))}
      </div>
      <div data-loading-card className="h-80 rounded-2xl border border-canvas-200 bg-canvas-50" />
    </div>
  );
}
