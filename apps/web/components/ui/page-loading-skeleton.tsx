import React from "react";

type PageLoadingSkeletonProps = {
  label: string;
  layout: "dashboard" | "list" | "settings";
};

function Block({ className }: { className: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-xl bg-canvas-200 ${className}`} data-testid="loading-block" />;
}

/**
 * Fixed-shape placeholders avoid a blank main area and reduce layout shift on
 * an uncached first visit. Cached revisits do not render this component.
 */
export function PageLoadingSkeleton({ label, layout }: PageLoadingSkeletonProps) {
  if (layout === "dashboard") {
    return (
      <div aria-busy="true" aria-label={label} className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]" role="status">
        <div className="flex min-w-0 flex-col gap-6">
          <Block className="h-52" />
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Block className="h-36" /><Block className="h-36" /><Block className="h-36" /><Block className="h-36" />
          </div>
          <Block className="h-52" />
          <div className="grid gap-6 lg:grid-cols-2"><Block className="h-64" /><Block className="h-64" /></div>
        </div>
        <div className="flex flex-col gap-6"><Block className="h-72" /><Block className="h-72" /></div>
      </div>
    );
  }

  const rows = layout === "settings" ? 4 : 6;
  return (
    <div aria-busy="true" aria-label={label} className="flex flex-col gap-4" role="status">
      {Array.from({ length: rows }, (_, index) => <Block key={index} className={layout === "settings" ? "h-40" : "h-16"} />)}
    </div>
  );
}
