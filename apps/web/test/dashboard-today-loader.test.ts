import { describe, expect, it, vi } from "vitest";
import { loadDashboardToday } from "../lib/dashboard/today.js";
import { phasesFor, spotlightSession } from "../lib/dashboard/today-model.js";

const USER = "user-1";

type Result = { data: unknown; error: unknown; count?: number | null };
type Handler = (filters: Array<[string, unknown[]]>) => Result;

/** Supabase giả: kết quả chọn theo tên bảng; bộ lọc được ghi lại cho handler đọc. */
function fakeDb(handlers: Record<string, Handler>) {
  const from = (table: string) => {
    const filters: Array<[string, unknown[]]> = [];
    const run = (): Promise<Result> => {
      const handler = handlers[table];
      return Promise.resolve(handler ? handler(filters) : { data: [], error: null });
    };
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq", "neq", "gte", "lte", "in", "or", "not", "order", "limit"]) {
      chain[method] = (...args: unknown[]) => { filters.push([method, args]); return chain; };
    }
    chain.maybeSingle = () => run().then((result) => ({ ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data }));
    chain.single = chain.maybeSingle;
    chain.then = (resolve: (value: Result) => unknown, reject?: (reason: unknown) => unknown) => run().then(resolve, reject);
    return chain;
  };
  return { from } as never;
}

const has = (filters: Array<[string, unknown[]]>, method: string, column: string, value?: unknown) =>
  filters.some(([m, args]) => m === method && args[0] === column && (value === undefined || args[1] === value));

const PERIODS = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", start_time: "07:00:00", end_time: "07:45:00" },
  { id: "p2", position: 2, session: "morning", label: "Tiết 2", start_time: "07:50:00", end_time: "08:35:00" },
  { id: "p3", position: 3, session: "morning", label: "Tiết 3", start_time: "08:50:00", end_time: "09:35:00" },
  { id: "p6", position: 6, session: "afternoon", label: "Tiết 1", start_time: "13:30:00", end_time: "14:15:00" },
];
const entry = (id: string, day: number, period: string, extra: Record<string, unknown> = {}) => ({
  id, term_id: "term", day_of_week: day, period_id: period, period_span: 1, kind: "lesson", title: "Toán",
  subject_id: null, subject_label: "Toán", class_label: "6A1", room: "A101", note: null,
  effective_from: "2026-09-01", effective_to: "2027-01-15", ...extra,
});

// Thứ Ba 15/09/2026, 08:38 giờ Việt Nam.
const NOW = new Date("2026-09-15T01:38:00Z");

function timetableHandlers(extra: Record<string, Handler> = {}): Record<string, Handler> {
  return {
    timetable_terms: () => ({ data: [{ id: "term", name: "HK1", start_date: "2026-09-01", end_date: "2027-01-15", is_current: true }], error: null }),
    timetable_periods: () => ({ data: PERIODS, error: null }),
    timetable_entries: () => ({
      data: [
        entry("e-t1", 3, "p1", { class_label: "6A2" }),
        entry("e-t3", 3, "p3"),
        entry("e-t6", 3, "p6", { class_label: "6A3", period_span: 1 }),
        entry("e-meeting", 3, "p2", { kind: "other", title: "Họp tổ", class_label: null }),
        entry("e-wed", 4, "p2", { class_label: "6A3" }),
        entry("e-fri", 6, "p1"),
      ],
      error: null,
    }),
    timetable_overrides: (filters) => has(filters, "eq", "action", "cancelled")
      ? { data: [{ occurs_on: "2026-09-18", timetable_entries: { title: "Toán", class_label: "6A1" } }], error: null }
      : { data: [{ id: "o1", entry_id: "e-fri", occurs_on: "2026-09-18", action: "cancelled" }], error: null },
    teacher_todos: () => ({
      data: [
        { id: "t-next", title: "In phiếu", status: "todo", priority: "low", category: "teaching", due_date: "2026-09-15", due_time: null, timetable_entry_id: "e-t3", occurs_on: "2026-09-15", subtasks: [], created_at: "2026-09-14T00:00:00Z", updated_at: "x" },
        { id: "t-high", title: "Chấm bài", status: "todo", priority: "high", category: "grading", due_date: "2026-09-15", due_time: "17:00:00", subtasks: [], created_at: "2026-09-14T00:00:00Z", updated_at: "x" },
        { id: "t-over", title: "Nộp kế hoạch", status: "todo", priority: "medium", category: "professional", due_date: "2026-09-14", subtasks: [], created_at: "2026-09-13T00:00:00Z", updated_at: "x" },
        { id: "t-wed", title: "Chuẩn bị ôn tập", status: "todo", priority: "medium", category: "teaching", due_date: "2026-09-16", timetable_entry_id: "e-wed", occurs_on: "2026-09-16", subtasks: [], created_at: "2026-09-14T00:00:00Z", updated_at: "x" },
        { id: "t-later", title: "Nhập điểm", status: "todo", priority: "low", category: "grading", due_date: "2026-09-30", subtasks: [], created_at: "2026-09-14T00:00:00Z", updated_at: "x" },
      ],
      error: null,
    }),
    homeroom_classes: () => ({ data: [], error: null }),
    ...extra,
  };
}

