import React from "react";
import { TIMETABLE_KIND_ORDER, TIMETABLE_KIND_SHORT_LABELS } from "@soanday/domain";
import { CalendarBlank } from "../ui/icons.js";
import { TIMETABLE_KIND_STYLES } from "./kind-styles.js";

/**
 * Dải đầu của thẻ lưới: tên khoảng đang xem bên trái, bảng chú thích màu bên phải.
 *
 * Bảng chú thích liệt kê ĐỦ sáu loại tiết chứ không phải năm như bản vẽ: màu ô
 * là thứ duy nhất phân biệt "Kiểm tra" với "Hoạt động khác" trên lưới, nên bỏ
 * sót một loại là để lại một màu không ai giải thích. Nhãn ở đây là bản ngắn
 * (`TIMETABLE_KIND_SHORT_LABELS`) — cùng nguồn với bảng chú thích trong PDF;
 * nhãn đầy đủ vẫn nằm ở `TIMETABLE_KIND_LABELS` và là thứ hộp thoại sửa tiết dùng.
 */
export function TimetableGridHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="timetable-grid-header flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-soft px-4 py-2">
      <div className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
          <CalendarBlank className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-ink-900">{title}</h2>
          <p className="truncate text-xs text-ink-500">{subtitle}</p>
        </div>
      </div>
      <ul data-testid="timetable-legend" className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {TIMETABLE_KIND_ORDER.map((kind) => (
          <li key={kind} className="flex items-center gap-1.5 text-xs font-medium text-ink-700">
            <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${TIMETABLE_KIND_STYLES[kind].dotClass}`} />
            {TIMETABLE_KIND_SHORT_LABELS[kind]}
          </li>
        ))}
      </ul>
    </div>
  );
}
