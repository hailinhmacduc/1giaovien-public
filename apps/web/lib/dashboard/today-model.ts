import type { TeacherTodo, TimetableKind, TodoCounts } from "@soanday/domain";
import type { TodoEntryLabel } from "../todos/model.js";

/**
 * Hợp đồng dữ liệu của phần giữa dashboard — dùng chung cho server loader và
 * component client, nên file này KHÔNG được import gì từ phía server.
 */

export type SessionPhase = "done" | "live" | "next" | "upcoming";

export interface DashboardSession {
  /** `${entryId}|${occursOn}` — cùng khoá với việc cần làm gắn buổi. */
  key: string;
  entryId: string;
  /** Ngày gốc của buổi (khoá override, khoá liên kết việc). */
  occursOn: string;
  /** Ngày buổi thật sự diễn ra — khác `occursOn` khi bị dời. */
  date: string;
  startTime: string;
  endTime: string;
  /** Tiết bắt đầu (sau khi áp dời lịch) — để đặt buổi vào lưới tuần. */
  periodId: string;
  /** "Tiết 3" hoặc "Tiết 3–4". */
  periodLabel: string;
  /** "Sáng" / "Chiều" / "Tối". */
  sessionLabel: string;
  periodSpan: number;
  kind: TimetableKind;
  title: string;
  subjectLabel: string | null;
  classLabel: string | null;
  room: string | null;
  note: string | null;
  moved: boolean;
}

export interface DashboardWeekDay {
  date: string;
  dayOfWeek: number;
  /** Số TIẾT dạy (tiết đôi = 2), không tính buổi họp/khác. */
  periods: number;
  /** Việc chưa xong có hạn đúng ngày này. */
  dueOpen: number;
  dueOverdue: number;
}

export interface TeachingClass {
  label: string;
  subjects: string[];
  periodsPerWeek: number;
}

export interface HomeroomAttentionItem {
  id: string;
  studentName: string;
  initials: string;
  reason: string;
  riskLevel: string;
}

export interface HomeroomSummary {
  classId: string;
  name: string;
  room: string | null;
  schoolYear: string;
  studentCount: number;
  attendance: {
    present: number;
    late: number;
    excusedAbsent: number;
    unexcusedAbsent: number;
    total: number;
    absentees: Array<{ name: string; excused: boolean }>;
  } | null;
  attention: HomeroomAttentionItem[];
  attentionTotal: number;
  nextParentMeeting: { date: string; title: string | null } | null;
  fund: { name: string; paid: number; total: number } | null;
  leadingGroup: { name: string; points: number } | null;
}

export interface DashboardTodayData {
  today: string;
  /** `HH:MM` giờ Việt Nam tại lúc tải. */
  now: string;
  weekStart: string;
  weekNumber: number;
  hasTimetable: boolean;
  timetableError: boolean;
  todaySessions: DashboardSession[];
  tomorrowSessions: DashboardSession[];
  /** Buổi từ bây giờ tới hết 7 ngày tới — cho ô gõ @ gắn việc. */
  upcomingSessions: DashboardSession[];
  week: { days: DashboardWeekDay[]; totalPeriods: number; cancelled: Array<{ date: string; label: string }> };
  teachingClasses: TeachingClass[];
  todosError: boolean;
  /** Việc cần hiển thị: quá hạn/hôm nay đã xếp hạng + việc gắn buổi hôm nay/ngày mai + việc xong hôm nay. */
  todos: TeacherTodo[];
  /** Id theo thứ tự hiển thị trên thẻ Việc cần làm (tối đa 5). */
  topTodoIds: string[];
  todoCounts: TodoCounts;
  /** Nhãn buổi dạy cho các việc đã gắn TKB nằm ngoài hôm nay/ngày mai. */
  entries: Record<string, TodoEntryLabel>;
  homeroomError: boolean;
  homeroomClasses: Array<{ id: string; name: string }>;
  homeroom: HomeroomSummary | null;
}

export const sessionKey = (entryId: string, occursOn: string): string => `${entryId}|${occursOn}`;

/** Trạng thái các buổi TRONG NGÀY so với giờ `now` — tính lại mỗi phút ở client. */
export function phasesFor(sessions: readonly DashboardSession[], now: string): Map<string, SessionPhase> {
  const phases = new Map<string, SessionPhase>();
  let nextAssigned = sessions.some((session) => session.startTime <= now && now < session.endTime);
  for (const session of sessions) {
    if (session.endTime <= now) phases.set(session.key, "done");
    else if (session.startTime <= now) phases.set(session.key, "live");
    else if (!nextAssigned) {
      phases.set(session.key, "next");
      nextAssigned = true;
    } else phases.set(session.key, "upcoming");
  }
  return phases;
}

/** Buổi nổi bật trên hero: đang dạy → buổi kế tiếp hôm nay → buổi đầu ngày mai. */
export function spotlightSession(
  data: Pick<DashboardTodayData, "todaySessions" | "tomorrowSessions">,
  now: string,
): { session: DashboardSession; phase: SessionPhase | "tomorrow" } | null {
  const teaching = (list: readonly DashboardSession[]) => list.filter((session) => session.kind !== "other");
  const phases = phasesFor(data.todaySessions, now);
  const today = teaching(data.todaySessions);
  const live = today.find((session) => phases.get(session.key) === "live");
  if (live) return { session: live, phase: "live" };
  const upcoming = today.find((session) => session.startTime > now);
  if (upcoming) return { session: upcoming, phase: "next" };
  const tomorrow = teaching(data.tomorrowSessions)[0];
  return tomorrow ? { session: tomorrow, phase: "tomorrow" } : null;
}

/** Số phút từ `now` tới `time` (cùng ngày); âm nếu đã qua. */
export function minutesBetween(now: string, time: string): number {
  const toMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
  return toMinutes(time) - toMinutes(now);
}

export function countdownLabel(minutes: number): string {
  if (minutes <= 0) return "đang diễn ra";
  if (minutes < 60) return `còn ${minutes} phút`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `còn ${hours} giờ` : `còn ${hours} giờ ${rest} phút`;
}
