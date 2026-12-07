import React from "react";

export default function StoreLoading() {
  return (
    <div className="store-main mx-auto w-full max-w-[1200px] space-y-4 px-4 pb-2 pt-4" aria-label="Đang tải Kho tiện ích & dịch vụ">
      <div className="grid gap-3 lg:grid-cols-[210px_minmax(0,1fr)_250px]">
        <div className="hidden h-64 animate-pulse rounded-xl border border-soft bg-canvas-50 lg:block" />
        <div className="h-64 animate-pulse rounded-xl border border-soft bg-canvas-50" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
          <div className="h-28 animate-pulse rounded-xl border border-soft bg-canvas-50" />
          <div className="h-28 animate-pulse rounded-xl border border-soft bg-canvas-50" />
        </div>
      </div>
      <div className="grid grid-cols-4 gap-2 rounded-xl border border-soft bg-canvas-50 p-2 sm:grid-cols-5">
        {Array.from({ length: 5 }, (_, index) => <div key={index} className="h-16 animate-pulse rounded-lg bg-canvas-100" />)}
      </div>
      <div className="store-grid">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="overflow-hidden rounded-xl border border-soft bg-canvas-50">
            <div className="aspect-[4/3] animate-pulse bg-canvas-200" />
            <div className="space-y-3 p-3">
              <div className="h-4 w-2/3 animate-pulse rounded bg-canvas-200" />
              <div className="h-3 w-full animate-pulse rounded bg-canvas-100" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
