import { addIsoDays, dayOfWeekOf, isoWeekStart } from "../timetable/week-dates.js";
import { vietnamDateOf } from "../timetable/vietnam-clock.js";

/**
 * Việc cần làm của giáo viên — quy tắc thuần, không hạ tầng.
 *
 * Mọi ngày là chuỗi `YYYY-MM-DD` theo giờ Việt Nam, giống thời khoá biểu: một
 * `Date` mang múi giờ, còn máy chủ chạy UTC.
 */

export const TODO_STATUSES = ["todo", "doing", "done"] as const;
export type TodoStatus = (typeof TODO_STATUSES)[number];

export const TODO_PRIORITIES = ["high", "medium", "low"] as const;
export type TodoPriority = (typeof TODO_PRIORITIES)[number];

export const TODO_CATEGORIES = ["teaching", "homeroom", "professional", "grading", "other"] as const;
export type TodoCategory = (typeof TODO_CATEGORIES)[number];

export const TODO_STATUS_LABELS: Record<TodoStatus, string> = {
  todo: "Chưa làm",
  doing: "Đang làm",
  done: "Đã xong",
};

export const TODO_PRIORITY_LABELS: Record<TodoPriority, string> = {
  high: "Cao",
  medium: "Trung bình",
  low: "Thấp",
};

export const TODO_CATEGORY_LABELS: Record<TodoCategory, string> = {
  teaching: "Giảng dạy",
  homeroom: "Chủ nhiệm",
  professional: "Chuyên môn",
  grading: "Chấm & nhập điểm",
  other: "Khác",
};

export const MAX_TODO_SUBTASKS = 30;
export const MAX_TODO_TITLE = 200;
export const MAX_TODO_NOTES = 4000;

export interface TodoSubtask {
  id: string;
  title: string;
  done: boolean;
}

