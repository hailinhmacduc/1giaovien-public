"use client";

import React, { useEffect, useState } from "react";
import type { LessonPlanV2 } from "@soanday/ai-contracts";
import { MoreVertical, Plus, Trash2 } from "../ui/icons.js";

function phaseLabel(phase: LessonPlanV2["activities"][number]["phase"]): string {
  switch (phase) {
    case "khoi_dong": return "Khởi động";
    case "hinh_thanh": return "Hình thành kiến thức";
    case "luyen_tap": return "Luyện tập";
    case "van_dung": return "Vận dụng";
  }
}

const ADD_BUTTON_CLASSNAME =
  "flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-canvas-300 px-3 py-2 text-sm font-medium text-ink-600 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500";

export interface OutlineV2Props {
  activities: LessonPlanV2["activities"];
  activeIndex: number | null;
  onSelect: (index: number) => void;
  /** Inserts a blank activity at `index` (0 = before the first card). */
  onAdd: (index: number) => void;
  onRemove: (index: number) => void;
}

/**
 * v2 counterpart of `Outline` — same "Thêm hoạt động" / "…" affordances, over
 * the four-phase (Công văn 5512) activity shape. The per-card actions expand
 * in flow for the same reason as v1 (see `outline.tsx`): an absolutely
 * positioned popup was clipped away inside the narrow sticky column.
 */
export function OutlineV2({ activities, activeIndex, onSelect, onAdd, onRemove }: OutlineV2Props) {
  const [menuIndex, setMenuIndex] = useState<number | null>(null);

  useEffect(() => {
    if (menuIndex === null) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuIndex(null);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menuIndex]);

  // `lessonPlanV2Schema` requires at least one activity.
  const canRemove = activities.length > 1;

  return (
    <nav aria-label="Cấu trúc bài dạy" className="flex flex-col gap-3 rounded-2xl border border-canvas-300 bg-canvas-50 p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-ink-900">Cấu trúc bài dạy</h2>
      <button type="button" onClick={() => onAdd(0)} className={ADD_BUTTON_CLASSNAME}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        Thêm hoạt động
      </button>
      <ul className="flex flex-col gap-2">
        {activities.map((activity, index) => {
          const isActive = activeIndex === index;
          return (
            <li key={activity.id} className="relative">
              <button
                type="button"
                aria-current={isActive ? "true" : undefined}
                onClick={() => onSelect(index)}
                className={`flex w-full flex-col gap-1 rounded-xl border py-2.5 pl-3 pr-9 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  isActive ? "border-brand-400 bg-brand-50 ring-1 ring-brand-300" : "border-canvas-300 hover:bg-canvas-100"
                }`}
              >
                <span className={`text-sm font-semibold ${isActive ? "text-brand-700" : "text-ink-900"}`}>{index + 1}. {activity.title}</span>
                <span className="text-xs text-ink-500">{phaseLabel(activity.phase)} · {activity.durationMinutes} phút</span>
              </button>

              <button
                type="button"
                aria-label={`Tùy chọn hoạt động: ${activity.title}`}
                aria-expanded={menuIndex === index}
                onClick={() => setMenuIndex((current) => (current === index ? null : index))}
                className="absolute right-1.5 top-2 inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-400 transition hover:bg-canvas-200 hover:text-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                <MoreVertical className="h-4 w-4" aria-hidden="true" />
              </button>

              {menuIndex === index ? (
                <div className="mt-1 flex flex-col gap-0.5 rounded-xl border border-canvas-300 bg-canvas-100 p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuIndex(null);
                      onAdd(index + 1);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg bg-canvas-50 px-2.5 py-2 text-left text-sm text-ink-700 hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                  >
                    <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                    Thêm hoạt động phía dưới
                  </button>
                  <button
                    type="button"
                    disabled={!canRemove}
                    title={canRemove ? undefined : "Giáo án phải có ít nhất một hoạt động"}
                    onClick={() => {
                      setMenuIndex(null);
                      onRemove(index);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg bg-canvas-50 px-2.5 py-2 text-left text-sm text-red-600 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:cursor-not-allowed disabled:text-ink-300 disabled:hover:bg-canvas-50"
                  >
                    <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    Xóa hoạt động
                  </button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <button type="button" onClick={() => onAdd(activities.length)} className={ADD_BUTTON_CLASSNAME}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        Thêm hoạt động
      </button>
    </nav>
  );
}
