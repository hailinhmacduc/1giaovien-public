/** The six cell kinds drawn in the mockup's "Chú thích màu sắc" legend. */
export type TimetableKind = "lesson" | "other" | "homeroom" | "exam" | "tutoring" | "review";

/** How a single occurrence departs from its recurring pattern. */
export type TimetableOverrideAction = "cancelled" | "modified" | "moved";

/** Which occurrences an edit applies to — Google Calendar's three choices. */
export type TimetableEditScope = "one" | "future" | "all";

export interface TimetableTerm {
  id: string;
  name: string;
  schoolYear: string | null;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
}

/**
 * Buổi học trong ngày. Số tiết đánh LẠI TỪ 1 ở mỗi buổi, nên một thầy có thể
 * dạy tiết 1, 3, 4 buổi sáng và tiết 2, 5 buổi chiều trong cùng một ngày —
 * đúng cách các trường Việt Nam xếp lịch. Buổi tối dành cho trung tâm GDTX.
 */
export const TIMETABLE_SESSIONS = ["morning", "afternoon", "evening"] as const;
export type TimetableSession = (typeof TIMETABLE_SESSIONS)[number];

export const TIMETABLE_SESSION_LABELS: Record<TimetableSession, string> = {
  morning: "Buổi sáng",
  afternoon: "Buổi chiều",
  evening: "Buổi tối",
};

/** Dạng ngắn cho chỗ chật (bản tin Zalo, PDF): "Sáng · Tiết 1". */
export const TIMETABLE_SESSION_SHORT: Record<TimetableSession, string> = {
  morning: "Sáng",
  afternoon: "Chiều",
  evening: "Tối",
};

export interface TimetablePeriod {
  id: string;
  /**
   * Thứ tự trong NGÀY, duy nhất theo từng giáo viên (1..20) — không phải số
   * tiết hiển thị. Số hiển thị đánh lại từ 1 ở mỗi buổi và nằm trong `label`.
   */
  position: number;
  session: TimetableSession;
  /** Nhãn hiển thị, thường là "Tiết 1" — đánh lại từ 1 trong mỗi buổi. */
  label: string;
  /** "HH:MM", 24-hour. */
  startTime: string;
  endTime: string;
}

/** A weekly recurring slot. A one-off session has effectiveFrom === effectiveTo. */
export interface TimetableEntry {
  id: string;
  termId: string;
  /** 2 = Thứ Hai … 7 = Thứ Bảy, 8 = Chủ Nhật. */
  dayOfWeek: number;
  /** Tiết BẮT ĐẦU của khối. */
  periodId: string;
  /** Số tiết liền nhau khối này chiếm, ≥ 1 — xem period-span.ts. */
  periodSpan: number;
  kind: TimetableKind;
  title: string;
  subjectId: string | null;
  subjectLabel: string | null;
  classLabel: string | null;
  room: string | null;
  note: string | null;
  effectiveFrom: string;
  effectiveTo: string;
}

export interface TimetableOverride {
  id: string;
  entryId: string;
  occursOn: string;
  action: TimetableOverrideAction;
  kind: TimetableKind | null;
  title: string | null;
  subjectId: string | null;
  subjectLabel: string | null;
  classLabel: string | null;
  room: string | null;
  note: string | null;
  movedToDate: string | null;
  movedToPeriodId: string | null;
  /** Số tiết riêng cho buổi này; null = theo mẫu lặp. */
  periodSpan: number | null;
}

/** One rendered square of the grid, after overrides have been applied. */
export interface WeekCell {
  entryId: string;
  /** The pattern's own date, which is the override key — not necessarily where it renders. */
  occursOn: string;
  /** Where it renders. Differs from occursOn when the occurrence was moved. */
  renderedOn: string;
  dayOfWeek: number;
  /** Tiết bắt đầu. */
  periodId: string;
  /** Số tiết THỰC SỰ chiếm sau khi cắt ở cuối buổi — luôn ≥ 1. */
  periodSpan: number;
  kind: TimetableKind;
  title: string;
  subjectId: string | null;
  subjectLabel: string | null;
  classLabel: string | null;
  room: string | null;
  note: string | null;
  overrideId: string | null;
  overrideAction: TimetableOverrideAction | null;
  /** True when the pattern has more than one occurrence within its own effective range, so an edit needs the scope dialog ("this" / "this-and-future" / "all"). */
  recurring: boolean;
}

export interface WeekSummary {
  /** Đếm theo TIẾT, không theo ô: một tiết đôi là 2. */
  totalPeriods: number;
  classCount: number;
  subjectCount: number;
  /** Total periods divided by the days that actually have a cell; 0 for an empty week. */
  averagePerTeachingDay: number;
}

export interface TimetableFilters {
  classLabel?: string | null;
  subjectLabel?: string | null;
}

export interface WeekGrid {
  weekStart: string;
  weekNumber: number;
  /** Thứ Hai … Chủ Nhật. */
  days: string[];
  cells: WeekCell[];
  summary: WeekSummary;
}

/** One square of the month grid — a single calendar day. */
export interface MonthDayCell {
  date: string;
  /** False for a day rendered only to fill out its row (belongs to an adjacent month). */
  inMonth: boolean;
  /** This day's occurrences, in period order. Not capped — a display cap is presentation, not domain. */
  cells: WeekCell[];
}

/** One row of the month grid: the seven days of one calendar week. */
export interface MonthWeekRow {
  /** Monday of this row, `YYYY-MM-DD` — what "go to this row's week" navigation would target. */
  weekStart: string;
  /** Thứ Hai … Chủ Nhật. */
  days: MonthDayCell[];
}

export interface MonthGrid {
  /** `YYYY-MM`. */
  month: string;
  weeks: MonthWeekRow[];
}
