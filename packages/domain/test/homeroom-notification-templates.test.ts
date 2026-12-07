import { describe, expect, it } from "vitest";
import { renderNotificationTemplate } from "../src/homeroom/defaults.js";

const date = "04/09/2026";

describe("renderNotificationTemplate", () => {
  it("chặn mẫu nghỉ học khi học sinh đang có mặt", () => {
    const out = renderNotificationTemplate("attendance", {
      name: "Nguyễn Thị Vân Anh",
      date,
      attendanceStatus: "present",
      reason: null,
    });
    expect(out.blocked).toContain("có mặt");
    expect(out.body).toBe("");
  });

  it("chặn mẫu nghỉ học khi ngày đó chưa điểm danh", () => {
    const out = renderNotificationTemplate("attendance", {
      name: "Nguyễn Thị Vân Anh",
      date,
      attendanceStatus: null,
      reason: null,
    });
    expect(out.blocked).toContain("chưa điểm danh");
  });

  it("điền đúng ngày và lý do khi học sinh nghỉ có phép", () => {
    const out = renderNotificationTemplate("attendance", {
      name: "Trần Quốc Bảo",
      date,
      attendanceStatus: "excused_absent",
      reason: "Ốm, có đơn của gia đình",
    });
    expect(out.blocked).toBeNull();
    expect(out.body).toContain("ngày 04/09/2026");
    expect(out.body).toContain("có phép");
    expect(out.body).toContain("Ốm, có đơn của gia đình");
  });

  it("phân biệt nghỉ không phép", () => {
    const out = renderNotificationTemplate("attendance", {
      name: "Đỗ Văn Long",
      date,
      attendanceStatus: "unexcused_absent",
      reason: null,
    });
    expect(out.body).toContain("không phép");
    expect(out.body).toContain("xác nhận lý do");
  });

  it("chặn mẫu đi muộn khi học sinh không đi muộn", () => {
    const out = renderNotificationTemplate("late", {
      name: "Vũ Đức Mạnh",
      date,
      attendanceStatus: "present",
      reason: null,
    });
    expect(out.blocked).toContain("không đi muộn");
  });

  it("mẫu khen ngợi không phụ thuộc dữ liệu điểm danh", () => {
    const out = renderNotificationTemplate("praise", {
      name: "Lê Nhật Vy",
      date,
      attendanceStatus: "present",
      reason: null,
    });
    expect(out.blocked).toBeNull();
    expect(out.body).toContain("Lê Nhật Vy");
  });
});
