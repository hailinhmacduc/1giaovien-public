// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { ParentsPanel } from "../components/homeroom/parents-panel.js";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));

function guardian(id: string, fullName: string, phone: string | null) {
  return {
    id, student_id: `s-${id}`, student_name: "Nguyễn Thị Vân Anh", full_name: fullName,
    relationship: "Mẹ", phone, email: null, preferred_channel: null,
    is_primary: true, is_emergency: false, verified_at: null,
  };
}

const base = {
  classId: "class-1",
  initialLogs: [],
  students: [{ id: "s-g1", full_name: "Nguyễn Thị Vân Anh", gender: null }],
  attendanceToday: { date: "05/09/2026", byStudent: {} },
};

beforeEach(() => { vi.stubGlobal("React", React); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("bảng phụ huynh", () => {
  it("thêm phụ huynh xong là hiện ngay trong danh sách", () => {
    // Lưu xong component gọi router.refresh(), server trả danh sách mới. Trước
    // đây `guardians` bị đóng băng trong useState (còn không có setter) nên phụ
    // huynh vừa thêm không hiện ra — giáo viên tưởng lưu hỏng.
    const { rerender } = render(React.createElement(ParentsPanel, {
      ...base, initialGuardians: [guardian("g1", "Trần Thị Mai", "0901")],
    }));
    expect(screen.queryByText("Lê Văn Hùng")).toBeNull();

    rerender(React.createElement(ParentsPanel, {
      ...base, initialGuardians: [guardian("g1", "Trần Thị Mai", "0901"), guardian("g2", "Lê Văn Hùng", "0902")],
    }));

    expect(screen.getByText(/Lê Văn Hùng/)).toBeTruthy();
  });

  it("sửa phụ huynh đang mở thì khung chi tiết hiện số mới, không giữ số cũ", () => {
    const { rerender } = render(React.createElement(ParentsPanel, {
      ...base, initialGuardians: [guardian("g1", "Trần Thị Mai", "0900000000")],
    }));
    expect(screen.getByText("0900000000")).toBeTruthy();

    rerender(React.createElement(ParentsPanel, {
      ...base, initialGuardians: [guardian("g1", "Trần Thị Mai", "0900000001")],
    }));

    expect(screen.getByText("0900000001")).toBeTruthy();
    expect(screen.queryByText("0900000000")).toBeNull();
  });
});
