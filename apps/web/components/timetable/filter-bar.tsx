"use client";

import React from "react";
import { dayOfWeekOf, TIMETABLE_DAY_LABELS, type TimetableTerm } from "@soanday/domain";
import { BookOpen, CalendarBlank, CalendarCheck, ChevronLeft, ChevronRight, Crosshair, GraduationCap, Users } from "../ui/icons.js";
import { DatePickerPopover } from "./date-picker-popover.js";

const FIELD = "w-full rounded-lg border border-soft bg-white px-3 py-2 text-sm text-ink-900 outline-none focus:ring-2 focus:ring-brand-500";
const LABEL = "mb-1 block text-xs font-semibold text-ink-700";
/** Ô vuông bo tròn đựng hình dẫn của mỗi ô lọc — đọc lướt một hàng bốn ô nhanh hơn hẳn khi mỗi ô có một hình riêng. */
const FIELD_ICON = "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600";

// Cùng mẫu segmented với "Lặp lại"/"Loại tiết" trong entry-modal.tsx; hai
// chuỗi này được lặp lại chứ không import chéo, vì Tailwind quét *văn bản*
// nguồn nên class phải nằm dạng literal đầy đủ ngay tại nơi dùng.
const TOGGLE_ACTIVE = "border-brand-600 bg-brand-600 text-white shadow-sm";
const TOGGLE_INACTIVE = "border-soft bg-white text-ink-500 hover:bg-canvas-100";

export type TimetableViewMode = "ngay" | "tuan" | "thang";

const VIEW_MODES: readonly { mode: TimetableViewMode; label: string }[] = [
  { mode: "ngay", label: "Ngày" },
  { mode: "tuan", label: "Tuần" },
  { mode: "thang", label: "Tháng" },
];

const VIETNAMESE_MONTHS = [
  "Tháng 1", "Tháng 2", "Tháng 3", "Tháng 4", "Tháng 5", "Tháng 6",
  "Tháng 7", "Tháng 8", "Tháng 9", "Tháng 10", "Tháng 11", "Tháng 12",
];

/** "2026-10" → "Tháng 10/2026". */
function monthLabel(month: string): string {
  const index = Number(month.slice(5, 7)) - 1;
  return `${VIETNAMESE_MONTHS[index] ?? month}/${month.slice(0, 4)}`;
}

