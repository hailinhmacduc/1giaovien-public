"use client";

import React from "react";
import { type TimetablePeriod, type WeekCell } from "@soanday/domain";
import { useEntryHoverCard } from "./entry-hover-card.js";
import { TIMETABLE_KIND_STYLES } from "./kind-styles.js";
import { resolveEntryIcon } from "./subject-icon.js";

export function EntryCell({
  cell, periods, onSelect, onDragStart,
}: {
  cell: WeekCell;
  /** Bộ tiết, để thẻ rê chuột ghi được "Tiết 2–3 · 07:50–09:35". */
  periods?: TimetablePeriod[];
  onSelect: (cell: WeekCell) => void;
  onDragStart?: (cell: WeekCell) => void;
}) {
  const style = TIMETABLE_KIND_STYLES[cell.kind];
  const Icon = resolveEntryIcon(cell);
  const hover = useEntryHoverCard(cell, periods);

  return (
    <>
    <button
      type="button"
      {...hover.triggerProps}
      draggable={Boolean(onDragStart)}
      onDragStart={onDragStart ? () => onDragStart(cell) : undefined}
      onClick={() => onSelect(cell)}
      data-testid={`entry-${cell.entryId}-${cell.occursOn}`}
      // `active:scale-[0.98]` là phản hồi chạm tức thì: hộp thoại chi tiết cần
      // vài chục mili-giây để dựng, mà khoảng trống không phản hồi nào cũng bị
      // đọc là "máy đơ". Ô lún xuống ngay dưới ngón tay thì thao tác liền mạch.
      // `motion-reduce:` tắt cho người đã tắt hiệu ứng trong hệ điều hành.
      className={`flex h-full w-full flex-col gap-px rounded-md border px-1.5 py-1 text-left transition duration-150 hover:-translate-y-px hover:shadow-sm active:scale-[0.98] motion-reduce:transform-none motion-reduce:transition-none ${style.cellClass}`}
    >
      <span className="flex min-w-0 items-center gap-1">
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className={`truncate text-xs font-semibold leading-4 ${style.titleClass}`}>{cell.title}</span>
      </span>
      {/* Lớp và phòng chung một dòng để hàng tiết thấp gọn (TKB cả tuần vừa một màn hình). */}
      {cell.classLabel || cell.room ? (
        <span className="flex min-w-0 items-center gap-1 text-[0.6875rem] leading-4">
          {cell.classLabel ? <span className="truncate text-ink-700">Lớp {cell.classLabel}</span> : null}
          {cell.classLabel && cell.room ? <span aria-hidden="true" className="text-ink-400">·</span> : null}
          {cell.room ? <span className="truncate text-ink-500">P. {cell.room}</span> : null}
        </span>
      ) : null}
      {cell.periodSpan > 1 ? (
        <span data-testid="entry-period-span" className="mt-auto truncate text-[0.6875rem] font-semibold leading-4 text-ink-700">
          {cell.periodSpan} tiết liền
        </span>
      ) : null}
    </button>
    {hover.card}
    </>
  );
}
