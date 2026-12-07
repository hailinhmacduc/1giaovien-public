import type { SupabaseClient } from "@supabase/supabase-js";
import {
  TIMETABLE_SESSION_SHORT, addIsoDays, coveredPeriods, dayOfWeekOf, isoWeekNumber, isoWeekStart,
  periodRangeLabel, rankForDashboard, resolveWeek, summarizeTodos, todoBucket, vietnamDateOf, vietnamTimeOf,
  type TeacherTodo, type TimetableEntry, type TimetablePeriod, type TodoCounts, type WeekCell,
} from "@soanday/domain";
import { toEntry, toOverride, toPeriod, toTerm } from "../timetable/serialize.js";
import { listTodos, loadEntryLabels } from "../todos/store.js";
import type { TodoEntryLabel } from "../todos/model.js";
import { listTeacherHomeroomClasses, loadHomeroomSummary } from "./homeroom-summary.js";
import {
  sessionKey, spotlightSession,
  type DashboardSession, type DashboardTodayData, type DashboardWeekDay, type TeachingClass,
} from "./today-model.js";

/**
 * Gói dữ liệu cho phần giữa dashboard.
 *
 * Ba khối (thời khoá biểu, việc cần làm, lớp chủ nhiệm) chạy song song và
 * HỎNG ĐỘC LẬP: một bảng lỗi chỉ tắt đúng thẻ của nó, không làm trắng cả
 * trang mà giáo viên mở mỗi sáng.
 *
 * Chỉ ĐỌC. Không gọi `ensureTimetableBootstrap` — nó gieo học kỳ và bộ tiết
 * mặc định, nghĩa là tải dashboard sẽ ghi DB cho người chưa từng mở TKB.
 */

const TOP_TODOS = 5;
const EMPTY_COUNTS: TodoCounts = { overdue: 0, today: 0, upcoming: 0, nodate: 0, doneToday: 0, open: 0 };

interface TimetableBlock {
  periods: TimetablePeriod[];
  cells: WeekCell[];
  hasTimetable: boolean;
}

export async function loadTimetableBlock(db: SupabaseClient, userId: string, weekStart: string): Promise<TimetableBlock> {
  const [termRows, periodRows] = await Promise.all([
    db.from("timetable_terms").select("*").eq("owner_user_id", userId).order("start_date", { ascending: false }),
    db.from("timetable_periods").select("*").eq("owner_user_id", userId).order("position", { ascending: true }),
  ]);
  if (termRows.error) throw termRows.error;
  if (periodRows.error) throw periodRows.error;

  const terms = (termRows.data ?? []).map(toTerm);
  const periods = (periodRows.data ?? []).map(toPeriod);
  const term = terms.find((candidate) => candidate.isCurrent) ?? terms[0];
  if (!term || periods.length === 0) return { periods, cells: [], hasTimetable: false };

  // Hai tuần: "ngày mai" của Chủ Nhật và "7 ngày tới" đều lấn sang tuần sau.
  const rangeEnd = addIsoDays(weekStart, 13);
  const entryRows = await db
    .from("timetable_entries").select("*")
    .eq("owner_user_id", userId).eq("term_id", term.id)
    .lte("effective_from", rangeEnd).gte("effective_to", weekStart);
  if (entryRows.error) throw entryRows.error;
  const entries: TimetableEntry[] = (entryRows.data ?? []).map(toEntry);
  if (entries.length === 0) return { periods, cells: [], hasTimetable: false };

  const overrideRows = await db
    .from("timetable_overrides").select("*")
    .eq("owner_user_id", userId)
    .in("entry_id", entries.map((entry) => entry.id))
    .or(`and(occurs_on.gte.${weekStart},occurs_on.lte.${rangeEnd}),and(moved_to_date.gte.${weekStart},moved_to_date.lte.${rangeEnd})`);
  if (overrideRows.error) throw overrideRows.error;
  const overrides = (overrideRows.data ?? []).map(toOverride);

  const cells = [weekStart, addIsoDays(weekStart, 7)]
    .flatMap((start) => resolveWeek({ periods, entries, overrides, weekStart: start }).cells);
  return { periods, cells, hasTimetable: true };
}

