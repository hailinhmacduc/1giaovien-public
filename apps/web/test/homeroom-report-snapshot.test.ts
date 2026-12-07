import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getReportSnapshot } from "../lib/homeroom/reports.js";

describe("mở lại báo cáo đã lưu", () => {
  it("lọc theo lớp rồi mới theo id", async () => {
    const calls: Array<{ column: string; value: string }> = [];
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = (column: string, value: string) => { calls.push({ column, value }); return chain; };
    chain.maybeSingle = async () => ({ data: { id: "r1", snapshot_data: { student_count: 38 } }, error: null });
    const db = { from: () => chain } as unknown as SupabaseClient;

    await expect(getReportSnapshot(db, "class-1", "r1"))
      .resolves.toEqual({ id: "r1", snapshot_data: { student_count: 38 } });
    // Vế lớp phải có: thiếu nó thì một id đoán trúng sẽ đọc được báo cáo của
    // lớp khác nếu RLS hở.
    expect(calls).toEqual([
      { column: "class_id", value: "class-1" },
      { column: "id", value: "r1" },
    ]);
  });

  it("không tìm thấy thì trả null chứ không ném lỗi", async () => {
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.maybeSingle = async () => ({ data: null, error: null });
    const db = { from: () => chain } as unknown as SupabaseClient;
    await expect(getReportSnapshot(db, "class-1", "khong-co")).resolves.toBeNull();
  });
});
