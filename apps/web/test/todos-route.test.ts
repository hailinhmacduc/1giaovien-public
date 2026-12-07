import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createServerSupabase: vi.fn() }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));

import { GET, POST } from "../app/api/todos/route.js";
import { DELETE, PATCH } from "../app/api/todos/[id]/route.js";

const USER = "11111111-1111-1111-1111-111111111111";
const TODO_ID = "33333333-3333-3333-3333-333333333333";
const ENTRY_ID = "44444444-4444-4444-4444-444444444444";

interface Call { table: string; verb: string; payload: unknown; filters: Array<[string, unknown]> }
type Result = { data: unknown; error: unknown };

/**
 * Supabase giả: mỗi lời gọi `from(table)` ghi lại verb/payload/bộ lọc và trả
 * kết quả lấy lần lượt từ hàng đợi theo `table:verb`.
 */
function fakeDb(queue: Record<string, Result[]>, user: { id: string } | null = { id: USER }) {
  const calls: Call[] = [];
  const take = (key: string): Result => queue[key]?.shift() ?? { data: null, error: null };
  const from = (table: string) => {
    const make = (verb: string, payload: unknown) => {
      const call: Call = { table, verb, payload, filters: [] };
      calls.push(call);
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq", "or", "order", "limit", "neq", "gte", "in"]) {
        chain[method] = (...args: unknown[]) => { if (method !== "select") call.filters.push([method, args]); return chain; };
      }
      const resolve = () => Promise.resolve(take(`${table}:${verb}`));
      chain.single = resolve;
      chain.maybeSingle = resolve;
      chain.then = (onFulfilled: (value: Result) => unknown, onRejected?: (reason: unknown) => unknown) => resolve().then(onFulfilled, onRejected);
      return chain;
    };
    return {
      select: (columns: string) => (make("select", columns) as { select: (c: string) => unknown }).select(columns),
      insert: (payload: unknown) => make("insert", payload),
      update: (payload: unknown) => make("update", payload),
      delete: () => make("delete", null),
    };
  };
  return { db: { auth: { getUser: async () => ({ data: { user } }) }, from }, calls };
}

const ROW = {
  id: TODO_ID, title: "In phiếu", notes: null, status: "todo", priority: "high", category: "teaching",
  due_date: "2026-09-15", due_time: "08:45:00", class_label: "6A1",
  timetable_entry_id: ENTRY_ID, occurs_on: "2026-09-15", subtasks: [{ id: "s1", title: "In", done: false }],
  completed_at: null, created_at: "2026-09-14T00:00:00Z", updated_at: "2026-09-14T00:00:00Z",
};
const ENTRY_ROW = {
  id: ENTRY_ID, term_id: "t", day_of_week: 3, period_id: "p", period_span: 1, kind: "lesson", title: "Toán",
  subject_id: null, subject_label: null, class_label: "6A1", room: "A101", note: null,
  effective_from: "2026-09-01", effective_to: "2027-01-15",
};

const json = (body: unknown) => new Request("http://x/api/todos", { method: "POST", body: JSON.stringify(body) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => mocks.createServerSupabase.mockReset());

describe("GET /api/todos", () => {
  it("returns 401 without a session and never touches the table", async () => {
    const fake = fakeDb({}, null);
    mocks.createServerSupabase.mockResolvedValue(fake.db);
    const response = await GET();
    expect(response.status).toBe(401);
    expect(fake.calls).toHaveLength(0);
  });

  it("maps rows to camelCase and trims the seconds off due_time", async () => {
    const fake = fakeDb({
      "teacher_todos:select": [{ data: [ROW], error: null }],
      "timetable_entries:select": [{ data: [{ ...ENTRY_ROW, period_id: "p3" }], error: null }],
      "timetable_periods:select": [{ data: [{ id: "p3", position: 3, session: "morning", label: "Tiết 3", start_time: "08:50:00", end_time: "09:35:00" }], error: null }],
    });
    mocks.createServerSupabase.mockResolvedValue(fake.db);
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json() as { todos: Array<Record<string, unknown>>; entries: Record<string, unknown> };
    expect(body.todos[0]).toMatchObject({ id: TODO_ID, dueTime: "08:45", timetableEntryId: ENTRY_ID, classLabel: "6A1" });
    // Nhãn buổi dạy đi kèm trong CÙNG một phản hồi, không để client gọi thêm.
    expect(body.entries[ENTRY_ID]).toMatchObject({ title: "Toán", classLabel: "6A1", startTime: "08:50", periodLabel: "Tiết 3" });
    expect(fake.calls[0]?.filters).toContainEqual(["eq", ["owner_user_id", USER]]);
  });

  it("hides Postgres details behind internal_error", async () => {
    const fake = fakeDb({ "teacher_todos:select": [{ data: null, error: { message: "relation does not exist", code: "42P01" } }] });
    mocks.createServerSupabase.mockResolvedValue(fake.db);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await GET();
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "internal_error" });
  });
});

