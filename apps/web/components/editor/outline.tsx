"use client";

import React, { useEffect, useState } from "react";
import type { LessonPlanV1 } from "@soanday/ai-contracts";
import { GripVertical, MoreVertical, Plus, Trash2 } from "../ui/icons.js";

/** First teacher action, used as the outline card's one-line mini description. */
function miniDescription(activity: LessonPlanV1["activities"][number]): string {
  return activity.teacherActions[0] ?? "";
}

const ADD_BUTTON_CLASSNAME =
  "flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-canvas-300 px-3 py-2 text-sm font-medium text-ink-600 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500";

/**
 * Left column ("Cấu trúc bài dạy"): the lesson's activities as selectable
 * cards (number + title + duration + mini description). Clicking one notifies
 * the parent (`lesson-editor.tsx`), which scrolls the canvas to that
 * activity's block and marks it selected here via `activeIndex` (brand ring).
 *
 * "Thêm hoạt động" inserts a blank activity — at the top from the button above
 * the list, at the end from the one below it — and the "…" toggle on each card
 * reveals per-activity actions. Both go through the parent so the change lands
 * in autosaved content. The drag handle stays a visual affordance for a later
 * slice.
 *
 * Those actions expand INSIDE the card rather than floating in an absolutely
 * positioned popup. A popup here was invisible in practice: the outline is a
 * 240px column inside a sticky aside under `app-shell`'s `overflow-x-hidden`,
 * so the panel was clipped away even though it was in the DOM and the
 * accessibility tree. Laying it out in flow removes that whole class of
 * clipping/stacking failure and reads better in a column this narrow.
 */
export function Outline({
  activities,
  activeIndex,
  onSelect,
  onAdd,
  onRemove,
}: {
  activities: LessonPlanV1["activities"];
  activeIndex: number | null;
  onSelect: (index: number) => void;
  /** Inserts a blank activity at `index` (0 = before the first card). */
  onAdd: (index: number) => void;
  onRemove: (index: number) => void;
}) {
  const [menuIndex, setMenuIndex] = useState<number | null>(null);

  // Escape closes the open action panel. There is deliberately no
  // outside-click handler: the panel sits in flow inside its own card, so it
  // obscures nothing and closing it on any stray document mousedown only made
  // it flicker shut.
  useEffect(() => {
    if (menuIndex === null) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuIndex(null);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menuIndex]);

  // `lessonPlanV1Schema` requires at least one activity, so the last one
  // cannot be removed — the button says why rather than silently failing.
  const canRemove = activities.length > 1;

  return (
    <nav
      aria-label="Cấu trúc bài dạy"
      className="flex flex-col gap-3 rounded-2xl border border-canvas-300 bg-canvas-50 p-4 shadow-sm"
    >
      <h2 className="text-sm font-semibold text-ink-900">Cấu trúc bài dạy</h2>

      <button type="button" onClick={() => onAdd(0)} className={ADD_BUTTON_CLASSNAME}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        Thêm hoạt động
      </button>

      <ul className="flex flex-col gap-2">
        {activities.map((activity, index) => {
          const isActive = activeIndex === index;
          const description = miniDescription(activity);
          return (
            <li key={activity.id} className="relative">
              <button
                type="button"
                aria-current={isActive ? "true" : undefined}
                onClick={() => onSelect(index)}
                className={`flex w-full items-start gap-2 rounded-xl border py-2.5 pl-3 pr-9 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  isActive
                    ? "border-brand-400 bg-brand-50 ring-1 ring-brand-300"
                    : "border-canvas-300 hover:bg-canvas-100"
                }`}
              >
                <GripVertical className="mt-0.5 h-4 w-4 shrink-0 text-ink-300" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-1.5">
                    <span className={`text-sm font-semibold ${isActive ? "text-brand-700" : "text-ink-900"}`}>
                      {index + 1}. {activity.title}
                    </span>
                    <span className="shrink-0 text-xs text-ink-500">({activity.durationMinutes} phút)</span>
                  </span>
                  {description ? (
                    <span className="mt-0.5 block truncate text-xs text-ink-500">{description}</span>
                  ) : null}
                </span>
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
