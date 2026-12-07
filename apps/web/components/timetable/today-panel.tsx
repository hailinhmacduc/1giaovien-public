"use client";

import React from "react";
import {
  TIMETABLE_DAY_LABELS, coveredPeriods, dayOfWeekOf, periodRangeLabel,
  type TimetablePeriod, type WeekCell,
} from "@soanday/domain";
import { ArrowRight, CalendarCheck } from "../ui/icons.js";
import { TIMETABLE_KIND_STYLES } from "./kind-styles.js";

export function TodayPanel({
  today, periods, cells,
}: {
  today: string;
  periods: TimetablePeriod[];
  cells: WeekCell[];
}) {
  const positionById = new Map(periods.map((period) => [period.id, period.position]));

  const mine = cells
    .filter((cell) => cell.renderedOn === today)
    .sort((left, right) => (positionById.get(left.periodId) ?? 0) - (positionById.get(right.periodId) ?? 0));

  const dayIndex = dayOfWeekOf(today) - 2;
  const weekday = TIMETABLE_DAY_LABELS[dayIndex] ?? "";
  const pretty = `${today.slice(8, 10)}/${today.slice(5, 7)}/${today.slice(0, 4)}`;
  // Đếm theo TIẾT: một tiết đôi chiếm 2 trong số tiết của ngày, không phải 1.
  const periodCount = mine.reduce((sum, cell) => sum + cell.periodSpan, 0);
  const ratio = periods.length === 0 ? 0 : Math.min(1, periodCount / periods.length);

  return (
    <section className="rounded-2xl border border-soft bg-white p-4 shadow-card">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarCheck className="h-5 w-5 text-brand-600" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-ink-900">Hôm nay</h2>
            <p className="text-xs text-ink-500">{weekday}, {pretty}</p>
          </div>
        </div>
        <a href="#luoi-thoi-khoa-bieu" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-700">
          Xem chi tiết <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </div>

      <div className="mt-3 flex items-end gap-3">
        <span data-testid="today-count" className="font-display text-4xl font-bold leading-none text-brand-700">{periodCount}</span>
        <div className="flex-1 pb-1">
          <p className="text-xs text-ink-500">tiết dạy</p>
          <div className="mt-1 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-canvas-200">
              <div className="h-full rounded-full bg-brand-500" style={{ width: `${ratio * 100}%` }} />
            </div>
            <span className="text-xs text-ink-500">{periodCount}/{periods.length} tiết</span>
          </div>
        </div>
      </div>

      <div className="mt-3 space-y-2">
        {mine.length === 0 ? (
          <p className="rounded-xl bg-canvas-100 px-3 py-4 text-center text-sm text-ink-500">Hôm nay không có tiết dạy.</p>
        ) : mine.map((cell) => {
          const span = coveredPeriods(periods, cell.periodId, cell.periodSpan);
          const first = span[0];
          const last = span[span.length - 1];
          const style = TIMETABLE_KIND_STYLES[cell.kind];
          return (
            <div key={`${cell.entryId}-${cell.occursOn}`} className={`rounded-xl border px-3 py-2 ${style.cellClass}`}>
              <p className="text-xs text-ink-500">{first && last ? `${periodRangeLabel(span)} - ${first.startTime}${span.length > 1 ? `–${last.endTime}` : ""}` : ""}</p>
              <p className={`text-sm font-semibold ${style.titleClass}`}>
                {cell.classLabel ? `${cell.title} - Lớp ${cell.classLabel}` : cell.title}
              </p>
              {cell.room ? <p className="text-xs text-ink-500">Phòng {cell.room}</p> : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
