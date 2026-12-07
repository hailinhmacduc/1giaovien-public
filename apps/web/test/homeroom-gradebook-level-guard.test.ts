import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getGradebook } from "../lib/homeroom/gradebook.js";

/**
 * Màn Điểm số chỉ hiện môn đúng cấp, nhưng trước bản sửa này API thì không
 * kiểm — nên chỉ cần mở `/diem-so?subject=<Vật lí>` là lớp 6 có ngay một bảng
 * điểm Vật lí trong DB, và không màn nào nhập được điểm vào đó. Chốt chặn nằm
 * ở lib chứ không ở trang, để mọi đường gọi (trang, route API, insight) đều
 * chặn như nhau.
 */
function dbFor(subjectName: string, educationLevel: string): SupabaseClient {
  const table = (name: string) => {
    if (name === "homeroom_classes") {
      return chain({ school_year: "2026-2027", grade_level: "6", education_level: educationLevel, assessment_policy_version: null });
    }
    if (name === "subjects") return chain({ name_vi: subjectName });
    return chain(null);
  };
  const chain = (row: unknown) => {
    const self: Record<string, unknown> = {};
    for (const key of ["select", "eq", "is", "not", "in", "order", "limit"]) self[key] = () => self;
    self.maybeSingle = async () => ({ data: row, error: null });
    self.single = async () => ({ data: row, error: null });
    return self;
  };
  return { from: vi.fn((name: string) => table(name)) } as unknown as SupabaseClient;
}

describe("gradebook chặn môn lạc cấp", () => {
  it("từ chối mở bảng điểm Vật lí cho lớp THCS", async () => {
    await expect(getGradebook(dbFor("Vật lí", "LOWER_SECONDARY"), "class-1", "subject-1", "HK1"))
      .rejects.toMatchObject({ issues: [{ field: "subject_id" }] });
  });

  it("không chặn môn đúng cấp", async () => {
    // DB giả không dựng đủ bảng để đọc xong một sổ điểm, nên lời gọi này vẫn
    // hỏng — điều cần khẳng định là nó KHÔNG hỏng vì lý do cấp học.
    const error = await getGradebook(dbFor("Toán", "LOWER_SECONDARY"), "class-1", "subject-1", "HK1")
      .then(() => null, (err: unknown) => err);
    expect(error).not.toMatchObject({ issues: [{ field: "subject_id" }] });
  });
});
