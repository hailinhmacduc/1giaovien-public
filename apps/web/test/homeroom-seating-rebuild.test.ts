import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rebuildSeatingLayout } from "../lib/homeroom/seating.js";

/**
 * "Tự xếp theo tổ" từng tạo lưới rỗng rồi gọi RPC `homeroom_move_seat` lần lượt
 * cho từng em — 38 lượt đi–về tuần tự cho một lớp bình thường, và đó chính là
 * độ trễ giáo viên phàn nàn. Bài test này khoá lại điều kiện quan trọng nhất:
 * **đúng MỘT lệnh insert ghế**, và ghế đã mang sẵn học sinh.
 */

interface Recorded {
  seatInserts: Array<Array<Record<string, unknown>>>;
  rpcCalls: string[];
}

function fakeDb(studentCount: number, groupCount: number): { db: SupabaseClient; recorded: Recorded } {
  const recorded: Recorded = { seatInserts: [], rpcCalls: [] };

  const students = Array.from({ length: studentCount }, (_, i) => ({
    student_id: `s${i + 1}`,
    homeroom_students: { id: `s${i + 1}`, full_name: `Nguyễn Văn ${String(i + 1).padStart(2, "0")}`, gender: "male" },
  }));
  const groupRows = students.map((student, i) => ({
    student_id: student.student_id,
    homeroom_groups: { name: `Tổ ${(i % groupCount) + 1}`, color_token: "rose", class_id: "class-1" },
  }));

  /** Ghế đã ghi, để `loadLayoutView` đọc lại đúng thứ vừa insert. */
  let storedSeats: Array<Record<string, unknown>> = [];

  const thenable = (data: unknown) => {
    const chain: Record<string, unknown> = {};
    for (const key of ["select", "eq", "is", "in", "order", "not", "limit", "update"]) chain[key] = () => chain;
    chain.maybeSingle = async () => ({ data: Array.isArray(data) ? data[0] ?? null : data, error: null });
    chain.single = async () => ({ data: Array.isArray(data) ? data[0] ?? null : data, error: null });
    chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve);
    return chain;
  };

  const db = {
    rpc: vi.fn(async (name: string) => {
      recorded.rpcCalls.push(name);
      return { data: null, error: null };
    }),
    from: vi.fn((table: string) => {
      if (table === "homeroom_class_memberships") return thenable(students);
      if (table === "homeroom_group_memberships") return thenable(groupRows);
      if (table === "homeroom_classes") return thenable({ school_year: "2026-2027" });
      if (table === "homeroom_seating_layouts") {
        const chain = thenable({ id: "layout-new", name: "Sơ đồ lớp" }) as Record<string, unknown>;
        chain.insert = () => chain;
        return chain;
      }
      if (table === "homeroom_seats") {
        const chain = thenable(storedSeats) as Record<string, unknown>;
        chain.insert = async (rows: Array<Record<string, unknown>>) => {
          recorded.seatInserts.push(rows);
          storedSeats = rows.map((row, index) => ({ ...row, id: `seat-${index + 1}` }));
          return { data: null, error: null };
        };
        // `loadLayoutView` đọc lại ghế sau khi ghi, nên chuỗi đọc phải thấy bản mới.
        chain.select = () => thenable(storedSeats);
        return chain;
      }
      return thenable([]);
    }),
  } as unknown as SupabaseClient;

  return { db, recorded };
}

describe("dựng lại sơ đồ chỗ ngồi", () => {
  it("ghi ghế trong đúng một lệnh insert và không gọi RPC chuyển chỗ lần nào", async () => {
    const { db, recorded } = fakeDb(38, 4);
    await rebuildSeatingLayout(db, "class-1", { cols: 4, rows: 5, mode: "group" });

    expect(recorded.seatInserts).toHaveLength(1);
    expect(recorded.rpcCalls).toEqual([]);
  });

  it("tự nới số hàng cho đủ sĩ số thay vì từ chối", async () => {
    // 38 em trên 4 dãy cần 10 hàng; giáo viên gõ 5 hàng vẫn phải ra sơ đồ dùng được.
    const { db, recorded } = fakeDb(38, 4);
    const view = await rebuildSeatingLayout(db, "class-1", { cols: 4, rows: 5, mode: "group" });

    expect(view.rows).toBe(10);
    expect(view.cols).toBe(4);
    expect(recorded.seatInserts[0]).toHaveLength(40);
  });

  it("xếp hết học sinh, không em nào bị bỏ lại", async () => {
    const { db, recorded } = fakeDb(38, 4);
    await rebuildSeatingLayout(db, "class-1", { cols: 4, rows: 5, mode: "group" });

    const seated = recorded.seatInserts[0]!.filter((seat) => seat.student_id);
    expect(seated).toHaveLength(38);
    expect(new Set(seated.map((seat) => seat.student_id)).size).toBe(38);
  });

  it("chế độ dọn trống thì vẫn dựng lưới nhưng không xếp ai", async () => {
    const { db, recorded } = fakeDb(38, 4);
    await rebuildSeatingLayout(db, "class-1", { cols: 4, rows: 10, mode: "empty" });

    expect(recorded.seatInserts[0]).toHaveLength(40);
    expect(recorded.seatInserts[0]!.every((seat) => seat.student_id === null)).toBe(true);
  });
});
