import React from "react";
import { Bookmark, CheckCircle2, LayoutGrid, ListChecks } from "../ui/icons.js";
import type { LessonTemplateSort } from "@soanday/domain";

export function TemplateSortBar({ value, onChange, hasSlide, onHasSlideChange, savedOnly = false, onSavedOnlyChange, savedCount = 0, count, view, onViewChange }: {
  value: LessonTemplateSort;
  onChange: (value: LessonTemplateSort) => void;
  hasSlide?: boolean;
  onHasSlideChange: (value: boolean | undefined) => void;
  savedOnly?: boolean;
  onSavedOnlyChange?: (value: boolean) => void;
  savedCount?: number;
  count: number;
  view: "grid" | "list";
  onViewChange: (value: "grid" | "list") => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm font-medium text-ink-500">Hiển thị <span className="font-semibold text-ink-900">{count.toLocaleString("vi-VN")}</span> kết quả</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-ink-500">Sắp xếp:</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sắp xếp">
          {([ ["NEWEST", "Mới nhất"], ["POPULAR", "Phổ biến"], ["MOST_USED", "Được sử dụng nhiều"] ] as const).map(([sort, label]) => <button key={sort} type="button" aria-pressed={value === sort} onClick={() => onChange(sort)} className={`h-9 rounded-full border px-3 text-xs font-semibold transition ${value === sort ? "border-brand-300 bg-brand-50 text-brand-700" : "border-canvas-300 bg-canvas-50 text-ink-500 hover:border-brand-300"}`}>{label}</button>)}
        </div>
        <button type="button" onClick={() => onHasSlideChange(hasSlide ? undefined : true)} aria-pressed={hasSlide === true} className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${hasSlide ? "border-amber-300 bg-amber-50 text-amber-700" : "border-canvas-300 bg-canvas-50 text-ink-500 hover:border-brand-300"}`}>
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Có slide
        </button>
        {onSavedOnlyChange ? (
          <button type="button" onClick={() => onSavedOnlyChange(!savedOnly)} aria-pressed={savedOnly} className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${savedOnly ? "border-brand-300 bg-brand-50 text-brand-700" : "border-canvas-300 bg-canvas-50 text-ink-500 hover:border-brand-300"}`}>
            <Bookmark className="h-4 w-4" weight={savedOnly ? "fill" : undefined} aria-hidden="true" /> Đã lưu{savedCount > 0 ? ` (${savedCount.toLocaleString("vi-VN")})` : ""}
          </button>
        ) : null}
        <div className="inline-flex h-9 overflow-hidden rounded-lg border border-canvas-300 bg-canvas-50">
          <button type="button" aria-label="Xem dạng lưới" aria-pressed={view === "grid"} onClick={() => onViewChange("grid")} className={`px-2.5 ${view === "grid" ? "bg-brand-50 text-brand-700" : "text-ink-500"}`}><LayoutGrid className="h-4 w-4" aria-hidden="true" /></button>
          <button type="button" aria-label="Xem dạng danh sách" aria-pressed={view === "list"} onClick={() => onViewChange("list")} className={`border-l border-canvas-300 px-2.5 ${view === "list" ? "bg-brand-50 text-brand-700" : "text-ink-500"}`}><ListChecks className="h-4 w-4" aria-hidden="true" /></button>
        </div>
      </div>
    </div>
  );
}
