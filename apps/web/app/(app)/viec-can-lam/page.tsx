import { redirect } from "next/navigation";
import { addIsoDays, isoWeekStart, vietnamDateOf, vietnamTimeOf } from "@soanday/domain";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { getSessionUser } from "../../../lib/auth/session-user.js";
import { listTodos, loadEntryLabels } from "../../../lib/todos/store.js";
import { loadTimetableBlock, toSession } from "../../../lib/dashboard/today.js";
import { listTeacherHomeroomClasses } from "../../../lib/dashboard/homeroom-summary.js";
import type { DashboardSession } from "../../../lib/dashboard/today-model.js";
import { TodoScreen } from "../../../components/todos/todo-screen.js";

export const dynamic = "force-dynamic";
export const metadata = { title: "Việc cần làm · 1giaovien" };

export default async function TodosPage() {
  const db = await createServerSupabase();
  const user = await getSessionUser(db);
  if (!user) redirect("/login");

  const clock = new Date();
  const today = vietnamDateOf(clock);
  const now = vietnamTimeOf(clock);
  const weekStart = isoWeekStart(today);

  const [todos, block, homeroomClasses] = await Promise.all([
    listTodos(db, user.id, clock),
    // TKB lỗi không được làm hỏng danh sách việc: chỉ mất lưới tuần và ô gõ @.
    loadTimetableBlock(db, user.id, weekStart).catch((error: unknown) => {
      console.error("viec-can-lam: timetable failed", error);
      return null;
    }),
    listTeacherHomeroomClasses(db, user.id).catch(() => []),
  ]);
  const entries = await loadEntryLabels(db, user.id, todos).catch(() => ({}));

  const sessions = (block?.cells ?? [])
    .map((cell) => toSession(cell, block?.periods ?? []))
    .filter((session): session is DashboardSession => session !== null)
    .sort((left, right) => left.date.localeCompare(right.date) || left.startTime.localeCompare(right.startTime));
  const horizon = addIsoDays(today, 7);
  const upcoming = sessions.filter((session) => session.kind !== "other"
    && (session.date === today ? session.endTime > now : session.date > today && session.date <= horizon));
  const weekEnd = addIsoDays(weekStart, 6);

  const classOptions = [...new Set([
    ...sessions.map((session) => session.classLabel).filter((label): label is string => Boolean(label)),
    ...homeroomClasses.map((klass) => klass.name),
    ...todos.map((todo) => todo.classLabel).filter((label): label is string => Boolean(label)),
  ])].sort((left, right) => left.localeCompare(right, "vi"));

  return (
    <TodoScreen
      initial={{ today, todos, entries }}
      upcomingSessions={upcoming}
      classOptions={classOptions}
      initialWeek={{
        today,
        weekStart,
        periods: block?.periods ?? [],
        sessions: sessions.filter((session) => session.date >= weekStart && session.date <= weekEnd),
        hasTimetable: block?.hasTimetable ?? false,
      }}
    />
  );
}