describe("POST /api/todos", () => {
  it("rejects a body with unknown fields such as a forged owner", async () => {
    const fake = fakeDb({});
    mocks.createServerSupabase.mockResolvedValue(fake.db);
    const response = await POST(json({ title: "x", owner_user_id: "someone-else" }));
    expect(response.status).toBe(400);
    expect(fake.calls).toHaveLength(0);
  });

  it("always writes the session user as owner", async () => {
    const fake = fakeDb({ "teacher_todos:insert": [{ data: { ...ROW, timetable_entry_id: null, occurs_on: null }, error: null }] });
    mocks.createServerSupabase.mockResolvedValue(fake.db);
    const response = await POST(json({ title: "  Họp tổ  ", priority: "high" }));
    expect(response.status).toBe(201);
    expect(fake.calls[0]?.payload).toMatchObject({ owner_user_id: USER, title: "Họp tổ", priority: "high", status: "todo", occurs_on: null });
  });

  it("requires occursOn when linking a session", async () => {
    const fake = fakeDb({});
    mocks.createServerSupabase.mockResolvedValue(fake.db);
    const response = await POST(json({ title: "x", timetableEntryId: ENTRY_ID }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "occurrence_required" });
  });

  it("rejects a date that is not a session of that weekly pattern", async () => {
    const fake = fakeDb({ "timetable_entries:select": [{ data: ENTRY_ROW, error: null }] });
    mocks.createServerSupabase.mockResolvedValue(fake.db);
    // 2026-09-16 là Thứ Tư; mẫu lặp rơi vào Thứ Ba.
    const response = await POST(json({ title: "x", timetableEntryId: ENTRY_ID, occursOn: "2026-09-16" }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "occurrence_mismatch" });
    expect(fake.calls.some((call) => call.verb === "insert")).toBe(false);
  });

  it("returns 404 for a session the teacher does not own", async () => {
    const fake = fakeDb({ "timetable_entries:select": [{ data: null, error: null }] });
    mocks.createServerSupabase.mockResolvedValue(fake.db);
    const response = await POST(json({ title: "x", timetableEntryId: ENTRY_ID, occursOn: "2026-09-15" }));
    expect(response.status).toBe(404);
  });

  it("links a valid session occurrence", async () => {
    const fake = fakeDb({
      "timetable_entries:select": [{ data: ENTRY_ROW, error: null }],
      "teacher_todos:insert": [{ data: ROW, error: null }],
    });
    mocks.createServerSupabase.mockResolvedValue(fake.db);
    const response = await POST(json({ title: "In phiếu", timetableEntryId: ENTRY_ID, occursOn: "2026-09-15", dueDate: "2026-09-15", dueTime: "08:45" }));
    expect(response.status).toBe(201);
    expect(fake.calls.find((call) => call.verb === "insert")?.payload).toMatchObject({ timetable_entry_id: ENTRY_ID, occurs_on: "2026-09-15", due_time: "08:45" });
  });

  it("maps the database ownership trigger to 403", async () => {
    const fake = fakeDb({
      "timetable_entries:select": [{ data: ENTRY_ROW, error: null }],
      "teacher_todos:insert": [{ data: null, error: { message: "teacher_todo_entry_not_owned", code: "42501" } }],
    });
    mocks.createServerSupabase.mockResolvedValue(fake.db);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await POST(json({ title: "x", timetableEntryId: ENTRY_ID, occursOn: "2026-09-15" }));
    expect(response.status).toBe(403);
  });
});

