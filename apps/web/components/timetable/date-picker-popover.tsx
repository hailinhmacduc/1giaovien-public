"use client";

import React from "react";
import { addIsoDays, addIsoMonths, isoWeekStart, lastDateOfMonth } from "@soanday/domain";
import { ChevronLeft, ChevronRight } from "../ui/icons.js";

/**
 * Marks whichever button toggles this popover open (see `filter-bar.tsx`).
 *
 * Without it the popover closes and reopens on every click of its own
 * trigger: the document-level `pointerdown` listener below fires first and
 * closes it, then the trigger's own `click` toggles it straight back open.
 * Skipping a pointerdown that started on the trigger leaves the closing to
 * that click, which is what makes the label behave like a real toggle.
 */
const TRIGGER_SELECTOR = "[data-date-picker-trigger]";

/** Thứ Hai đầu tuần, Chủ Nhật ở cuối — cùng thứ tự với lưới thời khoá biểu. */
const WEEKDAY_HEADS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

const VIETNAMESE_MONTHS = [
  "Tháng 1", "Tháng 2", "Tháng 3", "Tháng 4", "Tháng 5", "Tháng 6",
  "Tháng 7", "Tháng 8", "Tháng 9", "Tháng 10", "Tháng 11", "Tháng 12",
];

/** "2026-10" → "Tháng 10/2026". */
function monthLabel(month: string): string {
  const index = Number(month.slice(5, 7)) - 1;
  return `${VIETNAMESE_MONTHS[index] ?? month}/${month.slice(0, 4)}`;
}

/** "2026-09-03" → "03/09/2026". */
function fullDate(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
}

/**
 * The rows of `month`'s calendar page: whole Monday-to-Sunday weeks, from the
 * one holding the 1st to the one holding the last day. Every date is derived
 * with the domain's string helpers rather than `Date`, because the server runs
 * UTC while teachers read UTC+7 — a `Date` round trip drifts a day.
 */
function monthWeeks(month: string): string[][] {
  const last = lastDateOfMonth(month);
  const weeks: string[][] = [];
  for (let weekStart = isoWeekStart(`${month}-01`); weekStart <= last; weekStart = addIsoDays(weekStart, 7)) {
    weeks.push([0, 1, 2, 3, 4, 5, 6].map((offset) => addIsoDays(weekStart, offset)));
  }
  return weeks;
}

