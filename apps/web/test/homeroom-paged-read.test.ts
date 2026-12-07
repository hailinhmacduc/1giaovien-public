import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readGradeEntries } from "../lib/homeroom/paged-read.js";

/**
 * Cạm bẫy im lặng: PostgREST cắt ở 1.000 hàng mà không báo gì. Một lớp mở đủ
 * 12 môn học kỳ có ~2.200 ô điểm, nên đọc một lượt là mất hơn một nửa.
 */
function pagedDb(total: number) {
  const ranges: Array<[number, number]> = [];
  const orders: string[] = [];
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.in = () => chain;
  chain.order = (column: string) => { orders.push(column); return chain; };
  chain.range = async (from: number, to: number) => {
    ranges.push([from, to]);
    const data = [];
    for (let i = from; i <= Math.min(to, total - 1); i += 1) {
      data.push({ grade_column_id: `c${i}`, student_id: `s${i}`, score: 8 });
    }
    return { data, error: null };
  };
  const db = { from: vi.fn(() => chain) } as unknown as SupabaseClient;
  return { db, ranges, orders };
}

describe("đọc ô điểm theo trang", () => {
  it("đọc tiếp cho tới khi hết, không dừng ở 1.000 hàng", async () => {
    const { db, ranges } = pagedDb(2242);
    const rows = await readGradeEntries(db, ["c1"]);
    expect(rows).toHaveLength(2242);
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("dừng ngay khi trang đầu chưa đầy", async () => {
    const { db, ranges } = pagedDb(120);
    expect(await readGradeEntries(db, ["c1"])).toHaveLength(120);
    expect(ranges).toEqual([[0, 999]]);
  });

  it("luôn sắp xếp cố định — thiếu thì phân trang vừa trùng vừa sót", async () => {
    const { db, orders } = pagedDb(10);
    await readGradeEntries(db, ["c1"]);
    expect(orders).toEqual(["grade_column_id", "student_id"]);
  });

  it("không có cột nào thì không gọi DB", async () => {
    const { db, ranges } = pagedDb(0);
    expect(await readGradeEntries(db, [])).toEqual([]);
    expect(ranges).toEqual([]);
  });
});
