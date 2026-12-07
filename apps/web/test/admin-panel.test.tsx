// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { AdminPanelPage } from "../components/admin/admin-panel-page.js";
import { ADMIN_ACTIVITIES, ADMIN_AI_QUOTA_TODAY, ADMIN_CONTENT_ITEMS, ADMIN_FEATURE_USAGE, ADMIN_KPIS, ADMIN_TRAFFIC_BY_RANGE, ADMIN_TRAFFIC_DEVICES, ADMIN_TRAFFIC_SOURCES_BY_RANGE, ADMIN_USERS } from "../lib/admin/mock-data.js";
import type { AdminLiveAnalytics } from "../lib/admin/admin-live-types.js";
import type { AdminAccount } from "../lib/admin/admin-account-service.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AdminPanelPage", () => {
  const analyticsFixture: AdminLiveAnalytics = {
    generatedAt: "2026-08-28T08:45:00.000Z",
    kpis: [...ADMIN_KPIS],
    traffic: {
      points: ADMIN_TRAFFIC_BY_RANGE,
      sources: ADMIN_TRAFFIC_SOURCES_BY_RANGE,
      totals: { today: { users: 3842, sessions: 5120 }, "7d": { users: 2840, sessions: 6140 }, "30d": { users: 8420, sessions: 30180 }, quarter: { users: 23400, sessions: 123500 } },
      devices: ADMIN_TRAFFIC_DEVICES,
      averageSessionSeconds: 1122,
    },
    aiQuota: { today: ADMIN_AI_QUOTA_TODAY, "7d": ADMIN_AI_QUOTA_TODAY, "30d": ADMIN_AI_QUOTA_TODAY, quarter: ADMIN_AI_QUOTA_TODAY },
    featureUsage: ADMIN_FEATURE_USAGE,
    activities: ADMIN_ACTIVITIES,
    users: ADMIN_USERS,
  };

  it("uses one page-level heading across the composed admin surface", () => {
    render(<AdminPanelPage analytics={analyticsFixture} />);

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "Tổng quan quản trị" })).toBeTruthy();
  });

  it("switches the traffic range without changing the account fixture", () => {
    render(<AdminPanelPage analytics={analyticsFixture} />);

    expect((screen.getByRole("combobox", { name: "Khoảng thời gian" }) as HTMLSelectElement).value).toBe("today");
    fireEvent.change(screen.getByRole("combobox", { name: "Khoảng thời gian" }), {
      target: { value: "30d" },
    });

    expect(screen.getByRole("img", { name: "Lưu lượng truy cập 30 ngày qua" })).toBeTruthy();
    expect(screen.getByText("Tài khoản hoạt động gần đây")).toBeTruthy();
  });

  it("keeps the recent accounts grid fluid on narrow screens", () => {
    render(<AdminPanelPage analytics={analyticsFixture} />);

    const accountsRegion = screen.getByRole("region", { name: "Tài khoản hoạt động gần đây" });
    const accountsGrid = accountsRegion.querySelector(":scope > div.grid");

    expect(accountsGrid?.className).toContain("grid-cols-1");
  });

  it("keeps the recent-account table and activity feed in the two grid columns for remote data", () => {
    render(<AdminPanelPage analytics={analyticsFixture} remoteRanges />);
    const region = screen.getByRole("region", { name: "Tài khoản hoạt động gần đây" });
    const grid = region.querySelector(":scope > div.grid")!;
    expect(grid.children).toHaveLength(2);
    expect(grid.children[0]?.querySelector("table")).toBeTruthy();
    expect(grid.contains(screen.getByRole("link", { name: /Xem và tìm trong tất cả/ }))).toBe(false);
  });

  it.each(["edit", "delete", "restore"] as const)("retains a confirmed %s when an older range response arrives and refresh fails", async (mutation) => {
    const account: AdminAccount = {
      id: "11111111-1111-4111-8111-111111111111", email: "teacher@example.test",
      fullName: "Tên trước thao tác", school: null, role: "Giáo viên", plan: "free",
      subscriptionStatus: "active", expiresAt: null, accountStatus: "active",
      createdAt: "2026-08-01T08:00:00Z", lastSignInAt: "2026-08-28T08:00:00Z",
      deletionRequestedAt: mutation === "restore" ? "2026-09-01T00:00:00Z" : null,
      purgeAfter: mutation === "restore" ? "2026-09-08T00:00:00Z" : null,
    };
    const confirmed: AdminAccount = {
      ...account, fullName: mutation === "edit" ? "Tên đã lưu" : account.fullName,
      deletionRequestedAt: mutation === "delete" ? "2026-09-01T00:00:00Z" : null,
      purgeAfter: mutation === "delete" ? "2026-09-08T00:00:00Z" : null,
    };
    const analytics = { ...analyticsFixture, users: [{ ...ADMIN_USERS[0]!, id: account.id, account, name: account.fullName, email: account.email }] };
    let finishOld!: (value: Response) => void;
    let finishRefresh!: (value: Response) => void;
    let oldSignal: AbortSignal | undefined;
    let reads = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
      if (String(url).startsWith("/api/admin/summary?")) {
        reads += 1;
        if (reads === 1) {
          oldSignal = options?.signal as AbortSignal;
          return new Promise<Response>(resolve => { finishOld = resolve; });
        }
        return new Promise<Response>(resolve => { finishRefresh = resolve; });
      }
      return new Response(JSON.stringify({ account: confirmed }), { status: 200 });
    });
    render(<AdminPanelPage analytics={analytics} remoteRanges canManagePlatform />);
    fireEvent.change(screen.getByRole("combobox", { name: "Khoảng thời gian" }), { target: { value: "7d" } });
    if (mutation === "edit") {
      fireEvent.click(screen.getByRole("button", { name: `Sửa tài khoản: ${account.fullName}` }));
      fireEvent.change(screen.getByRole("textbox", { name: "Họ và tên" }), { target: { value: confirmed.fullName } });
      fireEvent.click(screen.getByRole("button", { name: "Lưu thông tin" }));
    } else if (mutation === "delete") {
      fireEvent.click(screen.getByRole("button", { name: `Xóa tài khoản: ${account.fullName}` }));
      fireEvent.change(screen.getByRole("textbox", { name: "Nhập email để xác nhận" }), { target: { value: account.email } });
      fireEvent.click(screen.getByRole("button", { name: "Xác nhận xóa vĩnh viễn" }));
    } else {
      fireEvent.click(screen.getByRole("button", { name: `Xem hồ sơ: ${account.fullName}` }));
      fireEvent.click(screen.getByRole("button", { name: "Khôi phục tài khoản" }));
    }
    await waitFor(() => expect(oldSignal?.aborted).toBe(true));
    await waitFor(() => expect(reads).toBe(2));
    await act(async () => { finishOld(new Response(JSON.stringify(analytics), { status: 200 })); });
    expect(screen.getByRole("button", { name: `Xem hồ sơ: ${confirmed.fullName}` })).toBeTruthy();
    await act(async () => { finishRefresh(new Response("{}", { status: 500 })); });
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: `Xem hồ sơ: ${confirmed.fullName}` })).toBeTruthy();
    if (screen.queryByRole("dialog")) fireEvent.click(screen.getByRole("button", { name: "Đóng chi tiết tài khoản" }));
    fireEvent.click(screen.getByRole("button", { name: `Xem hồ sơ: ${confirmed.fullName}` }));
    expect(Boolean(screen.queryByRole("button", { name: "Khôi phục tài khoản" }))).toBe(mutation === "delete");
  });

  it("opens and closes the user drawer through the real page path", () => {
    render(<AdminPanelPage analytics={analyticsFixture} />);

    const trigger = screen.getByRole("button", { name: "Xem hồ sơ: Người dùng mẫu 01" });
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: /chi tiết tài khoản/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Đóng chi tiết tài khoản" }));
    expect(screen.queryByRole("dialog", { name: /chi tiết tài khoản/i })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("opens the full account-management drawer from the overview account list", () => {
    const account: AdminAccount = {
      id: "11111111-1111-4111-8111-111111111111",
      email: "teacher@example.test",
      fullName: "Cô Giáo Viên",
      school: "THCS Nguyễn Du",
      role: "Giáo viên",
      plan: "free",
      subscriptionStatus: "active",
      expiresAt: null,
      accountStatus: "active",
      createdAt: "2026-08-01T08:00:00Z",
      lastSignInAt: "2026-08-28T08:00:00Z",
      deletionRequestedAt: null,
      purgeAfter: null,
    };
    const analytics = { ...analyticsFixture, users: [{ ...ADMIN_USERS[0]!, account, name: account.fullName, email: account.email }] };
    render(<AdminPanelPage analytics={analytics} canManagePlatform />);

    expect(screen.getByRole("button", { name: "Sửa tài khoản: Cô Giáo Viên" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Xóa tài khoản: Cô Giáo Viên" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Xem hồ sơ: Cô Giáo Viên" }));

    expect(screen.getByText("Gói đang sử dụng")).toBeTruthy();
    expect(screen.getByText("Sửa gói / gia hạn")).toBeTruthy();
    expect(screen.getByText("Vùng nguy hiểm")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sửa thông tin" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Khóa đăng nhập" })).toBeTruthy();
  });

  it("keeps overview account details read-only for a reviewer", () => {
    render(<AdminPanelPage analytics={analyticsFixture} />);

    const user = analyticsFixture.users[0]!;
    expect(screen.queryByRole("button", { name: `Sửa tài khoản: ${user.name}` })).toBeNull();
    expect(screen.queryByRole("button", { name: `Xóa tài khoản: ${user.name}` })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: `Xem hồ sơ: ${user.name}` }));
    expect(screen.queryByRole("button", { name: "Sửa thông tin" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Khóa đăng nhập" })).toBeNull();
  });

  it("creates a downloadable report from the current range", () => {
    render(<AdminPanelPage analytics={analyticsFixture} />);
    fireEvent.click(screen.getByRole("button", { name: "Xuất báo cáo" }));
    expect(screen.getByRole("status", { name: "Trạng thái báo cáo" }).textContent).toMatch(/sẵn sàng/);
  });

  it("makes insight detail navigation keyboard-visible", () => {
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    render(<AdminPanelPage analytics={analyticsFixture} />);

    const insightButton = screen.getAllByRole("button", { name: "Xem chi tiết" })[0];
    expect(insightButton).toBeTruthy();
    fireEvent.click(insightButton!);

    const target = screen.getByRole("heading", { name: "Lưu lượng truy cập" });
    expect(scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(target);
  });
});
