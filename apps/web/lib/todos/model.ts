import {
  TODO_CATEGORY_LABELS, TODO_PRIORITY_LABELS, dayOfWeekOf, todoBucket,
  type TeacherTodo, type TimetableKind,
} from "@soanday/domain";

/** Dữ liệu dùng ở client cho Việc cần làm — không import gì phía server. */

/** Đủ để vẽ chip "Toán · 6A1 · T3 15/09 08:50" cho một việc đã gắn buổi dạy. */
export interface TodoEntryLabel {
  entryId: string;
  title: string;
  classLabel: string | null;
  kind: TimetableKind;
  room: string | null;
  startTime: string | null;
  periodLabel: string | null;
}

export interface TodosPayload {
  today: string;
  todos: TeacherTodo[];
  entries: Record<string, TodoEntryLabel>;
}

/** Một buổi dạy có thể gắn việc vào — dạng rút gọn của DashboardSession. */
export interface LinkableSession {
  key: string;
  entryId: string;
  occursOn: string;
  date: string;
  startTime: string;
  endTime: string;
  periodLabel: string;
  sessionLabel: string;
  kind: TimetableKind;
  title: string;
  classLabel: string | null;
  room: string | null;
}

const SHORT_DAY: Record<number, string> = { 2: "T2", 3: "T3", 4: "T4", 5: "T5", 6: "T6", 7: "T7", 8: "CN" };

export function shortDay(date: string): string {
  return SHORT_DAY[dayOfWeekOf(date)] ?? "";
}

/** "15/09". */
export function dayMonth(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

export function sessionChipText(parts: { title: string; classLabel: string | null; date: string; startTime: string | null }): string {
  const head = parts.classLabel ? `${parts.title} · ${parts.classLabel}` : parts.title;
  return `${head} · ${shortDay(parts.date)} ${parts.startTime ?? dayMonth(parts.date)}`;
}

export function todoLinkText(todo: TeacherTodo, entries: Record<string, TodoEntryLabel>): string | null {
  if (!todo.timetableEntryId || !todo.occursOn) return null;
  const entry = entries[todo.timetableEntryId];
  if (!entry) return null;
  return sessionChipText({ title: entry.title, classLabel: entry.classLabel, date: todo.occursOn, startTime: entry.startTime });
}

export type DueTone = "overdue" | "today" | "soon" | "none" | "done";

export function dueDisplay(todo: TeacherTodo, today: string): { text: string; tone: DueTone } {
  if (!todo.dueDate) return { text: "Chưa đặt hạn", tone: "none" };
  const time = todo.dueTime ? ` ${todo.dueTime}` : "";
  const bucket = todoBucket(todo, today);
  if (bucket === "done") return { text: `${shortDay(todo.dueDate)} ${dayMonth(todo.dueDate)}`, tone: "done" };
  if (bucket === "overdue") return { text: `Quá hạn · ${shortDay(todo.dueDate)} ${dayMonth(todo.dueDate)}`, tone: "overdue" };
  if (bucket === "today") return { text: `Hôm nay${time}`, tone: "today" };
  return { text: `${shortDay(todo.dueDate)} ${dayMonth(todo.dueDate)}${time}`, tone: "soon" };
}

/**
 * Class Tailwind đầy đủ (không ghép chuỗi) để trình quét của Tailwind thấy.
 * Nền nhạt dùng bảng màu mặc định: token var() (jade, brand…) không có nấc 50 kèm alpha.
 */
export const DUE_TONE_CLASS: Record<DueTone, string> = {
  overdue: "bg-red-50 text-red-700",
  today: "bg-gold-200 text-gold-900",
  soon: "bg-ink-100 text-ink-700",
  none: "bg-ink-100 text-ink-500",
  done: "bg-ink-100 text-ink-500",
};

export const PRIORITY_PILL_CLASS: Record<TeacherTodo["priority"], string> = {
  high: "bg-red-50 text-red-700",
  medium: "bg-gold-200 text-gold-900",
  low: "bg-ink-100 text-ink-700",
};

export const PRIORITY_FLAG_CLASS: Record<TeacherTodo["priority"], string> = {
  high: "text-red-600",
  medium: "text-gold-600",
  low: "text-ink-300",
};

export const STATUS_PILL_CLASS: Record<TeacherTodo["status"], string> = {
  todo: "bg-ink-100 text-ink-700",
  doing: "bg-brand-50 text-brand-700",
  done: "bg-emerald-50 text-emerald-700",
};

export const CATEGORY_PILL_CLASS: Record<TeacherTodo["category"], string> = {
  teaching: "bg-brand-50 text-brand-700",
  homeroom: "bg-emerald-50 text-emerald-700",
  professional: "bg-violet-50 text-violet-700",
  grading: "bg-gold-200 text-gold-900",
  other: "bg-ink-100 text-ink-700",
};

export { TODO_CATEGORY_LABELS, TODO_PRIORITY_LABELS };
