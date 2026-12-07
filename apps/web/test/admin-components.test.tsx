// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import React from "react";
import { AdminRail } from "../components/admin/admin-rail.js";
import { AdminKpiRow } from "../components/admin/admin-kpi-row.js";
import { AdminBehaviorFunnel } from "../components/admin/admin-behavior-funnel.js";
import { AdminFeatureUsage } from "../components/admin/admin-feature-usage.js";
import { AdminTrafficChart } from "../components/admin/admin-traffic-chart.js";
import { AdminAiQuota } from "../components/admin/admin-ai-quota.js";
import { AdminUsersTable } from "../components/admin/admin-users-table.js";
import { AdminUserDrawer } from "../components/admin/admin-user-drawer.js";
import { ADMIN_AI_QUOTA_TODAY, ADMIN_FEATURE_USAGE, ADMIN_FUNNEL, ADMIN_KPIS, ADMIN_TRAFFIC_BY_RANGE, ADMIN_USERS } from "../lib/admin/mock-data.js";

afterEach(cleanup);

describe("Admin Console shell", () => {
  it("keeps the admin rail separate from teacher navigation", () => {
    render(<AdminRail />);
    expect(screen.getByText("Admin Console")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tổng quan" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Khuyến mãi & mã kích hoạt" }).getAttribute("href")).toBe("/admin/promotion-preview");
    for (const label of ["Tài khoản", "Traffic & hiệu suất", "Nội dung & SGK", "Nhật ký hệ thống"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.queryByText("Sắp có")).toBeNull();
    expect(screen.getByRole("link", { name: "Tài khoản" }).getAttribute("href")).toBe("/admin/accounts");
    expect(screen.getByRole("link", { name: "Traffic & hiệu suất" }).getAttribute("href")).toBe("/admin/traffic");
    expect(screen.queryByRole("link", { name: "Quota AI" })).toBeNull();
    expect(screen.getByRole("link", { name: "Nội dung & SGK" }).getAttribute("href")).toBe("/admin/content");
    expect(screen.getByRole("link", { name: "Nhật ký hệ thống" }).getAttribute("href")).toBe("/admin/activity");
    expect(screen.getByRole("link", { name: "Kho tiện ích & dịch vụ" }).getAttribute("href")).toBe("/admin/store");
    for (const link of screen.getAllByRole("link")) {
      expect(link.getAttribute("data-prefetch-disabled")).toBe("true");
    }
  });

  it("exposes a compact horizontal navigation on narrow screens", () => {
    render(<AdminRail />);
    const navigation = screen.getByRole("navigation", { name: "Admin Console" });
    const list = within(navigation).getByRole("list");

    expect(navigation.className).toContain("overflow-x-auto");
    expect(list.className).toContain("min-w-max");
    expect(screen.getByRole("link", { name: "Tổng quan" }).className).toContain("whitespace-nowrap");
    expect(screen.getByRole("link", { name: "Kho tiện ích & dịch vụ" }).className).toContain("whitespace-nowrap");
  });

  it("renders the four KPI labels and values", () => {
    render(<AdminKpiRow kpis={ADMIN_KPIS} />);
    for (const kpi of ADMIN_KPIS) {
      expect(screen.getByText(kpi.label)).toBeTruthy();
      expect(screen.getByText(kpi.value)).toBeTruthy();
    }
  });

  it("renders an accessible traffic summary and all four behavior steps", () => {
    render(<AdminTrafficChart range="7d" points={ADMIN_TRAFFIC_BY_RANGE["7d"]} />);
    expect(screen.getByRole("img", { name: /lưu lượng truy cập/i })).toBeTruthy();
    expect(screen.getByText(/Cao nhất/i)).toBeTruthy();

    render(<AdminBehaviorFunnel steps={ADMIN_FUNNEL} />);
    expect(screen.getByText("Đăng nhập")).toBeTruthy();
    expect(screen.getByText("Xuất file")).toBeTruthy();
  });

  it("reveals session and user values when a traffic point is hovered", () => {
    render(<AdminTrafficChart range="today" points={[
      { label: "12:00", users: 240, sessions: 360 },
      { label: "14:00", users: 280, sessions: 420 },
    ]} />);

    const point = screen.getByRole("button", { name: /14:00/i });
    fireEvent.mouseEnter(point);

    expect(screen.getByRole("tooltip").textContent).toMatch(/420 phiên/);
    expect(screen.getByRole("tooltip").textContent).toMatch(/280 người dùng/);
  });

  it("renders daily AI quota by provider and user", () => {
    render(<AdminAiQuota snapshot={ADMIN_AI_QUOTA_TODAY} />);

    expect(screen.getByRole("heading", { name: "Quota AI hôm nay" })).toBeTruthy();
    expect(screen.getAllByText("9router").length).toBeGreaterThan(0);
    expect(screen.getAllByText("DeepSeek").length).toBeGreaterThan(0);
    expect(screen.getByText("Người dùng mẫu 01")).toBeTruthy();
    expect(screen.getByText(/token đã dùng/i)).toBeTruthy();

    const table = screen.getByRole("table", { name: "Mức dùng token của người dùng" });
    expect(table.className).not.toContain("min-w-[370px]");
    expect(table.querySelector("tbody")?.className).toContain("block");
  });

  it("renders ranked product features with usage shares", () => {
    const featureUsage = render(<AdminFeatureUsage features={ADMIN_FEATURE_USAGE} />);
    expect(within(featureUsage.container).getByText("Tạo giáo án")).toBeTruthy();
    expect(within(featureUsage.container).getAllByText(/%/).length).toBeGreaterThan(0);
  });
});

