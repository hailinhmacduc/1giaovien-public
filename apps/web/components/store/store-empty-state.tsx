import { RefreshCw } from "../ui/icons.js";
import React from "react";

export function StoreEmptyState({ retry }: { retry?: () => void }) {
  return <div className="flex min-h-52 flex-col items-center justify-center rounded-2xl border border-dashed border-gold-200 bg-cream-50 px-6 text-center"><p className="font-display text-lg font-bold text-ink-900">Chưa có tiện ích phù hợp</p><p className="mt-2 max-w-sm text-sm leading-6 text-ink-500">Hãy thử thay đổi từ khóa hoặc bộ lọc để khám phá thêm tài nguyên dành cho giáo viên.</p>{retry ? <button type="button" onClick={retry} className="mt-4 inline-flex items-center gap-2 rounded-lg border border-brand-200 bg-canvas-50 px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><RefreshCw className="h-4 w-4" aria-hidden="true" />Thử lại</button> : null}</div>;
}
