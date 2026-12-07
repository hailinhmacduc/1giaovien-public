import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAttendance, saveAttendanceBatch } from "../lib/homeroom/attendance.js";

/** Supabase giả: chỉ ghi lại bộ lọc/tham số để khẳng định session_code đi đúng. */
function stubDb() {
  const filters: Record<string, unknown> = {};
  let rpcArgs: Record<string, unknown> | null = null;
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order", "limit"]) {
    builder[method] = (a?: unknown, b?: unknown) => {
      if (method === "eq") filters[String(a)] = b;
      return builder;
    };
  }
  builder.maybeSingle = async () => ({ data: null, error: null });
  builder.then = undefined;
  const db = {
    from: () => builder,
    rpc: async (_name: string, args: Record<string, unknown>) => { rpcArgs = args; return { data: "session-1", error: null }; },
  } as unknown as SupabaseClient;
  return { db, filters, getRpcArgs: () => rpcArgs };
}

describe("điểm danh theo buổi / tiết", () => {
  it("đọc đúng phiên được chọn thay vì luôn đọc 'day'", async () => {
    const { db, filters } = stubDb();
    const day = await getAttendance(db, "class-1", "2026-09-04", "afternoon");
    expect(filters.session_code).toBe("afternoon");
    expect(day.sessionCode).toBe("afternoon");
  });

  it("mã lạ thì lùi về 'day', không tạo phiên rác", async () => {
    const { db, filters } = stubDb();
    const day = await getAttendance(db, "class-1", "2026-09-04", "buổi-tối");
    expect(filters.session_code).toBe("day");
    expect(day.sessionCode).toBe("day");
  });

  it("lưu vào đúng phiên, không ghi đè buổi khác trong cùng ngày", async () => {
    const { db, getRpcArgs } = stubDb();
    await saveAttendanceBatch(db, "class-1", "2026-09-04", [{ studentId: "s1", status: "present" }], "p3");
    expect(getRpcArgs()?.p_session_code).toBe("p3");
  });

  it("không truyền phiên thì giữ nguyên hành vi cũ ('day')", async () => {
    const { db, getRpcArgs } = stubDb();
    await saveAttendanceBatch(db, "class-1", "2026-09-04", [{ studentId: "s1", status: "present" }]);
    expect(getRpcArgs()?.p_session_code).toBe("day");
  });
});
