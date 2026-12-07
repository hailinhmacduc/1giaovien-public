"use client";

import React from "react";
import {
  coveredPeriods, periodRangeLabel, TIMETABLE_DAY_LABELS,
  type MonthGrid as MonthGridData, type TimetablePeriod, type WeekCell,
} from "@soanday/domain";
import { useEntryHoverCard } from "./entry-hover-card.js";
import { TimetableGridHeader } from "./grid-header.js";
import { TIMETABLE_KIND_STYLES } from "./kind-styles.js";

/** "2026-09" → "Tháng 9/2026". */
function monthTitle(month: string): string {
  return `Tháng ${Number(month.slice(5, 7))}/${month.slice(0, 4)}`;
}

/**
 * Caps what one day cell shows before collapsing the rest into "+N tiết" so
 * a busy day never blows the row height out. Presentation-only: `resolveMonth`
 * itself never truncates a day's cells (see its own doc comment) — this is
 * the one place the cap is applied.
 */
const DISPLAY_CAP = 3;

/** "2026-09-01" → "01/09", matching WeekGrid's own day label. */
function dayLabel(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

export function MonthGrid({
  grid, periods, today, onSelectDay, onSelectCell,
}: {
  grid: MonthGridData;
  periods: TimetablePeriod[];
  today: string;
  /** The day number (and "+N tiết") switches to that day's week — the month grid shows only a capped list. */
  onSelectDay: (date: string) => void;
  /** A single lesson opens the same edit modal the week grid opens, without leaving the month view. */
  onSelectCell: (cell: WeekCell) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-soft bg-white shadow-card">
      <TimetableGridHeader title={monthTitle(grid.month)} subtitle="Lịch dạy cả tháng" />
      {/* 50rem, không phải 56rem. Cạnh rail bên phải, khu lưới chỉ rộng
          ~831px ở cửa sổ 1440 và ~890px ở 1500 — hai bề ngang laptop phổ
          biến nhất — nên 56rem (896px) cắt cụt cột Chủ Nhật ở cả hai.
          50rem (800px) lọt trọn ở cả hai, bảy cột ngày mỗi cột vẫn ~98px. Cửa sổ
          hẹp hơn nữa thì overflow-x-auto ở thẻ bọc cuộn ngang như cũ. */}
      <table className="w-full min-w-[50rem] table-fixed border-collapse">
        <thead>
          <tr>
            {TIMETABLE_DAY_LABELS.map((label) => (
              <th
                key={label} scope="col"
                className="border-b border-r border-soft bg-canvas-100 px-3 py-3 text-center text-xs font-bold text-ink-700 last:border-r-0"
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.weeks.map((week) => (
            <tr key={week.weekStart}>
              {week.days.map((day) => {
                const visible = day.cells.slice(0, DISPLAY_CAP);
                const hiddenCount = day.cells.length - visible.length;
                const isToday = day.date === today;
                return (
                  <td key={day.date} className="h-32 border-b border-r border-soft p-1 align-top last:border-r-0">
                    {/* Ô ngày là một <div>, không còn là một <button> bọc tất cả
                        như trước: mỗi tiết bên trong nay cũng là <button> để bấm
                        thẳng vào là sửa được, mà HTML không cho lồng <button>
                        trong <button> (React cũng cảnh báo hydration). Vòng "hôm
                        nay" và độ mờ "ngoài tháng" vì thế chuyển lên thẻ bọc này
                        để cả ô vẫn được đánh dấu y như cũ. */}
                    <div
                      data-testid={`month-cell-${day.date}`}
                      className={`flex h-full flex-col gap-1 rounded-lg p-1.5 ${
                        isToday ? "ring-2 ring-inset ring-brand-600" : ""
                      } ${day.inMonth ? "" : "opacity-40"}`}
                    >
                      <button
                        type="button"
                        data-testid={`month-day-${day.date}`}
                        data-today={String(isToday)}
                        data-in-month={String(day.inMonth)}
                        aria-label={`Xem tuần chứa ngày ${dayLabel(day.date)}`}
                        onClick={() => onSelectDay(day.date)}
                        className={`w-full rounded-md px-1 text-left text-sm font-bold transition hover:bg-brand-50 ${
                          isToday ? "text-brand-700" : "text-ink-700"
                        }`}
                      >
                        {dayLabel(day.date)}
                      </button>
                      <span className="flex flex-1 flex-col gap-0.5 overflow-hidden">
                        {visible.map((cell) => (
                          <MonthEntryButton
                            key={`${cell.entryId}-${cell.occursOn}`}
                            cell={cell} periods={periods} onSelect={onSelectCell}
                          />
                        ))}
                        {hiddenCount > 0 ? (
                          <button
                            type="button"
                            aria-label={`Xem cả ${day.cells.length} tiết ngày ${dayLabel(day.date)}`}
                            onClick={() => onSelectDay(day.date)}
                            className="rounded-md px-1 text-left text-xs font-medium text-ink-500 transition hover:bg-brand-50 hover:text-ink-700"
                          >
                            +{hiddenCount} tiết
                          </button>
                        ) : null}
                      </span>
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Một tiết trong ô ngày của lưới tháng: chữ bị cắt còn một dòng, nên rê chuột là thấy đủ. */
function MonthEntryButton({
  cell, periods, onSelect,
}: {
  cell: WeekCell;
  periods: TimetablePeriod[];
  onSelect: (cell: WeekCell) => void;
}) {
  // "Tiết 2–3" cho tiết đôi, để lưới tháng không đọc thành một tiết đơn.
  const periodLabel = periodRangeLabel(coveredPeriods(periods, cell.periodId, cell.periodSpan));
  const style = TIMETABLE_KIND_STYLES[cell.kind];
  const hover = useEntryHoverCard(cell, periods);
  return (
    <>
      <button
        type="button"
        {...hover.triggerProps}
        data-testid={`month-entry-${cell.entryId}-${cell.occursOn}`}
        aria-label={`Xem tiết ${cell.title}${cell.classLabel ? `, lớp ${cell.classLabel}` : ""}`}
        onClick={() => onSelect(cell)}
        className={`w-full truncate rounded-md border px-1.5 py-1 text-left text-xs font-medium transition ${style.cellClass}`}
      >
        {periodLabel} · {cell.title}{cell.classLabel ? `, ${cell.classLabel}` : ""}
      </button>
      {hover.card}
    </>
  );
}
