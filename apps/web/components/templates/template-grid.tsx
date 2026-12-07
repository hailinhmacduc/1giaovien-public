import React from "react";
import { FileText } from "../ui/icons.js";
import type { LessonTemplateListItem } from "@soanday/domain";
import { TemplateCard } from "./template-card.js";

export function TemplateGrid({ items, savedIds, usingId = null, emptyReason = "FILTER", onPreview, onUse, onSave, onReport, view = "grid" }: {
  items: LessonTemplateListItem[];
  savedIds: Set<string>;
  usingId?: string | null;
  emptyReason?: "FILTER" | "SAVED";
  onPreview: (item: LessonTemplateListItem) => void;
  onUse: (item: LessonTemplateListItem) => void;
  onSave: (item: LessonTemplateListItem) => void;
  onReport: (item: LessonTemplateListItem) => void;
  view?: "grid" | "list";
}) {
  if (items.length === 0) {
    return <div className="rounded-2xl border border-dashed border-canvas-300 bg-canvas-100 px-6 py-16 text-center"><FileText className="mx-auto h-10 w-10 text-brand-400" aria-hidden="true" /><h2 className="mt-3 text-lg font-semibold text-ink-900">{emptyReason === "SAVED" ? "Bạn chưa lưu mẫu nào" : "Chưa có mẫu phù hợp"}</h2><p className="mx-auto mt-1 max-w-md text-sm leading-6 text-ink-500">{emptyReason === "SAVED" ? "Bấm biểu tượng đánh dấu trên thẻ mẫu để lưu lại những giáo án bạn muốn dùng sau." : "Hãy đổi từ khóa hoặc bộ lọc. Bạn cũng có thể chia sẻ một giáo án để làm phong phú thư viện."}</p></div>;
  }
  return <div className={view === "grid" ? "grid min-w-0 gap-4 md:grid-cols-2 xl:grid-cols-3" : "grid min-w-0 gap-4"}>{items.map((item, index) => <TemplateCard key={item.id} item={item} index={index} saved={savedIds.has(item.id)} using={usingId === item.id} disabled={usingId !== null && usingId !== item.id} onPreview={() => onPreview(item)} onUse={() => onUse(item)} onSave={() => onSave(item)} onReport={() => onReport(item)} />)}</div>;
}