/** Buổi bị huỷ trong tuần — resolveWeek bỏ hẳn chúng khỏi lưới nên phải đọc riêng. */
async function loadCancelled(
  db: SupabaseClient, userId: string, weekStart: string,
): Promise<Array<{ date: string; label: string }>> {
  const rows = await db
    .from("timetable_overrides").select("occurs_on, timetable_entries(title, class_label)")
    .eq("owner_user_id", userId).eq("action", "cancelled")
    .gte("occurs_on", weekStart).lte("occurs_on", addIsoDays(weekStart, 6))
    .order("occurs_on", { ascending: true }).limit(10);
  if (rows.error) throw rows.error;
  return (rows.data ?? []).map((raw) => {
    const row = raw as Record<string, unknown>;
    const entry = (Array.isArray(row.timetable_entries) ? row.timetable_entries[0] : row.timetable_entries) as Record<string, unknown> | null;
    const title = typeof entry?.title === "string" ? entry.title : "Tiết học";
    const klass = typeof entry?.class_label === "string" && entry.class_label ? ` ${entry.class_label}` : "";
    return { date: String(row.occurs_on), label: `${title}${klass}` };
  });
}

export function toSession(cell: WeekCell, periods: TimetablePeriod[]): DashboardSession | null {
  const covered = coveredPeriods(periods, cell.periodId, cell.periodSpan);
  const first = covered[0];
  const last = covered[covered.length - 1];
  if (!first || !last) return null;
  return {
    key: sessionKey(cell.entryId, cell.occursOn),
    entryId: cell.entryId,
    occursOn: cell.occursOn,
    date: cell.renderedOn,
    startTime: first.startTime,
    endTime: last.endTime,
    periodId: first.id,
    periodLabel: periodRangeLabel(covered),
    sessionLabel: TIMETABLE_SESSION_SHORT[first.session],
    periodSpan: covered.length,
    kind: cell.kind,
    title: cell.title,
    subjectLabel: cell.subjectLabel,
    classLabel: cell.classLabel,
    room: cell.room,
    note: cell.note,
    moved: cell.overrideAction === "moved",
  };
}

const byTime = (left: DashboardSession, right: DashboardSession) =>
  left.date.localeCompare(right.date) || left.startTime.localeCompare(right.startTime);