export function DatePickerPopover({
  value, today, minDate, maxDate, onPick, onClose,
}: {
  /** `YYYY-MM-DD` — which day is marked as chosen, and which month opens first. */
  value: string;
  /** `YYYY-MM-DD`. */
  today: string;
  /** The term's own start; earlier days render disabled. */
  minDate: string;
  /** The term's own end; later days render disabled. */
  maxDate: string;
  onPick: (date: string) => void;
  onClose: () => void;
}) {
  // Lật tháng trong lịch con là chuyện cục bộ: nó không đổi tuần/tháng đang
  // xem ở lưới cho tới khi giáo viên thực sự chọn một ngày.
  const [viewMonth, setViewMonth] = React.useState(() => value.slice(0, 7));
  const rootRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (rootRef.current?.contains(target)) return;
      if (target.closest(TRIGGER_SELECTOR)) return;
      onClose();
    };
    // React 18 Strict Mode chạy effect hai lần (mount → cleanup → mount), nên
    // cleanup phải gỡ *đúng* hai listener này. Không dùng cờ useRef "đã đăng
    // ký" — lần mount thứ hai sẽ bỏ qua và popover mất hẳn khả năng tự đóng.
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [onClose]);

  const minMonth = minDate.slice(0, 7);
  const maxMonth = maxDate.slice(0, 7);

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label="Chọn ngày"
      className="absolute left-0 top-full z-30 mt-2 w-64 rounded-xl border border-soft bg-white p-3 text-left shadow-card"
    >
      <div className="flex items-center justify-between gap-1">
        {/* ‹ › riêng của lịch con, cố ý tách khỏi ‹ › của thanh lọc: lật để
            *tìm* một ngày không nên kéo cả lưới đi theo. Nhãn cũng khác chữ
            ("Xem tháng trước") để không trùng tên với ‹ › ngoài kia. */}
        <button
          type="button"
          aria-label="Xem tháng trước"
          disabled={viewMonth <= minMonth}
          onClick={() => setViewMonth(addIsoMonths(viewMonth, -1))}
          className="rounded-md p-1 text-ink-500 transition hover:bg-canvas-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <span className="text-sm font-semibold text-ink-900">{monthLabel(viewMonth)}</span>
        <button
          type="button"
          aria-label="Xem tháng sau"
          disabled={viewMonth >= maxMonth}
          onClick={() => setViewMonth(addIsoMonths(viewMonth, 1))}
          className="rounded-md p-1 text-ink-500 transition hover:bg-canvas-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-2 grid grid-cols-7 gap-0.5">
        {WEEKDAY_HEADS.map((head) => (
          <span key={head} className="py-1 text-center text-[11px] font-bold text-ink-500">{head}</span>
        ))}
        {monthWeeks(viewMonth).map((week) =>
          week.map((date) => {
            const inMonth = date.slice(0, 7) === viewMonth;
            const isToday = date === today;
            const isSelected = date === value;
            const disabled = date < minDate || date > maxDate;
            // HÔM NAY được tô đặc, KHÔNG phải ngày đang chọn — đây là quy ước
            // Google Calendar và Lịch của Apple đều dùng, và người dùng đọc
            // theo phản xạ đó. Làm ngược lại thì ở chế độ tuần, ngày đầu tuần
            // (07/09) bị tô đặc còn hôm nay (10/09) chỉ có viền mảnh — nhìn vào
            // ai cũng tưởng đầu tuần mới là hôm nay. Chủ dự án đã báo đúng lỗi này.
            //
            // Ngày đang chọn vẫn phải thấy được, nên dùng nền nhạt + viền đậm:
            // đủ rõ để biết mình đang ở đâu, không tranh chấp với hôm nay.
            const tone = isToday
              ? "bg-brand-600 font-bold text-white"
              : isSelected
              ? "bg-brand-50 font-bold text-brand-700 ring-1 ring-brand-300"
              : inMonth
              ? "text-ink-900 hover:bg-canvas-100"
              // `ink` chỉ có 50/100/300/500/700/900 (xem tailwind.config.ts) —
              // `text-ink-400` sẽ không sinh ra dòng CSS nào, im lặng như bẫy
              // hậu tố alpha. ink-300 (#c5cad4) là bậc mờ gần nhất có thật.
              : "text-ink-300 hover:bg-canvas-100";
            return (
              <button
                key={date}
                type="button"
                data-testid={`date-picker-day-${date}`}
                data-today={String(isToday)}
                data-in-month={String(inMonth)}
                // `aria-current="date"` theo chuẩn ARIA nghĩa là "ngày hiện tại
                // trong tập hợp" — tức HÔM NAY, không phải ngày đang chọn. Gán
                // nhầm thì trình đọc màn hình đọc ngày đầu tuần là hôm nay,
                // đúng cùng một hiểu nhầm mà màu sắc vừa gây ra cho người nhìn.
                aria-label={`Ngày ${fullDate(date)}${isSelected ? " (đang chọn)" : ""}`}
                aria-current={isToday ? "date" : undefined}
                disabled={disabled}
                onClick={() => { onPick(date); onClose(); }}
                className={`mx-auto flex h-7 w-7 items-center justify-center rounded-full text-xs transition ${tone} ${
                  disabled ? "cursor-not-allowed opacity-40" : ""
                }`}
              >
                {Number(date.slice(8, 10))}
              </button>
            );
          }),
        )}
      </div>
    </div>
  );
}
