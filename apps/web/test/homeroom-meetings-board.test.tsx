// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { MeetingsBoard } from "../components/homeroom/meetings-board.js";
import type { MeetingsView } from "../lib/homeroom/meetings.js";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));

const roster = [
  { student_id: "s1", full_name: "Nguyễn Thị Vân Anh", student_code: "8A3-01" },
  { student_id: "s2", full_name: "Lê Gia Bảo", student_code: "8A3-03" },
];

function viewWith(meetings: MeetingsView["meetings"]): MeetingsView {
  return { class_id: "class-1", meetings, roster };
}

const meeting = {
  id: "m1", meeting_date: "2026-09-05", title: "Họp phụ huynh đầu năm",
  agenda: null, minutes: null, attendance: {},
};

beforeEach(() => { vi.stubGlobal("React", React); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("bảng họp phụ huynh", () => {
  it("lớp chưa có buổi họp nào thì mời tạo", () => {
    render(React.createElement(MeetingsBoard, { classId: "class-1", initial: viewWith([]) }));
    expect(screen.getByText(/Chọn hoặc tạo một buổi họp/)).toBeTruthy();
  });

  it("vừa tạo buổi họp xong là mở luôn trình soạn biên bản", () => {
    // Đúng kịch bản thật: lần render đầu lớp chưa có buổi họp nào, bấm "Tạo
    // buổi họp" rồi router.refresh() trả danh sách mới về. Khung soạn phải mở
    // ngay chứ không đứng ở màn hình "Chọn hoặc tạo một buổi họp".
    const { rerender } = render(React.createElement(MeetingsBoard, { classId: "class-1", initial: viewWith([]) }));
    rerender(React.createElement(MeetingsBoard, { classId: "class-1", initial: viewWith([meeting]) }));

    expect(screen.queryByText(/Chọn hoặc tạo một buổi họp/)).toBeNull();
    expect(screen.getByRole("heading", { name: /Họp phụ huynh đầu năm/ })).toBeTruthy();
    expect(screen.getByLabelText("Phụ huynh em Nguyễn Thị Vân Anh")).toBeTruthy();
    expect(screen.getByText(/Chưa điểm danh 2 \/ 2 phụ huynh/)).toBeTruthy();
  });
});
