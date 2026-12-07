import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getJournalSummary, saveJournalEntry } from "../lib/homeroom/journal.js";
import { HomeroomValidationError } from "../lib/homeroom/errors.js";

function stubDb(rows: Array<{ discipline_rating: string | null }> = []) {
  let upsertPayload: Record<string, unknown> | null = null;
  let upsertOptions: Record<string, unknown> | null = null;
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "gte", "lte", "order"]) {
    builder[method] = () => builder;
  }
  builder.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
  builder.upsert = (payload: Record<string, unknown>, options: Record<string, unknown>) => {
    upsertPayload = payload;
    upsertOptions = options;
    return builder;
  };
  builder.single = () => Promise.resolve({ data: { id: "journal-1", entry_date: "2026-09-04", period_no: 3, discipline_rating: "B", subjects: { name_vi: "Toán" } }, error: null });
  const db = {
    from: () => builder,
    auth: { getUser: async () => ({ data: { user: { id: "teacher-1" } } }) },
  } as unknown as SupabaseClient;
  return { db, getUpsert: () => ({ payload: upsertPayload, options: upsertOptions }) };
}

const valid = { entry_date: "2026-09-04", period_no: 3, discipline_rating: "B" as const };

describe("sổ đầu bài", () => {
  it("sửa lại một tiết đã ghi là upsert theo (lớp, ngày, tiết), không tạo dòng trùng", async () => {
    const { db, getUpsert } = stubDb();
    const saved = await saveJournalEntry(db, "class-1", valid);
    expect(saved).toMatchObject({ id: "journal-1", entry_date: "2026-09-04", period_no: 3, subject_name: "Toán", discipline_rating: "B" });
    expect(getUpsert().options?.onConflict).toBe("class_id,entry_date,period_no");
    expect(getUpsert().payload?.period_no).toBe(3);
  });

  it("từ chối tiết ngoài 1–10 và xếp loại lạ", async () => {
    const { db } = stubDb();
    await expect(saveJournalEntry(db, "class-1", { ...valid, period_no: 0 })).rejects.toBeInstanceOf(HomeroomValidationError);
    await expect(saveJournalEntry(db, "class-1", { ...valid, entry_date: "04/09/2026" })).rejects.toBeInstanceOf(HomeroomValidationError);
    await expect(saveJournalEntry(db, "class-1", { ...valid, discipline_rating: "D" as never })).rejects.toBeInstanceOf(HomeroomValidationError);
  });

  it("tính điểm nề nếp trung bình từ A/B/C, bỏ qua tiết chưa xếp loại", async () => {
    const { db } = stubDb([
      { discipline_rating: "A" }, { discipline_rating: "A" },
      { discipline_rating: "B" }, { discipline_rating: "C" },
      { discipline_rating: null },
    ]);
    const summary = await getJournalSummary(db, "class-1", "2026-08-29", "2026-09-04");
    expect(summary.ratingCounts).toEqual({ A: 2, B: 1, C: 1 });
    expect(summary.ratedPeriods).toBe(4);
    expect(summary.averagePoints).toBe(7.8); // (10+10+7+4)/4
  });

  it("chưa ghi sổ thì trả null chứ không trả 0 điểm", async () => {
    const { db } = stubDb([{ discipline_rating: null }]);
    const summary = await getJournalSummary(db, "class-1", "2026-08-29", "2026-09-04");
    expect(summary.ratedPeriods).toBe(0);
    expect(summary.averagePoints).toBeNull();
  });
});
