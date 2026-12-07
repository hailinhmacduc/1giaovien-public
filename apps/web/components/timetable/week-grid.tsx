"use client";

import React from "react";
import {
  coveredPeriods, layoutDayColumn, periodRangeLabel, TIMETABLE_DAY_LABELS,
  type DayColumnLayout, type TimetablePeriod, type WeekCell, type WeekGrid as WeekGridData,
} from "@soanday/domain";
import { EntryCell } from "./entry-cell.js";
import { TimetableGridHeader } from "./grid-header.js";
import { SessionMark } from "./session-mark.js";

/** "2026-09-01" → "01/09", as the mockup labels its columns. */
function dayLabel(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

export function WeekGrid({
  grid, periods, today, selectedDay, saving, onSelectCell, onSelectEmpty, onMoveCell,
}: {
  grid: WeekGridData;
  periods: TimetablePeriod[];
  today: string;
  /** Ngày giáo viên vừa chọn trong lịch con, nếu ngày đó rơi vào tuần này. */
  selectedDay?: string;
  /** True while an earlier write (drag, edit, delete or create) is still in flight. A cell must not be draggable while this holds, or a second drag can fire a second move before the first one lands. */
  saving: boolean;
  onSelectCell: (cell: WeekCell) => void;
  onSelectEmpty: (periodId: string, date: string) => void;
  onMoveCell: (cell: WeekCell, periodId: string, date: string) => void;
}) {
  const [dragged, setDragged] = React.useState<WeekCell | null>(null);

  // Mỗi ngày một cột khối: tiết đôi chiếm nhiều hàng, và tiết nào bắt đầu
  // bên dưới một khối đang mở thì gộp vào khối đó — xem layoutDayColumn.
  // Xếp theo ngày HIỂN THỊ (renderedOn), không phải ngày gốc.
  const layouts = new Map<string, DayColumnLayout>(grid.days.map((date) => [
    date, layoutDayColumn(periods, grid.cells.filter((cell) => cell.renderedOn === date)),
  ]));

  return (
    <div className="overflow-hidden rounded-2xl border border-soft bg-white shadow-card">
      <TimetableGridHeader
        title={`Thời khoá biểu tuần ${grid.weekNumber}`}
        subtitle={`Từ ${dayLabel(grid.days[0] ?? grid.weekStart)} - ${dayLabel(grid.days[grid.days.length - 1] ?? grid.weekStart)}/${grid.weekStart.slice(0, 4)}`}
      />

      {/* ĐIỆN THOẠI: bảng 7 cột ép rộng 800px thì phải kéo ngang mới đọc được
          một ngày, mà kéo ngang là thao tác không ai muốn làm trên điện thoại.
          Xếp dọc theo từng ngày — đúng cách người ta đọc một tờ TKB in, và cũng
          là cách mọi app lịch trên điện thoại trình bày. Kéo-thả đổi tiết vẫn
          chỉ có ở bảng: trên màn cảm ứng thao tác đó không dùng được. */}
      {/* `print:hidden` là BẮT BUỘC, không phải cho đẹp: `md:` là ngưỡng theo
          BỀ NGANG TRANG IN, mà một trang A4 dọc trừ lề chỉ còn ~718px — dưới
          768px. Thiếu nó thì lệnh In lấy đúng bố cục điện thoại này và một
          tuần trải thành bảy trang, mỗi ngày gần một trang. */}
      <div className="md:hidden print:hidden">
        {grid.days.map((date, index) => (
          <section
            key={date}
            data-testid={`day-section-${date}`}
            data-today={String(date === today)}
            data-selected={String(date === selectedDay)}
            className="border-b border-soft last:border-b-0"
          >
            <h3
              className={`flex items-baseline gap-2 px-4 py-2.5 text-sm font-semibold ${
                date === today ? "bg-brand-600 text-white" : "bg-canvas-100 text-ink-700"
              } ${date === selectedDay ? "ring-2 ring-inset ring-amber-400" : ""}`}
            >
              <span>{TIMETABLE_DAY_LABELS[index]}</span>
              <span className={`text-xs font-normal ${date === today ? "text-white" : "text-ink-500"}`}>
                {dayLabel(date)}
              </span>
            </h3>
            <ul>
              {periods.map((period, periodIndex) => {
                const layout = layouts.get(date);
                // Hàng nằm dưới một tiết đôi đã hiện ở hàng trên: gộp hẳn, không
                // để một ô "Trống" nói dối rằng tiết đó còn rảnh.
                if (layout?.covered.has(period.id)) return null;
                const block = layout?.blocks.get(period.id);
                const cells = block?.cells ?? [];
                const span = coveredPeriods(periods, period.id, block?.rowSpan ?? 1);
                const lastPeriod = span[span.length - 1] ?? period;
                const startsSession = periodIndex === 0 || periods[periodIndex - 1]?.session !== period.session;
                return (
                  <React.Fragment key={period.id}>
                  {startsSession ? (
                    <li className="border-t border-soft bg-canvas-100 px-4 py-1.5 text-xs font-bold uppercase tracking-wide text-ink-500 first:border-t-0">
                      <SessionMark session={period.session} />
                    </li>
                  ) : null}
                  <li className="flex gap-3 border-t border-soft px-4 py-2 first:border-t-0">
                    <div className="w-[4.25rem] shrink-0">
                      <span className="block text-xs font-semibold text-ink-900">{periodRangeLabel(span)}</span>
                      <span className="block text-[0.6875rem] leading-tight text-ink-500">
                        {span.length > 1 ? `${period.startTime}–${lastPeriod.endTime}` : period.startTime}
                      </span>
                    </div>
                    <div className="min-w-0 flex-1">
                      {cells.length > 0 ? (
                        <div className="flex flex-col gap-1">
                          {cells.map((cell) => (
                            <EntryCell key={`${cell.entryId}-${cell.occursOn}`} cell={cell} periods={periods} onSelect={onSelectCell} />
                          ))}
                        </div>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Thêm tiết ${period.label} ngày ${dayLabel(date)}`}
                          onClick={() => onSelectEmpty(period.id, date)}
                          className="min-h-[2.25rem] w-full rounded-lg border border-dashed border-soft text-xs text-ink-500 transition active:bg-brand-50"
                        >
                          Trống
                        </button>
                      )}
                    </div>
                  </li>
                  </React.Fragment>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      {/* 50rem, không phải 56rem. Cạnh rail bên phải, khu lưới chỉ rộng
          ~831px ở cửa sổ 1440 và ~890px ở 1500 — hai bề ngang laptop phổ
          biến nhất — nên 56rem (896px) cắt cụt cột Chủ Nhật ở cả hai.
          50rem (800px) lọt trọn ở cả hai, bảy cột ngày mỗi cột vẫn ~98px. Cửa sổ
          hẹp hơn nữa thì overflow-x-auto ở thẻ bọc cuộn ngang như cũ.
          `table-fixed` là BẮT BUỘC từ khi có cột Chủ Nhật: bố cục tự động nới
          cột theo chữ dài nhất ("Hoạt động trải nghiệm"), bảng phình quá khung
          và cột cuối — Chủ Nhật — bị đẩy ra ngoài mép. Cố định thì bảy cột
          chia đều, chữ dài tự cắt bằng `truncate` của EntryCell. */}
      <div className="hidden overflow-x-auto md:block print:block print:overflow-visible">
      <table className="w-full min-w-[50rem] table-fixed border-collapse">
        <thead>
          <tr>
            <th scope="col" className="w-20 border-b border-r border-soft bg-canvas-100 px-2 py-1.5 text-[0.6875rem] font-semibold text-ink-700">
              Tiết
            </th>
            {grid.days.map((date, index) => (
              <th
                key={date}
                scope="col"
                data-testid={`day-header-${date}`}
                data-today={String(date === today)}
                data-selected={String(date === selectedDay)}
                // Ngày chọn từ lịch con được viền vàng, TÁCH BIỆT với nền xanh
                // của hôm nay — hai thứ khác nhau và có thể trùng nhau. Thiếu
                // dấu này thì chọn một ngày vốn đã nằm trong tuần đang xem sẽ
                // không đổi gì trên màn hình, và người dùng tưởng chức năng hỏng.
                className={`border-b border-r border-soft px-2 py-1.5 text-center text-xs font-semibold leading-4 last:border-r-0 ${
                  date === today ? "bg-brand-600 text-white" : "bg-canvas-100 text-ink-700"
                } ${date === selectedDay ? "ring-2 ring-inset ring-amber-400" : ""}`}
              >
                <span className="block">{TIMETABLE_DAY_LABELS[index]}</span>
                <span className={`block font-normal ${date === today ? "text-white" : "text-ink-500"}`}>{dayLabel(date)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {periods.map((period, periodIndex) => (
            <React.Fragment key={period.id}>
            {/* Số tiết đánh lại từ 1 ở mỗi buổi, nên không có dải này thì bảng
                hiện "Tiết 1 … Tiết 5, Tiết 1 … Tiết 3" mà không nói vì sao —
                đọc như bị lỗi. Dải tên buổi là thứ giải thích điều đó. */}
            {periodIndex === 0 || periods[periodIndex - 1]?.session !== period.session ? (
              <tr data-testid={`session-row-${period.session}`}>
                <th scope="colgroup" colSpan={grid.days.length + 1}
                    className="border-b border-soft bg-canvas-100 px-3 py-0.5 text-left text-[0.6875rem] font-bold uppercase tracking-wide text-ink-500">
                  <SessionMark session={period.session} />
                </th>
              </tr>
            ) : null}
            <tr>
              <th scope="row" className="border-b border-r border-soft bg-canvas-50 px-1 py-0.5 text-center align-middle">
                <span className="block text-xs font-semibold leading-4 text-ink-900">{period.label}</span>
                <span className="block text-[0.625rem] leading-3 text-ink-500">{period.startTime} - {period.endTime}</span>
              </th>
              {grid.days.map((date, dayIndex) => {
                const layout = layouts.get(date);
                // Ô này nằm dưới một tiết đôi bắt đầu ở hàng trên, và ô đó đã
                // `rowSpan` phủ xuống đây — vẽ thêm một <td> sẽ đẩy lệch cả hàng.
                if (layout?.covered.has(period.id)) return null;
                const block = layout?.blocks.get(period.id);
                const cells = block?.cells ?? [];
                const rowSpan = block?.rowSpan ?? 1;
                return (
                  <td
                    key={date}
                    data-testid={`slot-${period.id}-${date}`}
                    rowSpan={rowSpan > 1 ? rowSpan : undefined}
                    // Chiều cao tường minh cho khối nhiều hàng: `h-full` của ô tiết
                    // bên trong chỉ bám được vào một chiều cao đã khai báo.
                    style={rowSpan > 1 ? { height: `${3.25 * rowSpan}rem` } : undefined}
                    onDragOver={(event) => { if (dragged && !saving) event.preventDefault(); }}
                    onDrop={() => {
                      // `saving` can flip true after a drag already started (e.g. a
                      // concurrent edit/create write elsewhere), so this is checked
                      // again here rather than trusted from render time alone.
                      if (!dragged || saving) return;
                      onMoveCell(dragged, period.id, date);
                      setDragged(null);
                    }}
                    // Không dùng `last:border-r-0`: khi ô Chủ Nhật của hàng này bị
                    // một tiết đôi phủ, <td> cuối cùng lại là Thứ Bảy và mất viền phải.
                    className={`h-[3.25rem] overflow-hidden border-b border-soft p-0.5 align-top ${
                      dayIndex === grid.days.length - 1 ? "" : "border-r"
                    }`}
                  >
                    {cells.length > 0 ? (
                      <div className="flex h-full flex-col gap-1">
                        {cells.map((cell) => (
                          <EntryCell
                            key={`${cell.entryId}-${cell.occursOn}`}
                            cell={cell}
                            periods={periods}
                            onSelect={onSelectCell}
                            // Reuses EntryCell's existing "no handler → not draggable"
                            // gate rather than adding a second, parallel prop.
                            onDragStart={saving ? undefined : setDragged}
                          />
                        ))}
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Thêm tiết ${period.label} ngày ${dayLabel(date)}`}
                        onClick={() => onSelectEmpty(period.id, date)}
                        className="h-full w-full rounded-lg border border-dashed border-transparent transition hover:border-brand-300 hover:bg-brand-50"
                      />
                    )}
                  </td>
                );
              })}
            </tr>
            </React.Fragment>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}
