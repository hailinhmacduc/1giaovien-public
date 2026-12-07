import { TIMETABLE_DAY_LABELS } from "./kinds.js";
import { dayOfWeekOf } from "./week-dates.js";

/**
 * "Bây giờ" theo đồng hồ của giáo viên.
 *
 * Máy chủ chạy UTC, giáo viên đọc mọi thứ theo giờ Việt Nam. Việt Nam là
 * UTC+7 CỐ ĐỊNH, không có giờ mùa hè, nên phép đổi là một phép cộng hằng số —
 * không cần thư viện múi giờ, và không bao giờ được dùng `new Date().getDate()`
 * (trên máy chủ UTC nó trả về ngày hôm trước suốt từ 17:00 tới nửa đêm).
 */

const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;

function shifted(now: Date): Date {
  return new Date(now.getTime() + VIETNAM_OFFSET_MS);
}

/** Ngày ở Việt Nam tại thời điểm `now`, dạng `YYYY-MM-DD`. */
export function vietnamDateOf(now: Date): string {
  const local = shifted(now);
  const year = String(local.getUTCFullYear()).padStart(4, "0");
  const month = String(local.getUTCMonth() + 1).padStart(2, "0");
  const day = String(local.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Giờ ở Việt Nam tại thời điểm `now`, dạng `HH:MM` 24 giờ. */
export function vietnamTimeOf(now: Date): string {
  const local = shifted(now);
  return `${String(local.getUTCHours()).padStart(2, "0")}:${String(local.getUTCMinutes()).padStart(2, "0")}`;
}

/** Tên thứ tiếng Việt của một ngày `YYYY-MM-DD`, kể cả Chủ Nhật. */
export function vietnameseDayLabel(date: string): string {
  return TIMETABLE_DAY_LABELS[dayOfWeekOf(date) - 2] ?? "";
}
