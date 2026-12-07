// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AttendanceGrid } from "../components/homeroom/attendance-grid.js";

const ROWS = [
  { studentId: "s-1", studentCode: "HM001", fullName: "Nguyễn An Bình", gender: "male", status: "present" as const, lateMinutes: null, reason: null, note: null },
  { studentId: "s-2", studentCode: "HM002", fullName: "Lê Minh Châu", gender: "female", status: "present" as const, lateMinutes: null, reason: null, note: null },
  { studentId: "s-3", studentCode: "HM003", fullName: "Trần Hữu Dũng", gender: null, status: "unexcused_absent" as const, lateMinutes: null, reason: "Chưa có đơn", note: null },
];

function renderGrid() {
  return render(
    <AttendanceGrid classId="class-1" date="2026-09-16" sessionCode="day" initialRows={ROWS} initialLeaves={[]} />,
  );
}

/** Thẻ của một em, tìm qua nhóm nút trạng thái mang tên em đó. */
function cardOf(name: string): HTMLElement {
  const group = screen.getByRole("group", { name: `Trạng thái của ${name}` });
  return group.closest(".hr-att-card") as HTMLElement;
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("lưới điểm danh", () => {
  it("mỗi em một thẻ có ảnh vẽ, không còn bảng dòng", () => {
    renderGrid();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("img", { name: "Ảnh vẽ em Nguyễn An Bình" })).toBeTruthy();
    expect(screen.getAllByRole("group", { name: /^Trạng thái của/ })).toHaveLength(3);
  });

  it("giữ đủ năm trạng thái, bấm thẳng chứ không phải bấm vòng", () => {
    renderGrid();
    const card = cardOf("Lê Minh Châu");
    for (const label of ["Có mặt", "Đi muộn", "Nghỉ có phép", "Nghỉ không phép", "Về sớm"]) {
      expect(within(card).getByRole("button", { name: `Lê Minh Châu — ${label}` })).toBeTruthy();
    }
  });

  it("trạng thái đọc được bằng màu nền của thẻ, không chỉ bằng chữ", () => {
    renderGrid();
    expect(cardOf("Nguyễn An Bình").dataset.s).toBe("present");
    expect(cardOf("Trần Hữu Dũng").dataset.s).toBe("unexcused_absent");

    fireEvent.click(within(cardOf("Nguyễn An Bình")).getByRole("button", { name: /Đi muộn/ }));
    expect(cardOf("Nguyễn An Bình").dataset.s).toBe("late");
  });

  it("ô lý do chỉ hiện ở em không có mặt — 38 ô trống bày sẵn chỉ làm rối", () => {
    renderGrid();
    expect(within(cardOf("Nguyễn An Bình")).queryByLabelText(/^Lý do của/)).toBeNull();
    expect(within(cardOf("Trần Hữu Dũng")).getByLabelText("Lý do của Trần Hữu Dũng")).toBeTruthy();

    fireEvent.click(within(cardOf("Nguyễn An Bình")).getByRole("button", { name: /Nghỉ có phép/ }));
    expect(within(cardOf("Nguyễn An Bình")).getByLabelText("Lý do của Nguyễn An Bình")).toBeTruthy();
  });

  it("chọn đi muộn thì hiện ô số phút, mặc định 5", () => {
    renderGrid();
    const card = cardOf("Lê Minh Châu");
    expect(within(card).queryByLabelText(/Số phút muộn/)).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: /Đi muộn/ }));
    expect((within(cardOf("Lê Minh Châu")).getByLabelText("Số phút muộn của Lê Minh Châu") as HTMLInputElement).value).toBe("5");
  });

  it("số đếm từng trạng thái cập nhật ngay khi bấm", () => {
    renderGrid();
    const read = (s: string) => (document.querySelector(`.hr-count[data-s="${s}"] b`) as HTMLElement).textContent;
    expect(document.querySelectorAll(".hr-count").length).toBe(5);
    expect(read("present")).toBe("2");
    expect(read("unexcused_absent")).toBe("1");

    fireEvent.click(within(cardOf("Nguyễn An Bình")).getByRole("button", { name: /Về sớm/ }));
    expect(read("present")).toBe("1");
    expect(read("early_leave")).toBe("1");
  });

  it('"Tất cả có mặt" đặt lại cả lớp', () => {
    renderGrid();
    fireEvent.click(screen.getByRole("button", { name: "Tất cả có mặt" }));
    for (const name of ["Nguyễn An Bình", "Lê Minh Châu", "Trần Hữu Dũng"]) {
      expect(cardOf(name).dataset.s).toBe("present");
    }
  });

  it("chưa sửa gì thì nút lưu khoá, sửa rồi mới mở", () => {
    renderGrid();
    expect((screen.getByRole("button", { name: "Lưu điểm danh" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(cardOf("Lê Minh Châu")).getByRole("button", { name: /Đi muộn/ }));
    expect((screen.getByRole("button", { name: "Lưu điểm danh" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("gửi đúng buổi đang mở, không ghi đè buổi khác", () => {
    renderGrid();
    fireEvent.click(within(cardOf("Lê Minh Châu")).getByRole("button", { name: /Đi muộn/ }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu điểm danh" }));

    const call = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(call[0]).toBe("/api/homeroom/attendance/class-1");
    const body = JSON.parse((call[1] as RequestInit).body as string);
    expect(body).toMatchObject({ action: "save", date: "2026-09-16", session: "day" });
    expect(body.records).toHaveLength(3);
    expect(body.records.find((r: { studentId: string }) => r.studentId === "s-2")).toMatchObject({ status: "late", lateMinutes: 5 });
  });

  it("lưu bị từ chối thì nói rõ em nào sai gì, không chỉ 'thử lại'", async () => {
    // API trả sẵn issues theo từng em; lưới từng nuốt hết thành một câu chung
    // nên giáo viên không biết phải sửa dòng nào.
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      error: "invalid_input",
      issues: [{ studentId: "s-2", message: "Nghỉ có phép cần lý do hoặc đơn xin nghỉ đã duyệt" }],
    }), { status: 400 })));
    renderGrid();
    fireEvent.click(within(cardOf("Lê Minh Châu")).getByRole("button", { name: /Nghỉ có phép/ }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu điểm danh" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Lê Minh Châu: Nghỉ có phép cần lý do hoặc đơn xin nghỉ đã duyệt");
    expect(screen.getByLabelText("Lý do của Lê Minh Châu").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByLabelText("Lý do của Trần Hữu Dũng").getAttribute("aria-invalid")).toBeNull();

    fireEvent.change(screen.getByLabelText("Lý do của Lê Minh Châu"), { target: { value: "Ốm" } });
    expect(screen.getByLabelText("Lý do của Lê Minh Châu").getAttribute("aria-invalid")).toBeNull();
  });
});