describe("loadDashboardToday", () => {
  it("builds today's and tomorrow's sessions from the timetable in time order", async () => {
    const data = await loadDashboardToday(fakeDb(timetableHandlers()), USER, { now: NOW });
    expect(data.today).toBe("2026-09-15");
    expect(data.now).toBe("08:38");
    expect(data.todaySessions.map((session) => `${session.startTime} ${session.title} ${session.classLabel ?? ""}`.trim())).toEqual([
      "07:00 Toán 6A2", "07:50 Họp tổ", "08:50 Toán 6A1", "13:30 Toán 6A3",
    ]);
    expect(data.todaySessions[3]).toMatchObject({ periodLabel: "Tiết 1", sessionLabel: "Chiều" });
    expect(data.tomorrowSessions.map((session) => session.entryId)).toEqual(["e-wed"]);
  });

  it("drops cancelled sessions from the week load and lists them separately", async () => {
    const data = await loadDashboardToday(fakeDb(timetableHandlers()), USER, { now: NOW });
    const friday = data.week.days.find((day) => day.date === "2026-09-18");
    expect(friday?.periods).toBe(0);
    expect(data.week.cancelled).toEqual([{ date: "2026-09-18", label: "Toán 6A1" }]);
    // Buổi họp không tính vào số tiết dạy.
    expect(data.week.days.find((day) => day.date === "2026-09-15")?.periods).toBe(3);
    expect(data.teachingClasses.map((klass) => `${klass.label}:${klass.periodsPerWeek}`)).toEqual(["6A1:1", "6A2:1", "6A3:2"]);
  });

  it("ranks overdue first, then the next session's work, and keeps later work out of the card", async () => {
    const data = await loadDashboardToday(fakeDb(timetableHandlers()), USER, { now: NOW });
    expect(data.topTodoIds).toEqual(["t-over", "t-next", "t-high"]);
    // Việc gắn buổi ngày mai vẫn được gửi để lịch "Ngày mai" hiện được.
    expect(data.todos.map((todo) => todo.id).sort()).toEqual(["t-high", "t-next", "t-over", "t-wed"]);
    expect(data.todoCounts).toMatchObject({ overdue: 1, today: 2, upcoming: 2 });
    expect(data.upcomingSessions[0]?.entryId).toBe("e-t3");
  });

  it("marks a teacher without any timetable instead of failing", async () => {
    const data = await loadDashboardToday(fakeDb(timetableHandlers({ timetable_terms: () => ({ data: [], error: null }) })), USER, { now: NOW });
    expect(data.hasTimetable).toBe(false);
    expect(data.timetableError).toBe(false);
    expect(data.todaySessions).toEqual([]);
  });

  it("isolates a failing homeroom block from the rest of the dashboard", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const data = await loadDashboardToday(fakeDb(timetableHandlers({
      homeroom_classes: () => ({ data: null, error: { message: "boom" } }),
    })), USER, { now: NOW });
    expect(data.homeroomError).toBe(true);
    expect(data.homeroom).toBeNull();
    expect(data.todaySessions).toHaveLength(4);
    expect(data.todosError).toBe(false);
  });

  it("summarises the chosen homeroom class with Vietnamese-date attendance", async () => {
    const data = await loadDashboardToday(fakeDb(timetableHandlers({
      homeroom_classes: () => ({ data: [{ id: "c1", name: "6A1", room: "A101", school_year: "2026-2027" }], error: null }),
      homeroom_class_memberships: () => ({ data: [{ student_id: "s1" }, { student_id: "s2" }, { student_id: "s3" }], error: null }),
      homeroom_attendance_sessions: (filters) => has(filters, "eq", "attendance_date", "2026-09-15")
        ? { data: [{ id: "sess" }], error: null } : { data: [], error: null },
      homeroom_attendance_records: () => ({ data: [{ student_id: "s1", status: "present" }, { student_id: "s2", status: "unexcused_absent" }, { student_id: "s3", status: "late" }], error: null }),
      homeroom_students: () => ({ data: [{ id: "s2", full_name: "Trần Minh Khôi" }], error: null }),
      homeroom_alert_cases: (filters) => has(filters, "limit", "3" as never) || filters.some(([m]) => m === "limit")
        ? { data: [{ id: "a1", student_id: "s2", risk_level: "high", risk_score: 80, reasons: [{ detail: "Vắng 2 buổi" }] }], error: null }
        : { data: null, error: null, count: 1 },
      homeroom_parent_meetings: () => ({ data: [{ meeting_date: "2026-09-20", title: "Họp đầu năm" }], error: null }),
      homeroom_fund_items: () => ({ data: [{ id: "f", name: "Quỹ lớp", amount: 100000, homeroom_fund_payments: [{ paid_amount: 100000 }, { paid_amount: 50000 }] }], error: null }),
      homeroom_groups: () => ({ data: [{ id: "g1", name: "Tổ 1" }, { id: "g2", name: "Tổ 2" }], error: null }),
      homeroom_events: () => ({ data: [{ group_id: "g1", points_delta: 5 }, { group_id: "g2", points_delta: 10 }, { group_id: "g2", points_delta: -2 }], error: null }),
    })), USER, { now: NOW });

    expect(data.homeroomClasses).toEqual([{ id: "c1", name: "6A1" }]);
    expect(data.homeroom).toMatchObject({
      name: "6A1",
      studentCount: 3,
      attendance: { present: 1, late: 1, unexcusedAbsent: 1, excusedAbsent: 0, total: 3, absentees: [{ name: "Trần Minh Khôi", excused: false }] },
      attention: [{ studentName: "Trần Minh Khôi", initials: "MK", reason: "Vắng 2 buổi", riskLevel: "high" }],
      nextParentMeeting: { date: "2026-09-20", title: "Họp đầu năm" },
      fund: { name: "Quỹ lớp", paid: 1, total: 3 },
      leadingGroup: { name: "Tổ 2", points: 8 },
    });
  });
});

describe("session phases", () => {
  const session = (key: string, start: string, end: string, kind = "lesson") => ({
    key, entryId: key, occursOn: "2026-09-15", date: "2026-09-15", startTime: start, endTime: end, periodId: "p",
    periodLabel: "Tiết 1", sessionLabel: "Sáng", periodSpan: 1, kind, title: "Toán",
    subjectLabel: null, classLabel: null, room: null, note: null, moved: false,
  }) as never;

  it("marks done, live and the single next session", () => {
    const sessions = [session("a", "07:00", "07:45"), session("b", "08:50", "09:35"), session("c", "13:30", "14:15")];
    expect([...phasesFor(sessions, "09:00").values()]).toEqual(["done", "live", "upcoming"]);
    expect([...phasesFor(sessions, "10:00").values()]).toEqual(["done", "done", "next"]);
  });

  it("spotlights tomorrow's first teaching session once today is over, skipping meetings", () => {
    const spotlight = spotlightSession({
      todaySessions: [session("a", "07:00", "07:45")],
      tomorrowSessions: [session("m", "07:00", "07:45", "other"), session("t", "08:00", "08:45")],
    }, "18:00");
    expect(spotlight).toMatchObject({ phase: "tomorrow", session: { key: "t" } });
  });
});