export async function loadDashboardToday(
  db: SupabaseClient,
  userId: string,
  options: { now?: Date; homeroomClassId?: string | null } = {},
): Promise<DashboardTodayData> {
  const clock = options.now ?? new Date();
  const today = vietnamDateOf(clock);
  const now = vietnamTimeOf(clock);
  const tomorrow = addIsoDays(today, 1);
  const weekStart = isoWeekStart(today);
  // Nửa đêm Thứ Hai giờ Việt Nam = 17:00 Chủ Nhật UTC.
  const weekStartUtc = new Date(`${weekStart}T00:00:00+07:00`).toISOString();

  const [timetable, cancelled, todos, homeroom] = await Promise.allSettled([
    loadTimetableBlock(db, userId, weekStart),
    loadCancelled(db, userId, weekStart),
    listTodos(db, userId, clock),
    (async () => {
      const classes = await listTeacherHomeroomClasses(db, userId);
      const chosen = classes.find((klass) => klass.id === options.homeroomClassId) ?? classes[0];
      return {
        classes: classes.map((klass) => ({ id: klass.id, name: klass.name })),
        summary: chosen ? await loadHomeroomSummary(db, chosen, { today, weekStartUtc }) : null,
      };
    })(),
  ]);

  for (const [label, result] of [["timetable", timetable], ["cancelled", cancelled], ["todos", todos], ["homeroom", homeroom]] as const) {
    if (result.status === "rejected") console.error(`dashboard today: ${label} block failed`, result.reason);
  }

  const block = timetable.status === "fulfilled" ? timetable.value : { periods: [], cells: [], hasTimetable: false };
  const sessions = block.cells
    .map((cell) => toSession(cell, block.periods))
    .filter((session): session is DashboardSession => session !== null)
    .sort(byTime);

  const todaySessions = sessions.filter((session) => session.date === today);
  const tomorrowSessions = sessions.filter((session) => session.date === tomorrow);
  const horizon = addIsoDays(today, 7);
  const upcomingSessions = sessions
    .filter((session) => session.kind !== "other")
    .filter((session) => (session.date === today ? session.endTime > now : session.date > today && session.date <= horizon))
    .slice(0, 12);

  const allTodos: TeacherTodo[] = todos.status === "fulfilled" ? todos.value : [];
  const spotlight = spotlightSession({ todaySessions, tomorrowSessions }, now);
  const ranked = rankForDashboard(allTodos, {
    today,
    nextOccurrence: spotlight ? { entryId: spotlight.session.entryId, occursOn: spotlight.session.occursOn } : null,
  });
  const visibleKeys = new Set([...todaySessions, ...tomorrowSessions].map((session) => session.key));
  const doneToday = allTodos.filter((todo) => todo.status === "done" && todo.completedAt !== null && vietnamDateOf(new Date(todo.completedAt)) === today);
  const relevant = new Map<string, TeacherTodo>();
  for (const todo of [...ranked, ...doneToday]) relevant.set(todo.id, todo);
  for (const todo of allTodos) {
    if (todo.timetableEntryId && todo.occursOn && visibleKeys.has(sessionKey(todo.timetableEntryId, todo.occursOn))) {
      relevant.set(todo.id, todo);
    }
  }

  let entries: Record<string, TodoEntryLabel> = {};
  try {
    entries = await loadEntryLabels(db, userId, [...relevant.values()]);
  } catch (error) {
    // Chỉ mất chip tên buổi dạy; danh sách việc vẫn hiện.
    console.error("dashboard today: entry labels failed", error);
  }

  const weekDays: DashboardWeekDay[] = Array.from({ length: 7 }, (_, index) => {
    const date = addIsoDays(weekStart, index);
    const due = allTodos.filter((todo) => todo.dueDate === date && todo.status !== "done");
    return {
      date,
      dayOfWeek: dayOfWeekOf(date),
      periods: sessions.filter((session) => session.date === date && session.kind !== "other")
        .reduce((sum, session) => sum + session.periodSpan, 0),
      dueOpen: due.length,
      dueOverdue: due.filter((todo) => todoBucket(todo, today) === "overdue").length,
    };
  });

  const classMap = new Map<string, { subjects: Set<string>; periods: number }>();
  for (const session of sessions) {
    if (session.date < weekStart || session.date > addIsoDays(weekStart, 6) || !session.classLabel || session.kind === "other") continue;
    const entry = classMap.get(session.classLabel) ?? { subjects: new Set<string>(), periods: 0 };
    entry.subjects.add(session.subjectLabel ?? session.title);
    entry.periods += session.periodSpan;
    classMap.set(session.classLabel, entry);
  }
  const teachingClasses: TeachingClass[] = [...classMap.entries()]
    .map(([label, value]) => ({ label, subjects: [...value.subjects], periodsPerWeek: value.periods }))
    .sort((left, right) => left.label.localeCompare(right.label, "vi"));

  return {
    today,
    now,
    weekStart,
    weekNumber: isoWeekNumber(today),
    hasTimetable: block.hasTimetable,
    timetableError: timetable.status === "rejected",
    todaySessions,
    tomorrowSessions,
    upcomingSessions,
    week: {
      days: weekDays,
      totalPeriods: weekDays.reduce((sum, day) => sum + day.periods, 0),
      cancelled: cancelled.status === "fulfilled" ? cancelled.value : [],
    },
    teachingClasses,
    todosError: todos.status === "rejected",
    todos: [...relevant.values()],
    topTodoIds: ranked.slice(0, TOP_TODOS).map((todo) => todo.id),
    todoCounts: todos.status === "fulfilled" ? summarizeTodos(allTodos, today) : EMPTY_COUNTS,
    entries,
    homeroomError: homeroom.status === "rejected",
    homeroomClasses: homeroom.status === "fulfilled" ? homeroom.value.classes : [],
    homeroom: homeroom.status === "fulfilled" ? homeroom.value.summary : null,
  };
}
