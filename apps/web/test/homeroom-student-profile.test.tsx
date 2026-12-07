// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StudentProfileDetails } from "../components/homeroom/student-profile-details.js";

const refresh = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const detailedProfile = {
  student: {
    id: "student-1",
    full_name: "Trần Hữu Dũng",
    student_code: "HS-001",
    gender: "male",
    date_of_birth: "2014-09-01",
    email: "dung@student.example",
    phone: "0900000000",
    nickname: "Dũng con",
    identifying_features: "Cao, gầy",
    contact_address: "12 Đường Mẫu, Hà Nội",
    ethnicity: "Kinh",
    birth_place: "Hà Nội",
    permanent_address: "12 Đường Mẫu, Hà Nội",
    father_name: "Nguyễn Văn Hùng",
    father_occupation: "Kỹ sư",
    mother_name: "Trần Thị Mai",
    mother_occupation: "Giáo viên",
    health_note: null,
    policy_group: "none",
    youth_union_status: "doi_vien",
    photo_path: "students/org-1/student-1/photo.png",
    status: "active",
  },
  group_id: "group-1",
  group_name: "Tổ 1",
  role_label: "Tổ trưởng",
  guardians: [
    {
      id: "guardian-1",
      full_name: "Trần Văn Nam",
      relationship: "Cha",
      phone: "0900000001",
      email: "nam@example.test",
      address: "12 Đường Mẫu, Hà Nội",
      preferred_channel: "Zalo",
      is_primary: true,
      is_emergency: false,
    },
    {
      id: "guardian-2",
      full_name: "Lê Thị Hoa",
      relationship: "Mẹ",
      phone: "0900000002",
      email: "hoa@example.test",
      address: "12 Đường Mẫu, Hà Nội",
      preferred_channel: "Điện thoại",
      is_primary: false,
      is_emergency: true,
    },
  ],
  grade_average: 8.5,
  attendance: { present: 20, excusedAbsent: 1, unexcusedAbsent: 0, late: 1, earlyLeave: 0, total: 22, presentRate: 20 / 22 },
  recent_events: [{ id: "event-1", category: "achievement", description: "Được khen", occurred_at: "2026-08-20T00:00:00.000Z", points_delta: 2 }],
  alert: { risk_level: "low", risk_score: 0, status: "open" },
};

beforeEach(() => {
  vi.stubGlobal("React", React);
  refresh.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("homeroom student profile details", () => {
  it("renders every personal field, complete guardian contacts, and the authorized signed photo", () => {
    // A regression that drops a detailed field, guardian contact, or replaces
    // the RLS-authorized signed URL with a storage path must fail this view.
    render(React.createElement(StudentProfileDetails, {
      classId: "class-1",
      className: "6A1",
      groups: [{ id: "group-1", name: "Tổ 1" }],
      profile: detailedProfile,
      photoUrl: "https://signed.example/photo",
    }));

    expect(screen.getByText("Thông tin cá nhân")).toBeTruthy();
    expect(screen.getAllByText("HS-001").length).toBeGreaterThan(0);
    expect(screen.getByText("Nam")).toBeTruthy();
    expect(screen.getByText("01/09/2014")).toBeTruthy();
    expect(screen.getByText("Dũng con")).toBeTruthy();
    expect(screen.getByText("Đặc điểm nhận dạng")).toBeTruthy();
    expect(screen.getByText("Cao, gầy")).toBeTruthy();
    expect(screen.getAllByText("12 Đường Mẫu, Hà Nội").length).toBeGreaterThan(0);
    expect(screen.getByText("dung@student.example")).toBeTruthy();
    expect(screen.getByText("0900000000")).toBeTruthy();
    expect(screen.getByText("Lớp")).toBeTruthy();
    expect(screen.getByText("6A1")).toBeTruthy();
    expect(screen.getAllByText("Tổ 1").length).toBeGreaterThan(0);
    expect(screen.getByText("Trần Văn Nam")).toBeTruthy();
    expect(screen.getByText("Lê Thị Hoa")).toBeTruthy();
    expect(screen.getByText("Zalo")).toBeTruthy();
    expect(screen.getByText("Điện thoại")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Ảnh của Trần Hữu Dũng" }).getAttribute("src")).toBe("https://signed.example/photo");
  });

  it("opens the existing complete editor with the current profile and guardians", () => {
    // This catches an edit entry point that loses the persisted profile or
    // starts a create form, which would overwrite or omit 360-degree data.
    render(React.createElement(StudentProfileDetails, {
      classId: "class-1",
      className: "6A1",
      groups: [{ id: "group-1", name: "Tổ 1" }],
      profile: detailedProfile,
      photoUrl: "https://signed.example/photo",
    }));

    fireEvent.click(screen.getByRole("button", { name: "Cập nhật hồ sơ" }));

    expect(screen.getByRole("dialog", { name: "Sửa học sinh" })).toBeTruthy();
    expect((screen.getByLabelText("Họ và tên") as HTMLInputElement).value).toBe("Trần Hữu Dũng");
    expect((screen.getByLabelText("Biệt danh / tên gọi") as HTMLInputElement).value).toBe("Dũng con");
    expect((screen.getByLabelText("Đặc điểm nhận dạng") as HTMLInputElement).value).toBe("Cao, gầy");
    expect(screen.getAllByLabelText("Họ tên phụ huynh").map((input) => (input as HTMLInputElement).value)).toEqual(["Trần Văn Nam", "Lê Thị Hoa"]);
    expect(screen.getAllByLabelText("Kênh liên hệ ưu tiên").map((input) => (input as HTMLInputElement).value)).toEqual(["Zalo", "Điện thoại"]);
  });

  it("keeps existing guardian ids and emergency status when submitting an edit", async () => {
    // This catches profile hydration that turns a persisted guardian into a
    // new row or resets its emergency flag, both of which corrupt the PATCH
    // contract by duplicating guardians instead of updating them.
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(StudentProfileDetails, {
      classId: "class-1",
      className: "6A1",
      groups: [{ id: "group-1", name: "Tổ 1" }],
      profile: detailedProfile,
      photoUrl: "https://signed.example/photo",
    }));

    fireEvent.click(screen.getByRole("button", { name: "Cập nhật hồ sơ" }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu học sinh" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const payload = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    expect(payload.guardians).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "guardian-2", full_name: "Lê Thị Hoa", is_emergency: true }),
    ]));
  });

  it("uses the deterministic avatar fallback when no signed photo can be issued", () => {
    // This catches rendering a private storage path or an empty/broken image
    // when the server deliberately cannot produce a signed URL.
    render(React.createElement(StudentProfileDetails, {
      classId: "class-1",
      className: "6A1",
      groups: [{ id: "group-1", name: "Tổ 1" }],
      profile: detailedProfile,
      photoUrl: null,
    }));

    // Ảnh vẽ tay thay cho ảnh chụp: tên trợ năng nói rõ đây là tranh, để người
    // dùng trình đọc màn hình không tưởng đây là ảnh thật của em học sinh.
    expect(screen.getByRole("img", { name: "Ảnh vẽ em Trần Hữu Dũng" })).toBeTruthy();
    expect(screen.queryByRole("img", { name: "Ảnh của Trần Hữu Dũng" })).toBeNull();
  });
});