export interface TeacherTodo {
  id: string;
  title: string;
  notes: string | null;
  status: TodoStatus;
  priority: TodoPriority;
  category: TodoCategory;
  /** `YYYY-MM-DD`, giờ Việt Nam. */
  dueDate: string | null;
  /** `HH:MM`; chỉ có khi có `dueDate`. */
  dueTime: string | null;
  classLabel: string | null;
  /** Mẫu lặp trong TKB; cùng `occursOn` xác định đúng một buổi dạy. */
  timetableEntryId: string | null;
  occursOn: string | null;
  subtasks: TodoSubtask[];
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type TodoBucket = "overdue" | "today" | "week" | "later" | "nodate" | "done";

export const TODO_BUCKET_ORDER: readonly TodoBucket[] = ["overdue", "today", "week", "later", "nodate", "done"];

export const TODO_BUCKET_LABELS: Record<TodoBucket, string> = {
  overdue: "Quá hạn",
  today: "Hôm nay",
  week: "Tuần này",
  later: "Sau này",
  nodate: "Chưa đặt hạn",
  done: "Đã xong",
};

/**
 * Nhóm của một việc so với `today`.
 *
 * Quá hạn tính theo NGÀY, không theo giờ: việc "hôm nay 08:45" mà bị đẩy sang
 * "Quá hạn" lúc 09:00 thì cả buổi sáng danh sách nhảy nhót và nhóm "Hôm nay"
 * rỗng dần đi — đúng lúc giáo viên cần nhìn nó nhất.
 */
export function todoBucket(todo: Pick<TeacherTodo, "status" | "dueDate">, today: string): TodoBucket {
  if (todo.status === "done") return "done";
  if (!todo.dueDate) return "nodate";
  if (todo.dueDate < today) return "overdue";
  if (todo.dueDate === today) return "today";
  const weekEnd = addIsoDays(isoWeekStart(today), 6);
  return todo.dueDate <= weekEnd ? "week" : "later";
}

export interface TodoOccurrenceKey {
  entryId: string;
  occursOn: string;
}

const PRIORITY_WEIGHT: Record<TodoPriority, number> = { high: 0, medium: 1, low: 2 };

/**
 * Việc hiện trên dashboard: chỉ việc quá hạn và hôm nay, theo thứ tự cố định —
 * quá hạn → việc của buổi dạy sắp tới → ưu tiên → giờ hạn → lúc tạo.
 * Không có yếu tố ngẫu nhiên hay AI, nên hai lần tải liền nhau ra cùng thứ tự.
 */
export function rankForDashboard(
  todos: readonly TeacherTodo[],
  options: { today: string; nextOccurrence: TodoOccurrenceKey | null },
): TeacherTodo[] {
  const { today, nextOccurrence } = options;
  const isNext = (todo: TeacherTodo): boolean =>
    nextOccurrence !== null
    && todo.timetableEntryId === nextOccurrence.entryId
    && todo.occursOn === nextOccurrence.occursOn;

  return todos
    .map((todo) => ({ todo, bucket: todoBucket(todo, today), next: isNext(todo) }))
    .filter((item) => item.bucket === "overdue" || item.bucket === "today")
    .sort((left, right) => {
      if (left.bucket !== right.bucket) return left.bucket === "overdue" ? -1 : 1;
      if (left.next !== right.next) return left.next ? -1 : 1;
      const byPriority = PRIORITY_WEIGHT[left.todo.priority] - PRIORITY_WEIGHT[right.todo.priority];
      if (byPriority !== 0) return byPriority;
      const byDate = (left.todo.dueDate ?? "").localeCompare(right.todo.dueDate ?? "");
      if (byDate !== 0) return byDate;
      // Việc không giờ xếp sau việc có giờ trong cùng ngày.
      const byTime = (left.todo.dueTime ?? "99:99").localeCompare(right.todo.dueTime ?? "99:99");
      if (byTime !== 0) return byTime;
      return left.todo.createdAt.localeCompare(right.todo.createdAt);
    })
    .map((item) => item.todo);
}

export interface TodoCounts {
  overdue: number;
  today: number;
  /** `week` + `later`. */
  upcoming: number;
  nodate: number;
  /** Xong trong ngày Việt Nam hôm nay — theo `completedAt`, không theo hạn. */
  doneToday: number;
  /** Mọi việc chưa xong. */
  open: number;
}

export function summarizeTodos(todos: readonly TeacherTodo[], today: string): TodoCounts {
  const counts: TodoCounts = { overdue: 0, today: 0, upcoming: 0, nodate: 0, doneToday: 0, open: 0 };
  for (const todo of todos) {
    const bucket = todoBucket(todo, today);
    if (bucket === "done") {
      if (todo.completedAt && vietnamDateOf(new Date(todo.completedAt)) === today) counts.doneToday += 1;
      continue;
    }
    counts.open += 1;
    if (bucket === "overdue") counts.overdue += 1;
    else if (bucket === "today") counts.today += 1;
    else if (bucket === "nodate") counts.nodate += 1;
    else counts.upcoming += 1;
  }
  return counts;
}

/**
 * Một ngày có đúng là một buổi của mẫu lặp không. `occursOn` luôn là ngày GỐC
 * của buổi (khoá override), kể cả khi buổi đó bị dời — nên chỉ cần khớp thứ và
 * khoảng hiệu lực.
 */
export function occurrenceMatchesEntry(
  entry: { dayOfWeek: number; effectiveFrom: string; effectiveTo: string },
  date: string,
): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  if (date < entry.effectiveFrom || date > entry.effectiveTo) return false;
  return dayOfWeekOf(date) === entry.dayOfWeek;
}

/**
 * Chuẩn hoá danh sách việc nhỏ trước khi lưu: cắt khoảng trắng, bỏ dòng rỗng,
 * tối đa `MAX_TODO_SUBTASKS`, và mỗi dòng một id riêng — id trùng làm hai
 * ô tick bật tắt cùng nhau.
 */
export function normalizeSubtasks(
  input: ReadonlyArray<{ id?: string | null; title: string; done?: boolean | null }>,
): TodoSubtask[] {
  const explicit = new Set(input.map((raw) => (typeof raw.id === "string" ? raw.id.trim() : "")).filter(Boolean));
  const used = new Set<string>();
  const result: TodoSubtask[] = [];
  let counter = 0;
  for (const raw of input) {
    if (result.length >= MAX_TODO_SUBTASKS) break;
    const title = raw.title.trim().slice(0, MAX_TODO_TITLE);
    if (!title) continue;
    let id = typeof raw.id === "string" ? raw.id.trim().slice(0, 64) : "";
    if (!id || used.has(id)) {
      // Id sinh ra không được đụng cả id có sẵn ở những dòng phía sau.
      do {
        counter += 1;
        id = `s${counter}`;
      } while (used.has(id) || explicit.has(id));
    }
    used.add(id);
    result.push({ id, title, done: raw.done === true });
  }
  return result;
}
