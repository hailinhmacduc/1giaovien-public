"use client";

import React from "react";
import {
  dayOfWeekOf, layoutDayColumn, TIMETABLE_DAY_LABELS,
  type TimetablePeriod, type WeekCell, type WeekGrid as WeekGridData,
} from "@soanday/domain";
import { EntryCell } from "./entry-cell.js";
import { TimetableGridHeader } from "./grid-header.js";
import { SessionMark } from "./session-mark.js";

/** "2026-09-01" → "01/09", matching WeekGrid's own day label. */
function dayLabel(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

/**
 * Một ngày, dạng lịch trình: mỗi tiết một hàng.
 *
 * Nhận nguyên `grid` của cả tuần rồi tự lọc theo `renderedOn` — máy chủ đã
 * trả về đủ bảy ngày, nên xem ngày không cần thêm truy vấn nào.
 *
 * Không tái dùng `WeekGrid`: lưới tuần lấy tên thứ theo *vị trí* trong
 * `grid.days` (`TIMETABLE_DAY_LABELS[index]`), nên đưa cho nó một ngày lẻ sẽ
 * ra sai thứ. Ở đây tên thứ suy thẳng từ chính ngày đó.
 *
 * Cũng không có kéo-thả: một cột đơn không còn trục ngày để thả sang, nên đổi
 * tiết ở chế độ này là mở tiết ra sửa trực tiếp.
 */
export function DayGrid({
  grid, periods, day, today, onSelectCell, onSelectEmpty,
}: {
  grid: WeekGridData;
  periods: TimetablePeriod[];
  /** Ngày đang xem, `YYYY-MM-DD` — một trong `grid.days`. */
  day: string;
  today: string;
  onSelectCell: (cell: WeekCell) => void;
  onSelectEmpty: (periodId: string, date: string) => void;
}) {
  // Cùng cách xếp khối với lưới tuần: tiết đôi chiếm nhiều hàng.
  const layout = layoutDayColumn(periods, grid.cells.filter((cell) => cell.renderedOn === day));

  const dayName = TIMETABLE_DAY_LABELS[dayOfWeekOf(day) - 2] ?? "";
  const isToday = day === today;

  return (
    <div className="overflow-hidden rounded-2xl border border-soft bg-white shadow-card">
      <TimetableGridHeader
        title={`${dayName}, ${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`}
        subtitle="Lịch dạy trong ngày"
      />
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th scope="col" className="w-28 border-b border-r border-soft bg-canvas-100 px-3 py-3 text-xs font-semibold text-ink-700">
              <span className="block">Tiết /</span><span className="block">Thời gian</span>
            </th>
            <th
              scope="col"
              data-testid={`day-header-${day}`}
              data-today={String(isToday)}
              className={`border-b border-soft px-3 py-3 text-center text-xs font-semibold ${
                isToday ? "bg-brand-600 text-white" : "bg-canvas-100 text-ink-700"
              }`}
            >
              <span className="block">{dayName}</span>
              <span className={`block font-normal ${isToday ? "text-white" : "text-ink-500"}`}>{dayLabel(day)}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {periods.map((period, index) => {
            const block = layout.blocks.get(period.id);
            const cells = block?.cells ?? [];
            const rowSpan = block?.rowSpan ?? 1;
            const covered = layout.covered.has(period.id);
            // Giống lưới tuần: số tiết đánh lại từ 1 ở mỗi buổi, nên thiếu dải
            // tên buổi thì cột đầu đọc thành "Tiết 1 … Tiết 5, Tiết 1 …" mà
            // không nói vì sao.
            const startsSession = index === 0 || periods[index - 1]?.session !== period.session;
            return (
              <React.Fragment key={period.id}>
              {startsSession ? (
                <tr data-testid={`day-session-row-${period.session}`}>
                  <th scope="colgroup" colSpan={2}
                      className="border-b border-soft bg-canvas-100 px-3 py-1.5 text-left text-xs font-bold uppercase tracking-wide text-ink-500">
                    <SessionMark session={period.session} />
                  </th>
                </tr>
              ) : null}
              <tr data-testid={`day-slot-${period.id}`}>
                <th scope="row" className="border-b border-r border-soft bg-canvas-50 px-3 py-2 text-center align-middle">
                  <span className="block text-sm font-semibold text-ink-900">{period.label}</span>
                  <span className="block text-xs text-ink-500">{period.startTime} - {period.endTime}</span>
                </th>
                {covered ? null : (
                <td rowSpan={rowSpan > 1 ? rowSpan : undefined}
                    style={rowSpan > 1 ? { height: `${3.25 * rowSpan}rem` } : undefined}
                    className="h-[3.25rem] border-b border-soft p-0.5 align-top">
                  {cells.length > 0 ? (
                    <div className="flex h-full flex-col gap-1">
                      {cells.map((cell) => (
                        <EntryCell key={`${cell.entryId}-${cell.occursOn}`} cell={cell} periods={periods} onSelect={onSelectCell} />
                      ))}
                    </div>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Thêm tiết ${period.label} ngày ${dayLabel(day)}`}
                      onClick={() => onSelectEmpty(period.id, day)}
                      className="h-full w-full rounded-lg border border-dashed border-transparent transition hover:border-brand-300 hover:bg-brand-50"
                    />
                  )}
                </td>
                )}
              </tr>
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
