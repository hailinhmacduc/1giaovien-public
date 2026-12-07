// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SettingsPage } from "../components/settings/settings-page.js";
import { NAV_ITEMS } from "../components/sidebar.js";
import { queryKeys } from "../lib/client-data/query-keys.js";

afterEach(cleanup);

const routerPush = vi.fn();
const routerReplace = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush, replace: routerReplace, refresh: vi.fn() }),
}));

function renderSettings(persisted = false, onboarding = false, queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return {
    queryClient,
    ...render(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(SettingsPage, { persisted, onboarding }))),
  };
}

describe("Settings demo surface", () => {
  it("provides local controls and an enabled sidebar route", () => {
    renderSettings();

    expect(screen.getByRole("heading", { name: "Cài đặt" })).toBeTruthy();
    expect(screen.getByText("Tùy chỉnh không gian soạn bài theo cách bạn làm việc.")).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "Tiểu học" }));
    expect(screen.getByText("Đã cập nhật cài đặt minh họa trên thiết bị này.")).toBeTruthy();

    const settingsNav = NAV_ITEMS.find((item) => item.label === "Cài đặt");
    expect(settingsNav?.href).toBe("/settings");
    expect(settingsNav?.comingSoon).not.toBe(true);
    expect(screen.getByRole("heading", { name: "Thông tin bản quyền tài khoản" }).id).toBe("license");
  });

  it("shows the reusable promotion-code card in Settings", () => {
    renderSettings();
    expect(screen.getByRole("heading", { name: "Nhập mã khuyến mại" })).toBeTruthy();
    expect(screen.getByLabelText("Mã khuyến mại")).toBeTruthy();
  });

  it("does not offer notification switches while nothing sends notifications", () => {
    renderSettings();

    expect(screen.queryByRole("heading", { name: "Thông báo" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Nhắc trước giờ dạy" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Cập nhật chương trình" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Gợi ý học liệu" })).toBeNull();
  });
});

describe("Settings notification preferences", () => {
  it("leaves the stored notification values untouched when saving", async () => {
    const loaded = {
      profile: { fullName: "Cô Minh Anh", username: "minhanh", onboardingRequired: false, school: null, gender: null, levels: [], avatarUrl: null },
      preferences: { defaultGradeId: null, defaultSubjectId: null, defaultDurationMinutes: 45, remindLesson: true, curriculumUpdates: true, materialSuggestions: true, theme: "light" as const, updatedAt: "2026-08-15T10:00:00.000Z" },
      catalog: { grades: [], subjects: [], educationLevels: [] },
      license: { plan: "Lite", ownerEmail: "demo@example.test", activatedAt: null },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(loaded), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(loaded), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    renderSettings(true);
    await screen.findByDisplayValue("Cô Minh Anh");
    fireEvent.click(screen.getByRole("button", { name: "Lưu cài đặt" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    // Omitted keys are preserved by save_teacher_settings, so a teacher who set
    // these before the card was removed keeps their values.
    const body = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(body.preferences).not.toHaveProperty("remindLesson");
    expect(body.preferences).not.toHaveProperty("curriculumUpdates");
    expect(body.preferences).not.toHaveProperty("materialSuggestions");
  });
});

describe("SettingsPage persisted state", () => {

  it("shows preschool activity defaults instead of grade and subject controls", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      profile: { fullName: "Cô Mầm Non", username: "comamnon", onboardingRequired: false, school: null, gender: "female", levels: ["preschool"], ageGroups: ["4-5"], defaultWorkspace: "preschool", avatarUrl: null },
      preferences: { defaultGradeId: null, defaultSubjectId: null, defaultDurationMinutes: 25, remindLesson: true, curriculumUpdates: true, materialSuggestions: false, theme: "light", updatedAt: null },
      catalog: { grades: [{ id: 3, nameVi: "Lớp 3" }], subjects: [{ id: "toan", nameVi: "Toán" }], educationLevels: [] },
      license: { plan: "Pro", ownerEmail: "mamnon@example.com", activatedAt: null },
    }), { status: 200 })));

    renderSettings(true);

    expect(await screen.findByRole("heading", { name: "Mặc định hoạt động Mầm non" })).toBeTruthy();
    expect(screen.queryByLabelText("Khối lớp")).toBeNull();
    expect(screen.queryByLabelText("Môn học")).toBeNull();
    expect((screen.getByLabelText("Thời lượng hoạt động") as HTMLInputElement).value).toBe("25");
    expect(screen.queryByText(/thư viện chia sẻ/i)).toBeNull();
  });

  it("fails closed after a settings load failure and never PATCHes demo values", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: "internal_error" }), { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      renderSettings(true);

      expect((await screen.findByRole("alert")).textContent).toContain("Không thể tải cài đặt");
      expect((screen.getByLabelText("Tên hiển thị (thầy/cô)") as HTMLInputElement).value).toBe("");
      expect((screen.getByLabelText("Tên hiển thị (thầy/cô)") as HTMLInputElement).disabled).toBe(true);
      expect((screen.getByRole("button", { name: "Lưu cài đặt" }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Lưu cài đặt" }));
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("hydrates the authenticated settings, saves a draft, and reports the confirmed timestamp", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        profile: { fullName: "Cô Minh Anh", school: "Trường Tiểu học Hoa Sen" },
        preferences: {
          defaultGradeId: 3,
          defaultSubjectId: "11111111-1111-1111-1111-111111111111",
          defaultDurationMinutes: 90,
          remindLesson: true,
          curriculumUpdates: true,
          materialSuggestions: false,
          theme: "light",
          updatedAt: "2026-08-15T10:00:00.000Z",
        },
        catalog: {
          grades: [{ id: 3, nameVi: "Lớp 3" }],
          subjects: [{ id: "11111111-1111-1111-1111-111111111111", nameVi: "Toán" }],
        },
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        profile: { fullName: "Cô Minh Anh đã sửa", school: "Trường Tiểu học Hoa Sen" },
        preferences: {
          defaultGradeId: 3,
          defaultSubjectId: "11111111-1111-1111-1111-111111111111",
          defaultDurationMinutes: 45,
          remindLesson: true,
          curriculumUpdates: true,
          materialSuggestions: false,
          theme: "light",
          updatedAt: "2026-08-15T10:05:00.000Z",
        },
        catalog: { grades: [{ id: 3, nameVi: "Lớp 3" }], subjects: [{ id: "11111111-1111-1111-1111-111111111111", nameVi: "Toán" }] },
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    renderSettings(true);
    expect(await screen.findByDisplayValue("Cô Minh Anh")).toBeTruthy();
    expect((screen.getByLabelText("Thời lượng") as HTMLInputElement).value).toBe("90");
    fireEvent.change(screen.getByLabelText("Tên hiển thị (thầy/cô)"), { target: { value: "Cô Minh Anh đã sửa" } });
    fireEvent.change(screen.getByLabelText("Thời lượng"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu cài đặt" }));

    expect(await screen.findByText(/Đã lưu lúc/)).toBeTruthy();
    expect(fetchMock).toHaveBeenLastCalledWith("/api/settings", expect.objectContaining({ method: "PATCH" }));
    const body = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(body).toMatchObject({
      profile: { displayName: "Cô Minh Anh đã sửa" },
      preferences: { defaultDurationMinutes: 45 },
    });
  });

  it("keeps the local draft and never claims success when saving fails", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        profile: { fullName: "Cô Minh Anh", school: null },
        preferences: { defaultGradeId: 3, defaultSubjectId: "11111111-1111-1111-1111-111111111111", defaultDurationMinutes: 40, remindLesson: true, curriculumUpdates: true, materialSuggestions: false, theme: "light", updatedAt: "2026-08-15T10:00:00.000Z" },
        catalog: { grades: [{ id: 3, nameVi: "Lớp 3" }], subjects: [{ id: "11111111-1111-1111-1111-111111111111", nameVi: "Toán" }] },
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "internal_error" }), { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);

    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      renderSettings(true);
      const name = await screen.findByDisplayValue("Cô Minh Anh");
      fireEvent.change(name, { target: { value: "Bản nháp chưa lưu" } });
      fireEvent.click(screen.getByRole("button", { name: "Lưu cài đặt" }));

      expect((await screen.findByRole("alert")).textContent).toContain("Không thể lưu cài đặt");
      expect(screen.getByDisplayValue("Bản nháp chưa lưu")).toBeTruthy();
      expect(screen.queryByText(/Đã lưu lúc/)).toBeNull();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("requires a new Google account to complete profile setup before returning to the dashboard", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        authProvider: "google",
        profile: { fullName: "", username: null, onboardingRequired: true, school: null, gender: null, levels: [] },
        preferences: { defaultGradeId: null, defaultSubjectId: null, defaultDurationMinutes: 45, remindLesson: true, curriculumUpdates: true, materialSuggestions: false, theme: "light", updatedAt: null },
        catalog: { grades: [], subjects: [], educationLevels: [] },
        license: { plan: "Pro Giáo viên", ownerEmail: "new.teacher@example.test", activatedAt: null },
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true,
        profile: { username: "minhanh", fullName: "Cô Minh Anh", profileCompletedAt: "2026-08-28T00:00:00.000Z" },
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    renderSettings(true, true, queryClient);

    expect(await screen.findByRole("heading", { name: "Hoàn tất hồ sơ" })).toBeTruthy();
    expect(screen.getByDisplayValue("new.teacher@example.test")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Tên đăng nhập"), { target: { value: "minhanh" } });
    fireEvent.change(screen.getByLabelText("Tên giáo viên"), { target: { value: "Cô Minh Anh" } });
    fireEvent.change(screen.getByLabelText("Tạo mật khẩu"), { target: { value: "Passw0rd!" } });
    fireEvent.change(screen.getByLabelText("Xác nhận mật khẩu"), { target: { value: "Passw0rd!" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Tiểu học" }));
    fireEvent.click(screen.getByRole("button", { name: "Hoàn tất hồ sơ" }));

    expect(await screen.findByText("Hồ sơ đã được lưu. Đang mở không gian làm việc…")).toBeTruthy();
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/settings");
    expect(fetchMock.mock.calls[1]?.[1]).toEqual(expect.objectContaining({ method: "POST" }));
    expect(routerReplace).toHaveBeenCalledWith("/dashboard");
    expect(queryClient.getQueryData<{ profile?: { onboardingRequired?: boolean } }>(queryKeys.settings)?.profile?.onboardingRequired).toBe(false);
  });

  it("lets an email signup finish onboarding without showing a password reset form", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        authProvider: "email",
        profile: { fullName: "", username: null, onboardingRequired: true, school: null, gender: null, levels: [] },
        preferences: { defaultGradeId: null, defaultSubjectId: null, defaultDurationMinutes: 45, remindLesson: true, curriculumUpdates: true, materialSuggestions: false, theme: "light", updatedAt: null },
        catalog: { grades: [], subjects: [], educationLevels: [] },
        license: { plan: "Pro Giáo viên", ownerEmail: "new.teacher@example.test", activatedAt: null },
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true,
        profile: { username: "emailteacher", fullName: "Cô Email", profileCompletedAt: "2026-09-05T00:00:00.000Z" },
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    renderSettings(true, true, queryClient);

    expect(await screen.findByRole("heading", { name: "Hoàn tất hồ sơ" })).toBeTruthy();
    expect(screen.getByText("Email đã được xác minh. Hoàn thiện hồ sơ để bắt đầu sử dụng 1GIAOVIEN.")).toBeTruthy();
    expect(screen.queryByLabelText("Tạo mật khẩu")).toBeNull();
    expect(screen.queryByLabelText("Xác nhận mật khẩu")).toBeNull();
    fireEvent.change(screen.getByLabelText("Tên đăng nhập"), { target: { value: "emailteacher" } });
    fireEvent.change(screen.getByLabelText("Tên giáo viên"), { target: { value: "Cô Email" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Tiểu học" }));
    fireEvent.click(screen.getByRole("button", { name: "Hoàn tất hồ sơ" }));

    expect(await screen.findByText("Hồ sơ đã được lưu. Đang mở không gian làm việc…")).toBeTruthy();
    const body = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(body).toEqual({ username: "emailteacher", teacherName: "Cô Email", levels: ["primary"], ageGroups: [], defaultWorkspace: "general" });
    expect(routerReplace).toHaveBeenCalledWith("/dashboard");
  });

  it("tells the teacher exactly which onboarding field is wrong instead of a generic error", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        authProvider: "google",
        profile: { fullName: "", username: null, onboardingRequired: true, school: null, gender: null, levels: [] },
        preferences: { defaultGradeId: null, defaultSubjectId: null, defaultDurationMinutes: 45, remindLesson: true, curriculumUpdates: true, materialSuggestions: false, theme: "light", updatedAt: null },
        catalog: { grades: [], subjects: [], educationLevels: [] },
        license: { plan: "Pro Giáo viên", ownerEmail: "new.teacher@example.test", activatedAt: null },
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "username_taken" }), { status: 409 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "weak_password", reasons: ["pwned"] }), { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);

    renderSettings(true, true);

    expect(await screen.findByRole("heading", { name: "Hoàn tất hồ sơ" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Tên đăng nhập"), { target: { value: "Nguyễn Minh Anh" } });
    expect(screen.getByText("Tên đăng nhập phải viết liền, không dấu, ví dụ “nguyen.minh.anh”.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Tên giáo viên"), { target: { value: "Cô Minh Anh" } });
    fireEvent.change(screen.getByLabelText("Tạo mật khẩu"), { target: { value: "Passw0rd!" } });
    fireEvent.change(screen.getByLabelText("Xác nhận mật khẩu"), { target: { value: "Passw0rd?" } });
    fireEvent.click(screen.getByRole("button", { name: "Hoàn tất hồ sơ" }));
    expect(screen.getByText("Chưa hoàn tất được hồ sơ. Vui lòng sửa: Tên đăng nhập, Cấp dạy học, Xác nhận mật khẩu.")).toBeTruthy();
    expect(screen.getByText("Vui lòng chọn ít nhất một cấp dạy học.")).toBeTruthy();
    expect(screen.getByText("Mật khẩu xác nhận chưa khớp với mật khẩu vừa tạo.")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText("Tên đăng nhập"), { target: { value: "minhanh" } });
    fireEvent.change(screen.getByLabelText("Xác nhận mật khẩu"), { target: { value: "Passw0rd!" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Tiểu học" }));
    fireEvent.click(screen.getByRole("button", { name: "Hoàn tất hồ sơ" }));
    expect(await screen.findByText(/Tên đăng nhập “minhanh” đã có người dùng/u)).toBeTruthy();
    expect(screen.getByText("Chưa hoàn tất được hồ sơ. Vui lòng sửa: Tên đăng nhập.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Tên đăng nhập"), { target: { value: "minhanh.gv" } });
    fireEvent.click(screen.getByRole("button", { name: "Hoàn tất hồ sơ" }));
    expect(await screen.findByText("Mật khẩu chưa đủ mạnh: đã từng bị lộ trên Internet, dễ bị đoán ra.")).toBeTruthy();
    expect(screen.queryByText("Không thể hoàn tất hồ sơ lúc này. Vui lòng thử lại.")).toBeNull();

    expect(screen.getByLabelText("Tạo mật khẩu").getAttribute("type")).toBe("password");
    fireEvent.click(screen.getAllByRole("button", { name: "Hiện mật khẩu" })[0]!);
    expect(screen.getByLabelText("Tạo mật khẩu").getAttribute("type")).toBe("text");
    expect(screen.getByLabelText("Xác nhận mật khẩu").getAttribute("type")).toBe("text");
    fireEvent.click(screen.getAllByRole("button", { name: "Ẩn mật khẩu" })[0]!);
    expect(screen.getByLabelText("Tạo mật khẩu").getAttribute("type")).toBe("password");
  });

  it("trusts persisted profile state when a stale onboarding query remains in the URL", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({
      profile: { fullName: "Cô Minh Anh", username: "minhanh", onboardingRequired: false, school: null, gender: null, levels: [] },
      preferences: { defaultGradeId: null, defaultSubjectId: null, defaultDurationMinutes: 45, remindLesson: true, curriculumUpdates: true, materialSuggestions: false, theme: "light", updatedAt: null },
      catalog: { grades: [], subjects: [], educationLevels: [] },
      license: { plan: "Pro Giáo viên", ownerEmail: "new.teacher@example.test", activatedAt: null },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    renderSettings(true, true);

    expect(await screen.findByRole("heading", { name: "Hồ sơ hiển thị" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Hoàn tất hồ sơ" })).toBeNull();
  });

  it("does not reuse a legacy onboarding cache snapshot after the cache key migration", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(["settings"], {
      profile: { fullName: "", username: null, onboardingRequired: true, school: null, gender: null, levels: [] },
      preferences: { defaultGradeId: null, defaultSubjectId: null, defaultDurationMinutes: 45, remindLesson: true, curriculumUpdates: true, materialSuggestions: false, theme: "light", updatedAt: null },
      catalog: { grades: [], subjects: [], educationLevels: [] },
      license: { plan: "Pro Giáo viên", ownerEmail: "legacy@example.test", activatedAt: null },
    });
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({
      profile: { fullName: "Cô Minh Anh", username: "minhanh", onboardingRequired: false, school: null, gender: null, levels: [] },
      preferences: { defaultGradeId: null, defaultSubjectId: null, defaultDurationMinutes: 45, remindLesson: true, curriculumUpdates: true, materialSuggestions: false, theme: "light", updatedAt: null },
      catalog: { grades: [], subjects: [], educationLevels: [] },
      license: { plan: "Pro Giáo viên", ownerEmail: "new.teacher@example.test", activatedAt: null },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    renderSettings(true, true, queryClient);

    expect(await screen.findByRole("heading", { name: "Hồ sơ hiển thị" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Hoàn tất hồ sơ" })).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("/api/settings", expect.objectContaining({ cache: "no-store" }));
  });

  it("revalidates a restored settings snapshot immediately so an Admin plan change is visible", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const base = {
      profile: { fullName: "Cô Minh Anh", username: "minhanh", onboardingRequired: false, school: null, gender: null, levels: [] },
      preferences: { defaultGradeId: null, defaultSubjectId: null, defaultDurationMinutes: 45, remindLesson: true, curriculumUpdates: true, materialSuggestions: false, theme: "light" as const, updatedAt: null },
      catalog: { grades: [], subjects: [], educationLevels: [] },
    };
    queryClient.setQueryData(queryKeys.settings, { ...base, license: { plan: "Lite", ownerEmail: "demo@example.test", activatedAt: null } });
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ ...base, license: { plan: "Pro", planId: "pro", planKey: "PRO", ownerEmail: "demo@example.test", activatedAt: "2026-08-30T14:26:30.000Z", expiresAt: "2026-09-30T14:26:30.000Z", status: "active", hasAccess: true } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    renderSettings(true, false, queryClient);

    expect(await screen.findByText("Gói Pro")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith("/api/settings", expect.objectContaining({ cache: "no-store" }));
  });
});

describe("SettingsPage subject choices", () => {
  const toan = "11111111-1111-1111-1111-111111111111";
  const vatLi = "33333333-3333-4333-8333-333333333333";
  const loaded = {
    profile: { fullName: "Cô Minh Anh", username: "minhanh", onboardingRequired: false, school: null, gender: null, levels: [], avatarUrl: null },
    preferences: { defaultGradeId: null, defaultSubjectId: null, defaultDurationMinutes: 45, remindLesson: true, curriculumUpdates: true, materialSuggestions: false, theme: "light" as const, updatedAt: null },
    catalog: {
      grades: [{ id: 3, nameVi: "Lớp 3" }, { id: 8, nameVi: "Lớp 8" }],
      subjects: [{ id: toan, nameVi: "Toán" }, { id: vatLi, nameVi: "Vật lí" }],
      educationLevels: [],
      gradeSubjects: [{ gradeId: 3, subjectId: toan }, { gradeId: 8, subjectId: toan }, { gradeId: 8, subjectId: vatLi }],
    },
    license: { plan: "Lite", ownerEmail: "demo@example.test", activatedAt: null },
  };

  function subjectOptionLabels() {
    return Array.from((screen.getByLabelText("Môn học") as HTMLSelectElement).options).map((option) => option.textContent);
  }

  it("offers only the subjects that exist in the chosen grade", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(loaded), { status: 200 })));

    renderSettings(true);
    await screen.findByDisplayValue("Cô Minh Anh");
    expect(subjectOptionLabels()).toContain("Vật lí");

    fireEvent.change(screen.getByLabelText("Khối lớp"), { target: { value: "3" } });

    expect(subjectOptionLabels()).toContain("Toán");
    expect(subjectOptionLabels()).not.toContain("Vật lí");
  });

  it("drops a subject the newly chosen grade does not teach", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(loaded), { status: 200 })));

    renderSettings(true);
    await screen.findByDisplayValue("Cô Minh Anh");
    fireEvent.change(screen.getByLabelText("Khối lớp"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("Môn học"), { target: { value: vatLi } });
    expect((screen.getByLabelText("Môn học") as HTMLSelectElement).value).toBe(vatLi);

    fireEvent.change(screen.getByLabelText("Khối lớp"), { target: { value: "3" } });

    expect((screen.getByLabelText("Môn học") as HTMLSelectElement).value).toBe("");
  });
});

describe("SettingsPage catalog errors", () => {
  it("names the rejected grade + subject pair instead of failing generically", async () => {
    const loaded = {
      profile: { fullName: "Cô Minh Anh", username: "minhanh", onboardingRequired: false, school: null, gender: null, levels: [], avatarUrl: null },
      preferences: { defaultGradeId: null, defaultSubjectId: null, defaultDurationMinutes: 45, remindLesson: true, curriculumUpdates: true, materialSuggestions: false, theme: "light" as const, updatedAt: null },
      catalog: { grades: [], subjects: [], educationLevels: [] },
      license: { plan: "Lite", ownerEmail: "demo@example.test", activatedAt: null },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(loaded), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "invalid_catalog_pair" }), { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);

    renderSettings(true);
    await screen.findByDisplayValue("Cô Minh Anh");
    fireEvent.click(screen.getByRole("button", { name: "Lưu cài đặt" }));

    expect(await screen.findByText("Lớp và môn học này không có trong danh mục chương trình. Hãy chọn cặp khác.")).toBeTruthy();
  });
});

describe("SettingsPage avatar", () => {
  const avatarUrl = "https://db.example.com/storage/v1/object/public/avatars/teachers/11111111-1111-4111-8111-111111111111/33333333-3333-4333-8333-333333333333.webp";
  const loaded = {
    profile: { fullName: "Cô Minh Anh", username: "minhanh", onboardingRequired: false, school: null, gender: null, levels: [], avatarUrl: null },
    preferences: { defaultGradeId: null, defaultSubjectId: null, defaultDurationMinutes: 45, remindLesson: true, curriculumUpdates: true, materialSuggestions: false, theme: "light" as const, updatedAt: "2026-08-15T10:00:00.000Z" },
    catalog: { grades: [], subjects: [], educationLevels: [] },
    license: { plan: "Lite", ownerEmail: "demo@example.test", activatedAt: null },
  };

  function chooseFile() {
    const input = screen.getByLabelText("Tải ảnh đại diện") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([new Uint8Array([1, 2, 3])], "avatar.png", { type: "image/png" })] } });
  }

  it("uploads the chosen photo and shows it without waiting for a settings save", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(loaded), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ avatar_url: avatarUrl }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderSettings(true);
    await screen.findByDisplayValue("Cô Minh Anh");

    chooseFile();

    await waitFor(() => expect(container.querySelector(`img[src="${avatarUrl}"]`)).toBeTruthy());
    expect(fetchMock).toHaveBeenLastCalledWith("/api/settings/avatar", expect.objectContaining({ method: "POST" }));
  });

  it("explains a rejected photo instead of failing silently", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(loaded), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "invalid_image" }), { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);

    renderSettings(true);
    await screen.findByDisplayValue("Cô Minh Anh");

    chooseFile();

    expect(await screen.findByText("Ảnh không hợp lệ. Hãy chọn tệp JPG, PNG hoặc WebP.")).toBeTruthy();
  });

  it("removes a photo the teacher no longer wants", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...loaded, profile: { ...loaded.profile, avatarUrl } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderSettings(true);
    await waitFor(() => expect(container.querySelector(`img[src="${avatarUrl}"]`)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Xóa ảnh" }));

    await waitFor(() => expect(container.querySelector(`img[src="${avatarUrl}"]`)).toBeNull());
    expect(fetchMock).toHaveBeenLastCalledWith("/api/settings/avatar", expect.objectContaining({ method: "DELETE" }));
  });
});
