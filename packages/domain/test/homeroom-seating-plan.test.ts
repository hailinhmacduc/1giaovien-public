import { describe, expect, it } from "vitest";
import { planSeating, resolveSeatingGrid, type SeatablePlanStudent } from "../src/homeroom/seating-plan.js";

const student = (id: string, fullName: string, groupName: string | null = null): SeatablePlanStudent =>
  ({ id, fullName, groupName });

/** n em cùng một tổ, tên đặt sẵn theo đúng thứ tự muốn kiểm. */
const groupOf = (name: string, count: number, prefix: string) =>
  Array.from({ length: count }, (_, i) => student(`${prefix}${i + 1}`, `Nguyễn Văn ${prefix}${i + 1}`, name));

describe("lưới đủ chỗ cho sĩ số", () => {
  it("giữ số dãy giáo viên chọn và tự tăng số hàng cho đủ chỗ", () => {
    // 38 em, 4 dãy ⇒ cần 10 hàng. Giáo viên gõ 5 hàng cũng không được từ chối.
    expect(resolveSeatingGrid({ studentCount: 38, cols: 4, rows: 5 })).toEqual({ rows: 10, cols: 4 });
  });

  it("không thu nhỏ lưới giáo viên đã chọn rộng hơn mức cần", () => {
    expect(resolveSeatingGrid({ studentCount: 12, cols: 6, rows: 8 })).toEqual({ rows: 8, cols: 6 });
  });

  it("lớp trống vẫn ra lưới dùng được", () => {
    expect(resolveSeatingGrid({ studentCount: 0, cols: 4 })).toEqual({ rows: 3, cols: 4 });
  });
});

describe("xếp theo tổ", () => {
  it("mỗi tổ một dãy bàn, lấp từ trên xuống", () => {
    const students = [...groupOf("Tổ 1", 3, "A"), ...groupOf("Tổ 2", 3, "B")];
    const plan = planSeating({ students, rows: 3, cols: 4, mode: "group" });
    const colOf = (id: string) => plan.find((p) => p.studentId === id)!.col;
    expect([colOf("A1"), colOf("A2"), colOf("A3")]).toEqual([1, 1, 1]);
    expect([colOf("B1"), colOf("B2"), colOf("B3")]).toEqual([2, 2, 2]);
    expect(plan.find((p) => p.studentId === "A1")!.row).toBe(1);
    expect(plan.find((p) => p.studentId === "A3")!.row).toBe(3);
  });

  it("tổ đông hơn một dãy thì tràn sang dãy kế bên, vẫn liền khối", () => {
    const plan = planSeating({ students: groupOf("Tổ 1", 5, "A"), rows: 3, cols: 4, mode: "group" });
    const cols = plan.map((p) => p.col).sort();
    expect(cols).toEqual([1, 1, 1, 2, 2]);
  });

  it("nhiều tổ hơn số dãy thì lùi về xếp lần lượt, không bỏ sót em nào", () => {
    const students = [
      ...groupOf("Tổ 1", 2, "A"), ...groupOf("Tổ 2", 2, "B"),
      ...groupOf("Tổ 3", 2, "C"), ...groupOf("Tổ 4", 2, "D"),
    ];
    const plan = planSeating({ students, rows: 4, cols: 2, mode: "group" });
    expect(plan).toHaveLength(8);
    expect(new Set(plan.map((p) => p.studentId)).size).toBe(8);
  });

  it("em chưa có tổ xếp sau cùng chứ không chen giữa các tổ", () => {
    const students = [student("x", "Trần Văn X", null), ...groupOf("Tổ 1", 2, "A")];
    const plan = planSeating({ students, rows: 3, cols: 3, mode: "group" });
    expect(plan.find((p) => p.studentId === "x")!.col).toBe(2);
  });
});

describe("xếp theo danh sách", () => {
  it("trái→phải, trên→dưới theo thứ tự tên tiếng Việt", () => {
    const students = [student("2", "Trần Văn Bình"), student("1", "Nguyễn Văn An")];
    const plan = planSeating({ students, rows: 2, cols: 2, mode: "name" });
    expect(plan).toEqual([
      { row: 1, col: 1, studentId: "1" },
      { row: 1, col: 2, studentId: "2" },
    ]);
  });

  it("không xếp quá số ô của lưới", () => {
    const plan = planSeating({ students: groupOf("Tổ 1", 10, "A"), rows: 2, cols: 2, mode: "name" });
    expect(plan).toHaveLength(4);
  });

  it("không có em nào thì không có ô nào", () => {
    expect(planSeating({ students: [], rows: 3, cols: 3, mode: "group" })).toEqual([]);
  });

  it("không xếp hai em vào cùng một ô", () => {
    const students = [...groupOf("Tổ 1", 7, "A"), ...groupOf("Tổ 2", 9, "B"), ...groupOf("Tổ 3", 6, "C")];
    for (const mode of ["group", "name"] as const) {
      const plan = planSeating({ students, rows: 6, cols: 4, mode });
      const cells = plan.map((p) => `${p.row}-${p.col}`);
      expect(new Set(cells).size).toBe(cells.length);
      expect(plan).toHaveLength(22);
    }
  });
});
