// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard", useRouter: () => ({ prefetch: vi.fn() }) }));
vi.mock("next/image", () => ({ default: ({ priority: _priority, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) => React.createElement("img", props) }));

import { Sidebar } from "../components/sidebar.js";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Sidebar billing card", () => {
  it("adds the Store immediately before Settings as an ordinary authenticated link with an accessible new badge", () => {
    render(<QueryClientProvider client={new QueryClient()}><Sidebar demoMode /></QueryClientProvider>);

    const store = screen.getByRole("link", { name: "Kho tiện ích & dịch vụ Mới" });
    expect(store.getAttribute("href")).toBe("/store");
    expect(within(store).getByText("MỚI")).toBeTruthy();
    expect(store.compareDocumentPosition(screen.getByRole("link", { name: "Cài đặt" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("puts Việc cần làm right after Thời khoá biểu", () => {
    render(<QueryClientProvider client={new QueryClient()}><Sidebar /></QueryClientProvider>);

    const todos = screen.getByRole("link", { name: "Việc cần làm Mới" });
    expect(todos.getAttribute("href")).toBe("/viec-can-lam");
    const timetable = screen.getByRole("link", { name: "Thời khoá biểu" });
    expect(timetable.closest("li")?.nextElementSibling?.contains(todos)).toBe(true);
  });

  it("shows the authenticated package expiry instead of a hard-coded lesson usage line", () => {
    render(<QueryClientProvider client={new QueryClient()}><Sidebar subscriptionPlan="PRO" subscriptionHasAccess subscriptionExpiresAt="2026-09-29T00:00:00.000Z" referralCode="1GV-ABC123" /></QueryClientProvider>);

    expect(screen.getByText("Gói Pro")).toBeTruthy();
    expect(screen.getByText("Ngày hết hạn gói Pro: 29/09/2026")).toBeTruthy();
    expect(screen.queryByText(/Đã dùng/u)).toBeNull();
    expect(screen.getByRole("link", { name: "Quản lý" }).getAttribute("href")).toBe("/settings#license");
  });

  it("shows the referral code and copies it from the invite action", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<QueryClientProvider client={new QueryClient()}><Sidebar subscriptionPlan="PRO" subscriptionHasAccess subscriptionExpiresAt="2026-09-29T00:00:00.000Z" referralCode="1GV-ABC123" /></QueryClientProvider>);

    // Thu gọn mặc định để không chiếm chỗ của menu.
    // localStorage của jsdom ở môi trường test không dùng được; thay bằng bản trong bộ nhớ.
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } });
    const toggle = screen.getByRole("button", { name: "Mời bạn, nhận 1 tháng Pro" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("1GV-ABC123")).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(stored.get("sd-sidebar-referral-open")).toBe("1");
    expect(screen.getByText("Giới thiệu 1giaovien nhận ngay thêm 1 tháng sử dụng gói Pro miễn phí")).toBeTruthy();
    expect(screen.getByText("1GV-ABC123")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mời ngay" }));
    expect(writeText).toHaveBeenCalledWith("1GV-ABC123");
    expect((await screen.findByRole("status")).textContent).toContain("Đã sao chép mã mời");
  });

  it("does not fall back to a paid plan label when the account has no access", () => {
    render(<QueryClientProvider client={new QueryClient()}><Sidebar subscriptionPlan="free" subscriptionHasAccess={false} /></QueryClientProvider>);

    expect(screen.getByText("Gói Chưa kích hoạt")).toBeTruthy();
    expect(screen.getByText("Chưa kích hoạt gói")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Kích hoạt" }).getAttribute("href")).toBe("/pricing");
  });
});
