import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BUILTIN_RUBRICS } from "@soanday/domain";
import {
  deleteRubric,
  getRubric,
  listRubrics,
  RubricServiceError,
  updateRubric,
} from "../lib/lesson-quality/rubric-service.js";

/**
 * Client Supabase giả lập: chỉ đủ cho chuỗi gọi mà service dùng. Không dựng DB
 * thật ở đây — thứ cần kiểm là logic phân biệt bộ mẫu với bộ của giáo viên, và
 * việc service có tự bắt trường hợp "không hàng nào đổi" hay không.
 */
function fakeDb(rows: Array<Record<string, unknown>>, options: { updateReturns?: Record<string, unknown> | null } = {}) {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  Object.assign(chain, {
    from: self,
    select: self,
    eq: self,
    is: self,
    order: self,
    limit: () => Promise.resolve({ data: rows, error: null }),
    update: () => ({
      eq: () => ({
        eq: () => ({
          is: () => ({
            select: () => ({
              maybeSingle: () => Promise.resolve({ data: options.updateReturns ?? null, error: null }),
            }),
          }),
        }),
      }),
    }),
    maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
  });
  return chain as unknown as SupabaseClient;
}

const VALID = BUILTIN_RUBRICS[0]!.definition;
const NOW = "2026-09-16T14:05:00.000Z";

describe("listRubrics", () => {
  it("luôn trả ba bộ mẫu của hệ thống, kể cả khi giáo viên chưa tạo bộ nào", async () => {
    const items = await listRubrics(fakeDb([]), "u1");
    expect(items).toHaveLength(BUILTIN_RUBRICS.length);
    expect(items.every((item) => item.source === "builtin")).toBe(true);
  });

  it("bỏ qua bộ nào có định nghĩa hỏng, không làm sập cả danh sách", async () => {
    const items = await listRubrics(
      fakeDb([
        { id: "r1", name: "Hỏng", description: null, source_key: null, form_id: null, definition: { schemaVersion: "sai" }, updated_at: NOW },
        { id: "r2", name: "Của tôi", description: null, source_key: "cv5512", form_id: null, definition: VALID, updated_at: NOW },
      ]),
      "u1",
    );
    expect(items.filter((item) => item.source === "mine").map((item) => item.id)).toEqual(["r2"]);
  });
});

describe("getRubric", () => {
  it("đọc được bộ mẫu bằng id builtin:", async () => {
    const rubric = await getRubric(fakeDb([]), "u1", `builtin:${BUILTIN_RUBRICS[0]!.key}`);
    expect(rubric.source).toBe("builtin");
    expect(rubric.definition.groups.length).toBeGreaterThan(0);
  });

  it("id builtin không có thật thì báo không tìm thấy", async () => {
    await expect(getRubric(fakeDb([]), "u1", "builtin:khong-ton-tai")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("updateRubric", () => {
  it("từ chối sửa bộ mẫu của hệ thống", async () => {
    await expect(
      updateRubric({ db: fakeDb([]), userId: "u1", id: "builtin:cv5512", name: "Đổi tên" }),
    ).rejects.toBeInstanceOf(RubricServiceError);
  });

  it("từ chối định nghĩa sai schema thay vì ghi bừa vào DB", async () => {
    await expect(
      updateRubric({ db: fakeDb([]), userId: "u1", id: "r1", definition: { schemaVersion: "sai", groups: [] } }),
    ).rejects.toMatchObject({ code: "invalid_definition" });
  });

  it("không hàng nào đổi thì báo không tìm thấy, không báo “đã lưu”", async () => {
    await expect(
      updateRubric({ db: fakeDb([], { updateReturns: null }), userId: "u1", id: "r1", name: "Tên mới" }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("sửa thành công thì trả về bản đã lưu", async () => {
    const saved = { id: "r1", name: "Tên mới", description: null, source_key: null, form_id: null, definition: VALID, updated_at: NOW };
    const result = await updateRubric({ db: fakeDb([], { updateReturns: saved }), userId: "u1", id: "r1", name: "Tên mới" });
    expect(result).toMatchObject({ id: "r1", name: "Tên mới", source: "mine" });
  });
});

describe("deleteRubric", () => {
  it("từ chối xoá bộ mẫu của hệ thống", async () => {
    await expect(deleteRubric(fakeDb([]), "u1", "builtin:cv5555")).rejects.toMatchObject({ code: "not_found" });
  });
});
