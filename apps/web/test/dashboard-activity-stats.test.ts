import { describe, expect, it, vi } from "vitest";
import { loadActivityStats } from "../lib/dashboard/activity-stats.js";

const SUBJECT_MATH = "11111111-1111-4111-8111-111111111111";
const SUBJECT_LIT = "22222222-2222-4222-8222-222222222222";

type Row = { created_at: string; subject_id: string; grade_id: number };

/**
 * PostgREST-shaped stub. Filters are no-ops (each table answers with fixed
 * rows) but every one of them is recorded, so a test can prove the query is
 * scoped to the teacher and to the right window.
 */
function client(options: { rows: Row[]; lifetime?: number; names?: Record<string, string> }) {
  const filters: Array<[string, unknown]> = [];
  const names = options.names ?? {};
  const from = vi.fn((table: string) => ({
    select: vi.fn((_columns: string, selectOptions?: { head?: boolean; count?: string }) => {
      const value =
        selectOptions?.head === true
          ? { data: null, count: options.lifetime ?? options.rows.length, error: null }
          : table === "lesson_plans"
            ? { data: options.rows, count: null, error: null }
            : { data: null, count: null, error: null };
      const single = table === "lesson_plans" ? null : { name_vi: names[table] ?? "Không rõ" };
      const record = (column: string, needle: unknown) => {
        filters.push([column, needle]);
        return chain;
      };
      const chain: Record<string, unknown> = {
        eq: record,
        is: () => chain,
        gte: record,
        lt: record,
        order: () => chain,
        limit: () => chain,
        maybeSingle: () => Promise.resolve({ data: single, error: null }),
        then: (resolve: (result: typeof value) => unknown) => Promise.resolve(value).then(resolve),
      };
      return chain;
    }),
  }));
  return { db: { from } as never, filters };
}

// 09:00 on 06/09/2026 in Vietnam — the 7-day window is 31/08 … 06/09.
const NOW = new Date("2026-09-06T02:00:00.000Z");

describe("loadActivityStats", () => {
  it("counts only the signed-in teacher's plans, bucketed by Vietnamese calendar day", async () => {
    const { db, filters } = client({
      rows: [
        // 01:00 on 06/09 Vietnam time, i.e. still 05/09 in UTC.
        { created_at: "2026-09-05T18:00:00.000Z", subject_id: SUBJECT_MATH, grade_id: 11 },
        { created_at: "2026-09-04T03:00:00.000Z", subject_id: SUBJECT_MATH, grade_id: 11 },
        { created_at: "2026-09-04T05:00:00.000Z", subject_id: SUBJECT_LIT, grade_id: 10 },
        // Previous window (24/08 … 30/08): feeds the comparison only.
        { created_at: "2026-08-29T03:00:00.000Z", subject_id: SUBJECT_LIT, grade_id: 10 },
      ],
      lifetime: 9,
      names: { subjects: "Toán học", grades: "Lớp 11" },
    });

    const stats = await loadActivityStats(db, "teacher-1", 7, NOW);

    expect(filters).toContainEqual(["owner_user_id", "teacher-1"]);
    expect(filters.filter(([column, value]) => column === "source_mode" && value === "authored")).toHaveLength(2);
    expect(stats.series.map((point) => point.label)).toEqual(["31/08", "01/09", "02/09", "03/09", "04/09", "05/09", "06/09"]);
    expect(stats.series.map((point) => point.count)).toEqual([0, 0, 0, 0, 2, 0, 1]);
    expect(stats).toMatchObject({ days: 7, total: 3, previousTotal: 1, changePercent: 200, lifetimeTotal: 9 });
    expect(stats.subject).toEqual({ name: "Toán học", count: 2, percent: 67 });
    expect(stats.grade).toEqual({ name: "Lớp 11", count: 2, percent: 67 });
  });

  it("reads a full previous window so the comparison covers the same number of days", async () => {
    const { db, filters } = client({ rows: [] });
    await loadActivityStats(db, "teacher-1", 30, NOW);
    // The 30-day window ends at 07/09 00:00+07 and reaches 60 days back.
    expect(filters).toContainEqual(["created_at", "2026-07-08T17:00:00.000Z"]);
    expect(filters).toContainEqual(["created_at", "2026-09-06T17:00:00.000Z"]);
  });

  it("reports no percentage change when the previous window was empty", async () => {
    const { db } = client({
      rows: [{ created_at: "2026-09-04T03:00:00.000Z", subject_id: SUBJECT_MATH, grade_id: 11 }],
      lifetime: 1,
      names: { subjects: "Toán học", grades: "Lớp 11" },
    });
    const stats = await loadActivityStats(db, "teacher-1", 7, NOW);
    expect(stats).toMatchObject({ total: 1, previousTotal: 0, changePercent: null });
  });

  it("returns an empty, non-fabricated card when the teacher has created nothing", async () => {
    const { db } = client({ rows: [], lifetime: 0 });
    const stats = await loadActivityStats(db, "teacher-1", 7, NOW);
    expect(stats).toMatchObject({ total: 0, previousTotal: 0, changePercent: null, lifetimeTotal: 0, subject: null, grade: null });
    expect(stats.series).toHaveLength(7);
    expect(stats.series.every((point) => point.count === 0)).toBe(true);
  });
});
