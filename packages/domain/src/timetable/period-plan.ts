import { TIMETABLE_SESSIONS, type TimetablePeriod, type TimetableSession } from "./types.js";

/**
 * Sinh bảng tiết từ vài con số giáo viên thật sự biết: một tiết dài bao nhiêu
 * phút, mỗi buổi bắt đầu lúc mấy giờ và có mấy tiết.
 *
 * Trước đây bộ tiết là một mảng 8 dòng cứng trong `defaults.ts`, hợp với THCS
 * dạy 45 phút. Tiểu học dạy 40 phút, có trường vào tiết 1 lúc 6h45, và nhiều
 * thầy cô dạy cả sáng lẫn chiều — không ai sửa được tám dòng đó.
 *
 * Giờ nghỉ theo đúng nếp Việt Nam: nghỉ ngắn giữa các tiết, và MỘT lần ra chơi
 * dài giữa buổi. Bộ mặc định cũ cũng đúng như vậy (5 phút, riêng sau tiết 2
 * nghỉ 15 phút), nên đây là mô tả lại thứ đã có chứ không phải quy ước mới.
 */

export interface SessionPlanInput {
  /** Số tiết của buổi này. 0 nghĩa là buổi này không dạy. */
  periods: number;
  /** Giờ vào tiết 1 của buổi, "HH:MM". */
  startTime: string;
}

export interface PeriodPlanInput {
  /** Số phút mỗi tiết. Mặc định 45; tiểu học thường 40. */
  lessonMinutes: number;
  /** Nghỉ giữa hai tiết liền nhau, phút. */
  shortBreakMinutes: number;
  /** Ra chơi dài: nghỉ bao nhiêu phút. */
  longBreakMinutes: number;
  /** Ra chơi dài đặt sau tiết thứ mấy TRONG BUỔI. 0 = không có ra chơi dài. */
  longBreakAfterPeriod: number;
  sessions: Record<TimetableSession, SessionPlanInput>;
}

/** Đúng bộ tiết mà tài khoản mới vẫn được gieo, viết lại dưới dạng tham số. */
export const DEFAULT_PERIOD_PLAN: PeriodPlanInput = {
  lessonMinutes: 45,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  longBreakAfterPeriod: 2,
  sessions: {
    morning: { periods: 5, startTime: "07:00" },
    afternoon: { periods: 3, startTime: "13:30" },
    evening: { periods: 0, startTime: "18:00" },
  },
};

/** Trần của `timetable_periods_position_check` trong cơ sở dữ liệu. */
export const MAX_PERIODS_PER_DAY = 20;

function toMinutes(time: string): number {
  const [hours, minutes] = time.split(":");
  return Number(hours) * 60 + Number(minutes);
}

function toTime(minutes: number): string {
  // Kẹp trong một ngày: buổi tối bắt đầu muộn cộng nhiều tiết có thể vượt
  // 24:00, mà cột `time` của Postgres không nhận "24:30".
  const clamped = Math.min(minutes, 23 * 60 + 59);
  const hours = Math.floor(clamped / 60);
  const rest = clamped % 60;
  return `${String(hours).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

export type PlannedPeriod = Omit<TimetablePeriod, "id">;

/**
 * Trả về bảng tiết theo thứ tự trong ngày. `position` chạy liền 1..N qua cả ba
 * buổi (cơ sở dữ liệu đòi duy nhất theo giáo viên), còn `label` đánh lại từ 1 ở
 * mỗi buổi — đó mới là con số thầy cô đọc.
 */
export function planPeriods(input: PeriodPlanInput): PlannedPeriod[] {
  const planned: PlannedPeriod[] = [];
  let position = 0;

  for (const session of TIMETABLE_SESSIONS) {
    const plan = input.sessions[session];
    if (!plan || plan.periods <= 0) continue;

    let cursor = toMinutes(plan.startTime);
    for (let ordinal = 1; ordinal <= plan.periods; ordinal += 1) {
      if (position >= MAX_PERIODS_PER_DAY) return planned;
      position += 1;

      const start = cursor;
      const end = start + input.lessonMinutes;
      planned.push({
        position,
        session,
        label: `Tiết ${ordinal}`,
        startTime: toTime(start),
        endTime: toTime(end),
      });

      // Nghỉ SAU tiết vừa xếp, nên tiết cuối buổi không cộng thêm gì.
      const isLongBreak = input.longBreakAfterPeriod > 0 && ordinal === input.longBreakAfterPeriod;
      cursor = end + (isLongBreak ? input.longBreakMinutes : input.shortBreakMinutes);
    }
  }

  return planned;
}

/**
 * Buổi suy ra từ giờ bắt đầu. Dùng để gán buổi cho bộ tiết cũ chưa có cột
 * `session`, và để đoán lại buổi khi giáo viên tự sửa giờ một tiết.
 */
export function sessionFromStartTime(startTime: string): TimetableSession {
  const minutes = toMinutes(startTime);
  if (minutes < 12 * 60) return "morning";
  if (minutes < 18 * 60) return "afternoon";
  return "evening";
}

/**
 * Đánh lại nhãn "Tiết N" trong từng buổi theo đúng thứ tự trong ngày.
 *
 * Cần đến khi giáo viên sửa tay giờ một tiết và nó nhảy sang buổi khác: giữ
 * nhãn cũ thì buổi chiều có thể hiện "Tiết 1, Tiết 4, Tiết 5" — đọc vô nghĩa.
 */
export function relabelBySession(periods: PlannedPeriod[]): PlannedPeriod[] {
  const ordered = [...periods].sort((left, right) => left.position - right.position);
  const seen = new Map<TimetableSession, number>();

  return ordered.map((period) => {
    const next = (seen.get(period.session) ?? 0) + 1;
    seen.set(period.session, next);
    return { ...period, label: `Tiết ${next}` };
  });
}