describe("Admin account operations", () => {
  it("renders account filters controlled by the page orchestration", () => {
    render(
      <AdminUsersTable
        users={ADMIN_USERS}
        onSelect={vi.fn()}
        query="Minh"
        status="active"
        plan="Pro"
        onQueryChange={vi.fn()}
        onStatusChange={vi.fn()}
        onPlanChange={vi.fn()}
      />,
    );

    expect((screen.getByRole("searchbox", { name: "Tìm tài khoản" }) as HTMLInputElement).value).toBe("Minh");
    expect(screen.getByText("Người dùng mẫu 01")).toBeTruthy();
    expect(screen.queryByText("Người dùng mẫu 02")).toBeNull();
  });

  it("turns account rows into readable stacked cards on narrow screens", () => {
    const onManage = vi.fn();
    const onAddAccount = vi.fn();
    render(<AdminUsersTable users={ADMIN_USERS} onSelect={vi.fn()} onManage={onManage} onAddAccount={onAddAccount} />);
    const table = screen.getByRole("table");

    expect(table.className).not.toContain("min-w-[720px]");
    expect(table.querySelector("thead")?.className).toContain("hidden");
    expect(table.querySelector("tbody")?.className).toContain("block");
    expect(table.querySelector("tbody")?.getAttribute("data-mobile-account-list")).toBe("true");
    expect(table.querySelector("[data-mobile-account-action]")).toBeTruthy();
    expect(table.querySelector("[data-mobile-account-action]")?.textContent).toContain("Xem chi tiết");
    const mobileToolbar = document.querySelector("[data-mobile-account-toolbar]");
    expect(mobileToolbar?.textContent).toContain("Tạo tài khoản");
    expect(table.querySelector("[data-mobile-account-edit]")).toBeTruthy();
    expect(table.querySelector("[data-mobile-account-delete]")).toBeTruthy();
    const roleMeta = table.querySelector("[data-mobile-account-meta='role'] > span");
    expect(roleMeta?.className).toContain("grid-cols");

    fireEvent.click(screen.getByRole("button", { name: "Sửa tài khoản: Người dùng mẫu 01" }));
    expect(onManage).toHaveBeenCalledWith(expect.objectContaining({ id: "u-minh-anh" }), "edit");
    fireEvent.click(mobileToolbar?.querySelector("button")!);
    expect(onAddAccount).toHaveBeenCalledOnce();
  });

  it("filters account rows and opens a read-only detail drawer", async () => {
    const onSelect = vi.fn();
    render(<AdminUsersTable users={ADMIN_USERS} onSelect={onSelect} />);

    fireEvent.change(screen.getByRole("searchbox", { name: "Tìm tài khoản" }), { target: { value: "Minh" } });
    expect(screen.getByText("Người dùng mẫu 01")).toBeTruthy();
    expect(screen.queryByText("Thầy Quốc Bảo")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Xem hồ sơ: Người dùng mẫu 01" }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "u-minh-anh" }));
  });

  it("closes the selected user drawer with Escape and exposes no mutation controls", () => {
    const onClose = vi.fn();
    render(<AdminUserDrawer user={ADMIN_USERS[0] ?? null} onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: /chi tiết tài khoản/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /đổi vai trò|tạm dừng|xóa|đổi mật khẩu/i })).toBeNull();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps keyboard focus inside the read-only drawer", () => {
    render(<AdminUserDrawer user={ADMIN_USERS[0] ?? null} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog");
    fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Đóng chi tiết tài khoản" }));
  });

  it("shows a resettable empty state when filters remove every account", () => {
    render(<AdminUsersTable users={ADMIN_USERS} onSelect={vi.fn()} />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Tìm tài khoản" }), { target: { value: "zzz" } });
    expect(screen.getByText("Không có tài khoản phù hợp")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Xóa bộ lọc" })).toBeTruthy();
  });
});
