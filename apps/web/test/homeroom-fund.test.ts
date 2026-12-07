import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createFundItem, fundViewToCsv, recordFundPayment, type FundView } from "../lib/homeroom/fund.js";
import { HomeroomValidationError } from "../lib/homeroom/errors.js";

const view: FundView = {
  class_id: "class-1",
  items: [
    { id: "i1", name: "Quỹ lớp HK1", amount: 200000, due_date: "2026-09-30", note: null },
    { id: "i2", name: "Quỹ Đội", amount: 50000, due_date: null, note: null },
  ],
  rows: [
    { student_id: "s1", full_name: "Phạm Quang Vinh", student_code: "HS01", paid: { i1: 200000, i2: 50000 }, totalPaid: 250000, totalDue: 250000, outstanding: 0 },
    { student_id: "s2", full_name: 'Đỗ Thanh "Tùng"', student_code: null, paid: { i1: 100000, i2: 0 }, totalPaid: 100000, totalDue: 250000, outstanding: 150000 },
  ],
  totalExpected: 500000,
  totalCollected: 350000,
};

function stubDb() {
  let upsert: { payload: Record<string, unknown>; options: Record<string, unknown> } | null = null;
  const builder: Record<string, unknown> = {};
  builder.upsert = (payload: Record<string, unknown>, options: Record<string, unknown>) => {
    upsert = { payload, options };
    return Promise.resolve({ error: null });
  };
  builder.insert = () => builder;
  builder.select = () => builder;
  builder.single = async () => ({ data: { id: "item-1" }, error: null });
  const db = {
    from: () => builder,
    auth: { getUser: async () => ({ data: { user: { id: "teacher-1" } } }) },
  } as unknown as SupabaseClient;
  return { db, getUpsert: () => upsert };
}

describe("thu quỹ lớp", () => {
  it("ghi lại khoản nộp là thay thế, không cộng dồn", async () => {
    const { db, getUpsert } = stubDb();
    await recordFundPayment(db, "i1", "s2", 150000);
    expect(getUpsert()?.options.onConflict).toBe("item_id,student_id");
    expect(getUpsert()?.payload.paid_amount).toBe(150000);
  });

  it("từ chối số tiền âm hoặc không phải số", async () => {
    const { db } = stubDb();
    await expect(recordFundPayment(db, "i1", "s2", -1)).rejects.toBeInstanceOf(HomeroomValidationError);
    await expect(recordFundPayment(db, "i1", "s2", Number.NaN)).rejects.toBeInstanceOf(HomeroomValidationError);
    await expect(createFundItem(db, "class-1", { name: "  ", amount: 1000 })).rejects.toBeInstanceOf(HomeroomValidationError);
    await expect(createFundItem(db, "class-1", { name: "Quỹ", amount: -5 })).rejects.toBeInstanceOf(HomeroomValidationError);
  });

  it("CSV có BOM, đủ cột từng khoản thu và escape dấu nháy trong tên", () => {
    const csv = fundViewToCsv(view);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain('"Quỹ lớp HK1","Quỹ Đội","Đã nộp","Còn thiếu"');
    expect(csv).toContain('"Đỗ Thanh ""Tùng"""');
    expect(csv).toContain('"100000","0","100000","150000"');
  });
});
