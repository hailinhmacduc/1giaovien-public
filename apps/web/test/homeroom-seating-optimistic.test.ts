import { describe, expect, it } from "vitest";
import { moveStudentLocally, type LayoutView } from "../components/homeroom/seating-grid.js";

/**
 * Màn hình vẽ kết quả kéo–thả TRƯỚC khi server trả lời, nên hàm này phải khớp
 * từng nhánh với RPC `homeroom_move_seat`. Lệch một nhánh là giáo viên thấy một
 * đằng, sổ lưu một nẻo — và chỉ phát hiện ra sau khi tải lại trang.
 */
const seat = (id: string, row: number, col: number, student?: { id: string; name: string }) => ({
  id,
  row_no: row,
  col_no: col,
  student_id: student?.id ?? null,
  student_name: student?.name ?? null,
  gender: student ? "female" : null,
  group_name: student ? "Tổ 1" : null,
  color_token: student ? "rose" : null,
});

const layout = (): LayoutView => ({
  layoutId: "layout-1",
  name: "Sơ đồ lớp",
  rows: 1,
  cols: 3,
  seats: [
    seat("s1", 1, 1, { id: "an", name: "Bùi Gia An" }),
    seat("s2", 1, 2, { id: "binh", name: "Hồ Quang Bình" }),
    seat("s3", 1, 3),
  ],
  unseated: [{ id: "cuong", full_name: "Lê Văn Cường", gender: "male", group_name: "Tổ 2", color_token: "teal" }],
});

const whoAt = (view: LayoutView, seatId: string) =>
  view.seats.find((s) => s.id === seatId)?.student_id ?? null;

describe("kéo–thả vẽ trước khi lưu", () => {
  it("ô trống thì chuyển tới, chỗ cũ bỏ trống", () => {
    const next = moveStudentLocally(layout(), "an", "s3");
    expect(whoAt(next, "s3")).toBe("an");
    expect(whoAt(next, "s1")).toBeNull();
    expect(next.unseated).toHaveLength(1);
  });

  it("ô có người thì hai em đổi chỗ, không ai ra danh sách chờ", () => {
    const next = moveStudentLocally(layout(), "an", "s2");
    expect(whoAt(next, "s2")).toBe("an");
    expect(whoAt(next, "s1")).toBe("binh");
    expect(next.unseated.map((s) => s.id)).toEqual(["cuong"]);
  });

  it("em đang chờ ngồi vào ô trống thì rời danh sách chờ", () => {
    const next = moveStudentLocally(layout(), "cuong", "s3");
    expect(whoAt(next, "s3")).toBe("cuong");
    expect(next.unseated).toHaveLength(0);
  });

  it("em đang chờ ngồi vào ô có người thì người kia ra danh sách chờ", () => {
    const next = moveStudentLocally(layout(), "cuong", "s1");
    expect(whoAt(next, "s1")).toBe("cuong");
    expect(next.unseated.map((s) => s.id)).toEqual(["an"]);
    // Giữ đủ dữ liệu để vẽ lại đúng ảnh và màu tổ ở danh sách chờ.
    expect(next.unseated[0]).toMatchObject({ full_name: "Bùi Gia An", gender: "female", color_token: "rose" });
  });

  it("thả vào đúng chỗ đang ngồi thì không đổi gì", () => {
    const before = layout();
    expect(moveStudentLocally(before, "an", "s1")).toBe(before);
  });

  it("id rỗng hoặc ô không có thật thì không đổi gì", () => {
    const before = layout();
    expect(moveStudentLocally(before, "", "s3")).toBe(before);
    expect(moveStudentLocally(before, "an", "khong-co")).toBe(before);
    expect(moveStudentLocally(before, "nguoi-la", "s3")).toBe(before);
  });

  it("không bao giờ làm mất một em nào khỏi lớp", () => {
    const before = layout();
    for (const [studentId, target] of [["an", "s2"], ["cuong", "s1"], ["binh", "s3"]] as const) {
      const next = moveStudentLocally(before, studentId, target);
      const seated = next.seats.filter((s) => s.student_id).map((s) => s.student_id as string);
      const all = new Set([...seated, ...next.unseated.map((s) => s.id)]);
      expect(all).toEqual(new Set(["an", "binh", "cuong"]));
    }
  });
});
