// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import React from "react";
import { AdminTrafficPage } from "../components/admin/admin-traffic-page.js";
import { AdminContentPage } from "../components/admin/admin-content-page.js";
import { AdminActivityPage } from "../components/admin/admin-activity-page.js";
import { AdminAccountsPage } from "../components/admin/admin-accounts-page.js";
import { ADMIN_ACTIVITIES, ADMIN_AI_QUOTA_TODAY, ADMIN_CONTENT_ITEMS, ADMIN_FEATURE_USAGE, ADMIN_TRAFFIC_BY_RANGE, ADMIN_TRAFFIC_DEVICES, ADMIN_TRAFFIC_SOURCES_BY_RANGE } from "../lib/admin/mock-data.js";
import type { AdminLiveAnalytics } from "../lib/admin/admin-live-types.js";

afterEach(cleanup);

describe("Admin secondary surfaces", () => {
  const trafficFixture: AdminLiveAnalytics["traffic"] = {
    points: ADMIN_TRAFFIC_BY_RANGE,
    sources: ADMIN_TRAFFIC_SOURCES_BY_RANGE,
    totals: { today: { users: 3842, sessions: 5120 }, "7d": { users: 2840, sessions: 6140 }, "30d": { users: 8420, sessions: 30180 }, quarter: { users: 23400, sessions: 123500 } },
    devices: ADMIN_TRAFFIC_DEVICES,
    averageSessionSeconds: 1122,
  };
  const analyticsFixture: Pick<AdminLiveAnalytics, "aiQuota" | "featureUsage"> = {
    aiQuota: { today: ADMIN_AI_QUOTA_TODAY, "7d": ADMIN_AI_QUOTA_TODAY, "30d": ADMIN_AI_QUOTA_TODAY, quarter: ADMIN_AI_QUOTA_TODAY },
    featureUsage: ADMIN_FEATURE_USAGE,
  };

  it("switches traffic ranges and filters traffic source breakdown", () => {
    render(<AdminTrafficPage analytics={trafficFixture} />);

    expect(screen.getByRole("heading", { name: "Traffic & hiệu suất" })).toBeTruthy();
    expect((screen.getByRole("combobox", { name: "Khoảng thời gian traffic" }) as HTMLSelectElement).value).toBe("today");
    expect(screen.getByRole("img", { name: "Lưu lượng truy cập Hôm nay · GMT+7" })).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Khoảng thời gian traffic" }), { target: { value: "30d" } });
    expect(screen.getByRole("img", { name: "Lưu lượng truy cập 30 ngày qua" })).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Nguồn truy cập" }), { target: { value: "search" } });
    const sourceTable = screen.getByRole("table", { name: "Nguồn truy cập theo phiên" });
    expect(within(sourceTable).getByText("Tìm kiếm tự nhiên")).toBeTruthy();
    expect(within(sourceTable).queryByText("Trực tiếp")).toBeNull();
  });

  it("shows the AI quota of the selected range inside the traffic surface", () => {
    render(<AdminTrafficPage analytics={trafficFixture} aiQuota={analyticsFixture.aiQuota} featureUsage={analyticsFixture.featureUsage} />);

    expect(screen.getByRole("heading", { name: "Quota AI hôm nay" })).toBeTruthy();
    expect(screen.getAllByText(/đo lượng token AI/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText("9router").length).toBeGreaterThan(0);
    expect(screen.getAllByText("DeepSeek").length).toBeGreaterThan(0);
    expect(screen.getByText("Người dùng mẫu 01")).toBeTruthy();

    fireEvent.change(screen.getByRole("combobox", { name: "Khoảng thời gian traffic" }), { target: { value: "7d" } });
    expect(screen.getByRole("heading", { name: "Quota AI 7 ngày qua" })).toBeTruthy();
  });

  it("reports page depth, session quality and the most viewed pages", () => {
    render(<AdminTrafficPage
      analytics={{
        ...trafficFixture,
        previousTotals: { users: 2000, sessions: 4000 },
        engagement: { pageViews: 15360, pagesPerSession: 3, singlePageSessions: 512, singlePageShare: 10, signedInSessions: 4608, guestSessions: 512, returningUsers: 1200, newUsers: 2642 },
        topPages: [{ path: "/lessons", views: 8200, sessions: 3100, share: 53.4 }],
      }}
    />);

    expect(screen.getByText("Lượt xem trang")).toBeTruthy();
    expect(screen.getByText("15.360")).toBeTruthy();
    expect(screen.getByText("/lessons")).toBeTruthy();
    expect(screen.getByText("Chỉ xem 1 trang rồi rời đi")).toBeTruthy();
    expect(screen.getByText(/28% so với kỳ trước/)).toBeTruthy();
  });

  it("filters content health and links to the existing SGK review flow", () => {
    render(<AdminContentPage content={ADMIN_CONTENT_ITEMS} />);

    expect(screen.getByRole("heading", { name: "Nội dung & SGK" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Mở SGK review" }).getAttribute("href")).toBe("/admin/sgk-review");
    fireEvent.change(screen.getByRole("combobox", { name: "Trạng thái nội dung" }), { target: { value: "attention" } });
    const contentTable = screen.getByRole("table");
    expect(within(contentTable).getByText("Cần kiểm tra")).toBeTruthy();
    expect(within(contentTable).queryByText("Đã xuất bản")).toBeNull();
  });

  it("filters system activity by surface and offers a reset", () => {
    render(<AdminActivityPage activities={ADMIN_ACTIVITIES} />);

    expect(screen.getByRole("heading", { name: "Nhật ký hệ thống" })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Tìm trong nhật ký" }), { target: { value: "sao lưu" } });
    expect(screen.getByText("Hoàn tất sao lưu")).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Bề mặt hoạt động" }), { target: { value: "Quản trị" } });
    expect(screen.getByText("Không có hoạt động phù hợp")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Xóa bộ lọc nhật ký" }));
    expect(screen.getByText("Hoàn tất sao lưu")).toBeTruthy();
  });

  it("opens the account creation flow and confirms the created login", async () => {
    const created = {
      id: "22222222-2222-4222-8222-222222222222",
      email: "teacher@example.test",
      fullName: "teacher",
      school: null,
      role: "Giáo viên",
      plan: "pro",
      subscriptionStatus: "active",
      expiresAt: null,
      accountStatus: "active",
      createdAt: "2026-09-01T00:00:00.000Z",
      lastSignInAt: null,
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ account: created }), { status: 201, headers: { "Content-Type": "application/json" } }));
    render(<AdminAccountsPage canManagePlatform />);

    fireEvent.click(screen.getAllByRole("button", { name: "Tạo tài khoản" })[0]!);
    const dialog = screen.getByRole("dialog", { name: "Tạo tài khoản" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Email đăng nhập" }), { target: { value: created.email } });
    fireEvent.change(within(dialog).getByLabelText("Mật khẩu đăng nhập"), { target: { value: "Passw0rd!" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Tạo tài khoản" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/teacher@example\.test/);
  });
});