describe("PATCH /api/todos/[id]", () => {
  const patch = (body: unknown) => new Request("http://x", { method: "PATCH", body: JSON.stringify(body) });

  it("does not reset status when only the title changes", async () => {
    const fake = fakeDb({ "teacher_todos:update": [{ data: ROW, error: null }] });
    mocks.createServerSupabase.mockResolvedValue(fake.db);
    const response = await PATCH(patch({ title: "Tên mới" }), params(TODO_ID));
    expect(response.status).toBe(200);
    expect(fake.calls[0]?.payload).toEqual({ title: "Tên mới" });
  });

  it("rejects an empty patch", async () => {
    mocks.createServerSupabase.mockResolvedValue(fakeDb({}).db);
    const response = await PATCH(patch({}), params(TODO_ID));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "empty_patch" });
  });

  it("clears the due time together with the due date instead of failing the check", async () => {
    const fake = fakeDb({
      "teacher_todos:select": [{ data: { due_date: "2026-09-15", due_time: "08:45:00", timetable_entry_id: null, occurs_on: null }, error: null }],
      "teacher_todos:update": [{ data: ROW, error: null }],
    });
    mocks.createServerSupabase.mockResolvedValue(fake.db);
    const response = await PATCH(patch({ dueDate: null }), params(TODO_ID));
    expect(response.status).toBe(200);
    expect(fake.calls.find((call) => call.verb === "update")?.payload).toEqual({ due_date: null, due_time: null });
  });

  it("drops occurs_on when unlinking a session", async () => {
    const fake = fakeDb({
      "teacher_todos:select": [{ data: { due_date: null, due_time: null, timetable_entry_id: ENTRY_ID, occurs_on: "2026-09-15" }, error: null }],
      "teacher_todos:update": [{ data: ROW, error: null }],
    });
    mocks.createServerSupabase.mockResolvedValue(fake.db);
    await PATCH(patch({ timetableEntryId: null }), params(TODO_ID));
    expect(fake.calls.find((call) => call.verb === "update")?.payload).toEqual({ timetable_entry_id: null, occurs_on: null });
  });

  it("returns 404 when RLS hides the row", async () => {
    mocks.createServerSupabase.mockResolvedValue(fakeDb({ "teacher_todos:update": [{ data: null, error: null }] }).db);
    const response = await PATCH(patch({ status: "done" }), params(TODO_ID));
    expect(response.status).toBe(404);
  });

  it("answers 401 before looking at a malformed id", async () => {
    mocks.createServerSupabase.mockResolvedValue(fakeDb({}, null).db);
    expect((await PATCH(patch({ status: "done" }), params("nope"))).status).toBe(401);
    mocks.createServerSupabase.mockResolvedValue(fakeDb({}).db);
    expect((await PATCH(patch({ status: "done" }), params("nope"))).status).toBe(404);
  });
});

describe("DELETE /api/todos/[id]", () => {
  it("returns 204 when a row was removed and 404 when nothing matched", async () => {
    mocks.createServerSupabase.mockResolvedValue(fakeDb({ "teacher_todos:delete": [{ data: [{ id: TODO_ID }], error: null }] }).db);
    expect((await DELETE(new Request("http://x"), params(TODO_ID))).status).toBe(204);
    mocks.createServerSupabase.mockResolvedValue(fakeDb({ "teacher_todos:delete": [{ data: [], error: null }] }).db);
    expect((await DELETE(new Request("http://x"), params(TODO_ID))).status).toBe(404);
  });
});
