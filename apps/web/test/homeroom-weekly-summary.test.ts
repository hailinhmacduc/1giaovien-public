import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getWeeklyClassSummary } from "../lib/homeroom/weekly-meeting.js";

/**
 * Buổi sinh hoạt lớp là để đọc tên lên. Hai lỗi cũ của ô tổng kết: thành tích
 * in ra tên quy tắc mà không có tên em, và ô "Nhắc nhở" lọc đúng một chữ
 * `reminder` — một loại sự kiện chưa bao giờ được ghi — nên luôn trống kể cả
 * tuần có tám lượt ồn ào.
 */
function dbWith(rows: {
  events: Array<Record<string, unknown>>;
  groups?: Array<{ id: string; name: string }>;
  students?: Array<{ id: string; full_name: string }>;
}): SupabaseClient {
  const table = (name: string) => {
    const chain: Record<string, unknown> = {};
    const data =
      name === "homeroom_events" ? rows.events
      : name === "homeroom_groups" ? rows.groups ?? []
      : name === "homeroom_students" ? rows.students ?? []
      : [];
    for (const key of ["select", "eq", "gte", "lte", "in", "order"]) chain[key] = () => chain;
    chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve);
    return chain;
  };
  return { from: vi.fn((name: string) => table(name)) } as unknown as SupabaseClient;
}

const event = (over: Record<string, unknown>) => ({
  id: "e1", category: "achievement", description: "Phát biểu", points_delta: 2,
  group_id: null, student_id: null, target_scope: "student",
  occurred_at: "2026-09-15T08:00:00.000Z", reversed_event_id: null, ...over,
});

describe("tổng kết tuần sinh hoạt lớp", () => {
  it("khen thưởng kèm tên em", async () => {
    const summary = await getWeeklyClassSummary(
      dbWith({
        events: [event({ id: "e1", student_id: "s1" }), event({ id: "e2", student_id: "s2" })],
        students: [{ id: "s1", full_name: "Bùi Gia An" }, { id: "s2", full_name: "Lý Hữu Lan" }],
      }),
      "class-1",
      "2026-09-14",
    );
    expect(summary.highlights).toEqual(["Phát biểu — Bùi Gia An", "Phát biểu — Lý Hữu Lan"]);
  });

  it("sự kiện của tổ thì kèm tên tổ", async () => {
    const summary = await getWeeklyClassSummary(
      dbWith({
        events: [event({ id: "e1", description: "Vệ sinh tốt", target_scope: "group", group_id: "g1" })],
        groups: [{ id: "g1", name: "Tổ 4" }],
      }),
      "class-1",
      "2026-09-14",
    );
    expect(summary.highlights).toEqual(["Vệ sinh tốt — Tổ 4"]);
  });

  it("ô Nhắc nhở gom cả vi phạm và hành vi, không chỉ loại `reminder`", async () => {
    const summary = await getWeeklyClassSummary(
      dbWith({
        events: [
          event({ id: "e1", category: "violation", description: "Đi muộn", student_id: "s1" }),
          event({ id: "e2", category: "behavior", description: "Ồn ào", target_scope: "group", group_id: "g1" }),
        ],
        students: [{ id: "s1", full_name: "Trần Hữu Dũng" }],
        groups: [{ id: "g1", name: "Tổ 2" }],
      }),
      "class-1",
      "2026-09-14",
    );
    expect(summary.reminders).toEqual(["Đi muộn — Trần Hữu Dũng", "Ồn ào — Tổ 2"]);
  });
});
