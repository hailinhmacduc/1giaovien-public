import type { TimetableKind } from "./types.js";

/**
 * Legend order and Vietnamese label for the six cell kinds.
 *
 * Presentation (Tailwind class strings) does NOT live here. It lives in
 * `apps/web/components/timetable/kind-styles.ts` instead — Tailwind only
 * scans source text under `apps/web` (see `apps/web/tailwind.config.ts`),
 * so a class string placed in this package would compile fine and produce
 * no CSS at all, silently. See `test/timetable-kinds.test.ts` for the guard
 * that keeps Tailwind classes out of this directory.
 */
export const TIMETABLE_KIND_ORDER: readonly TimetableKind[] = [
  "lesson", "other", "homeroom", "exam", "tutoring", "review",
] as const;

export const TIMETABLE_KIND_LABELS: Record<TimetableKind, string> = {
  lesson: "Tiết dạy",
  other: "Hoạt động khác",
  homeroom: "Sinh hoạt lớp",
  exam: "Kiểm tra / Đánh giá",
  tutoring: "Phụ đạo / Bồi dưỡng",
  review: "Ôn tập",
};

/**
 * Nhãn ngắn cho bảng chú thích — nơi sáu nhãn phải đứng chung một hàng, cả
 * trên màn hình lẫn trong PDF. Đây là chữ, không phải class Tailwind, nên nó
 * thuộc về đây cùng `TIMETABLE_KIND_LABELS` chứ không phải về `apps/web`.
 */
export const TIMETABLE_KIND_SHORT_LABELS: Record<TimetableKind, string> = {
  lesson: "Tiết dạy",
  other: "Khác",
  homeroom: "Sinh hoạt",
  exam: "Kiểm tra",
  tutoring: "Phụ đạo",
  review: "Ôn tập",
};

export function isTimetableKind(value: unknown): value is TimetableKind {
  return typeof value === "string" && value in TIMETABLE_KIND_LABELS;
}

/** Vietnamese column headings, index 0 = Thứ Hai … 6 = Chủ Nhật (= `dayOfWeek - 2`). */
export const TIMETABLE_DAY_LABELS: readonly string[] = [
  "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật",
] as const;