/** "2026-09-09" → "Thứ Tư, 09/09/2026". */
function fullDayLabel(date: string): string {
  const name = TIMETABLE_DAY_LABELS[dayOfWeekOf(date) - 2] ?? "";
  return `${name}, ${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
}

/**
 * The "Ngày", "Tuần" and "Tháng" nav blocks share this card's term/class/
 * subject selects and its "Hôm nay" button, but ‹ › paginate a
 * different unit — a discriminated union rather than always accepting all
 * three sets of props keeps a week-mode caller from needing to also supply
 * day and month props (and vice versa).
 */
export type FilterBarNav =
  | {
      mode: "ngay";
      /** `YYYY-MM-DD`. */
      day: string;
      /** F3: false once the term's own start/end date bounds further paging. */
      canGoPrevDay: boolean;
      canGoNextDay: boolean;
      onPrevDay: () => void;
      onNextDay: () => void;
    }
  | {
      mode: "tuan";
      weekNumber: number;
      weekStart: string;
      weekEnd: string;
      /** F3: false once the term's own start/end date bounds further paging. */
      canGoPrevWeek: boolean;
      canGoNextWeek: boolean;
      onPrevWeek: () => void;
      onNextWeek: () => void;
    }
  | {
      mode: "thang";
      month: string;
      canGoPrevMonth: boolean;
      canGoNextMonth: boolean;
      onPrevMonth: () => void;
      onNextMonth: () => void;
    };

export function TimetableFilterBar({
  nav, terms, termId, classOptions, subjectOptions, classLabel, subjectLabel,
  viewMode, onViewModeChange, onToday, onTermChange, onClassChange, onSubjectChange,
  today, minDate, maxDate, onPickDate,
}: {
  nav: FilterBarNav;
  terms: TimetableTerm[];
  termId: string;
  classOptions: string[];
  subjectOptions: string[];
  classLabel: string;
  subjectLabel: string;
  viewMode: TimetableViewMode;
  onViewModeChange: (mode: TimetableViewMode) => void;
  onToday: () => void;
  onTermChange: (value: string) => void;
  onClassChange: (value: string) => void;
  onSubjectChange: (value: string) => void;
  /** `YYYY-MM-DD`, để lịch con khoanh tròn hôm nay. */
  today: string;
  /** term.startDate — lịch con khoá mọi ngày trước mốc này. */
  minDate: string;
  /** term.endDate — lịch con khoá mọi ngày sau mốc này. */
  maxDate: string;
  /** Người dùng chọn xong một ngày trong lịch con; nơi gọi tự quyết điều hướng theo chế độ đang xem. */
  onPickDate: (date: string) => void;
}) {
  const [pickerOpen, setPickerOpen] = React.useState(false);

  // Mốc để lịch con mở đúng trang tháng và khoanh đúng ngày: chế độ nào thì
  // lấy đúng "ngày neo" của chế độ đó.
  const pickerValue = nav.mode === "ngay" ? nav.day : nav.mode === "tuan" ? nav.weekStart : `${nav.month}-01`;

  // Nhãn ở giữa ô nav nay là nút mở lịch con. `data-date-picker-trigger` để
  // popover bỏ qua pointerdown bắt đầu từ chính nút này — nếu không, nó đóng
  // rồi mở lại ngay và nhãn không bao giờ đóng được lịch. Xem
  // date-picker-popover.tsx's TRIGGER_SELECTOR.
  const labelClass = "flex flex-1 items-center justify-center gap-2 rounded-md px-2 py-1 text-sm font-medium text-ink-900 transition hover:bg-canvas-100";
  const toggle = () => setPickerOpen((open) => !open);
  const closePicker = React.useCallback(() => setPickerOpen(false), []);

  return (
    <section className="rounded-2xl border border-soft bg-white p-4 shadow-card">
      {/* Trên điện thoại bốn ô xếp chồng ăn trọn màn hình đầu tiên — cuộn hết
          một màn mới thấy tiết dạy nào. Chuyển sang hai cột: điều hướng
          tuần và Học kỳ chiếm trọn hàng (nhãn của chúng dài), còn Lớp và
          Môn đứng cạnh nhau. Từ md trở lên vẫn là bốn cột như cũ. */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="col-span-2 flex items-end gap-2.5 md:col-span-1">
          <span className={FIELD_ICON} aria-hidden="true"><CalendarBlank className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
          <span className={LABEL}>
            {nav.mode === "tuan" ? "Tuần học" : nav.mode === "thang" ? "Tháng" : "Ngày"}
          </span>
          <div className="relative flex items-center gap-1 rounded-lg border border-soft bg-white px-1 py-1">
            {nav.mode === "ngay" ? (
              <>
                <button
                  type="button" aria-label="Ngày trước" onClick={nav.onPrevDay} disabled={!nav.canGoPrevDay}
                  className="rounded-md p-1.5 text-ink-500 transition hover:bg-canvas-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button" data-date-picker-trigger="" aria-haspopup="dialog" aria-expanded={pickerOpen}
                  onClick={toggle} className={labelClass}
                >
                  <CalendarCheck className="h-4 w-4 text-brand-600" aria-hidden="true" />
                  {fullDayLabel(nav.day)}
                </button>
                <button
                  type="button" aria-label="Ngày sau" onClick={nav.onNextDay} disabled={!nav.canGoNextDay}
                  className="rounded-md p-1.5 text-ink-500 transition hover:bg-canvas-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </>
            ) : nav.mode === "tuan" ? (
              <>
                <button
                  type="button" aria-label="Tuần trước" onClick={nav.onPrevWeek} disabled={!nav.canGoPrevWeek}
                  className="rounded-md p-1.5 text-ink-500 transition hover:bg-canvas-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button" data-date-picker-trigger="" aria-haspopup="dialog" aria-expanded={pickerOpen}
                  onClick={toggle} className={labelClass}
                >
                  <CalendarCheck className="h-4 w-4 text-brand-600" aria-hidden="true" />
                  Tuần {nav.weekNumber} ({`${nav.weekStart.slice(8, 10)}/${nav.weekStart.slice(5, 7)} - ${nav.weekEnd.slice(8, 10)}/${nav.weekEnd.slice(5, 7)}/${nav.weekEnd.slice(0, 4)}`})
                </button>
                <button
                  type="button" aria-label="Tuần sau" onClick={nav.onNextWeek} disabled={!nav.canGoNextWeek}
                  className="rounded-md p-1.5 text-ink-500 transition hover:bg-canvas-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button" aria-label="Tháng trước" onClick={nav.onPrevMonth} disabled={!nav.canGoPrevMonth}
                  className="rounded-md p-1.5 text-ink-500 transition hover:bg-canvas-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button" data-date-picker-trigger="" aria-haspopup="dialog" aria-expanded={pickerOpen}
                  onClick={toggle} className={labelClass}
                >
                  <CalendarCheck className="h-4 w-4 text-brand-600" aria-hidden="true" />
                  {monthLabel(nav.month)}
                </button>
                <button
                  type="button" aria-label="Tháng sau" onClick={nav.onNextMonth} disabled={!nav.canGoNextMonth}
                  className="rounded-md p-1.5 text-ink-500 transition hover:bg-canvas-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </>
            )}
            {pickerOpen ? (
              <DatePickerPopover
                value={pickerValue}
                today={today}
                minDate={minDate}
                maxDate={maxDate}
                onPick={onPickDate}
                onClose={closePicker}
              />
            ) : null}
          </div>
          </div>
        </div>

        <label className="col-span-2 flex items-end gap-2.5 md:col-span-1">
          <span className={FIELD_ICON} aria-hidden="true"><GraduationCap className="h-5 w-5" /></span>
          <span className="min-w-0 flex-1">
            <span className={LABEL}>Học kỳ</span>
            <select className={FIELD} value={termId} onChange={(event) => onTermChange(event.target.value)}>
              {terms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}
            </select>
          </span>
        </label>

        <label className="flex items-end gap-2.5">
          <span className={FIELD_ICON} aria-hidden="true"><Users className="h-5 w-5" /></span>
          <span className="min-w-0 flex-1">
            <span className={LABEL}>Lớp</span>
            <select className={FIELD} value={classLabel} onChange={(event) => onClassChange(event.target.value)}>
              <option value="">Tất cả lớp</option>
              {classOptions.map((value) => <option key={value} value={value}>Lớp {value}</option>)}
            </select>
          </span>
        </label>

        <label className="flex items-end gap-2.5">
          <span className={FIELD_ICON} aria-hidden="true"><BookOpen className="h-5 w-5" /></span>
          <span className="min-w-0 flex-1">
            <span className={LABEL}>Môn học</span>
            <select className={FIELD} value={subjectLabel} onChange={(event) => onSubjectChange(event.target.value)}>
              <option value="">Tất cả môn</option>
              {subjectOptions.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </span>
        </label>
      </div>

      <div className="mt-3 flex items-center justify-between">
        <div className="flex items-center gap-1 rounded-full border border-soft bg-canvas-50 p-1">
          {VIEW_MODES.map(({ mode, label }) => {
            const active = viewMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onViewModeChange(mode)}
                aria-pressed={active}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${active ? TOGGLE_ACTIVE : TOGGLE_INACTIVE}`}
              >
                <CalendarBlank className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>
        <button type="button" onClick={onToday} className="flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-4 py-1.5 text-sm font-semibold text-brand-700 transition hover:bg-brand-100">
          <Crosshair className="h-4 w-4" aria-hidden="true" />
          {/* Luôn là "Hôm nay", kể cả ở chế độ tháng: chủ dự án muốn một nút
              duy nhất đưa về hôm nay cho nhanh, không phải đọc xem nút đang
              mang nhãn gì. Đích đến vẫn theo chế độ đang xem — chế độ tháng
              nhảy tới tháng chứa hôm nay, nên ô hôm nay hiện ra như thường. */}
          Hôm nay
        </button>
      </div>
    </section>
  );
}
