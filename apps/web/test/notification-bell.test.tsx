// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { announcementTimeLabel, NotificationBell, unreadBadgeLabel } from "../components/notification-bell.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const feed = {
  items: [
    {
      id: "22222222-2222-4222-8222-222222222222",
      title: "Bảo trì hệ thống",
      body: "Hệ thống bảo trì tối thứ Bảy.",
      level: "warning" as const,
      linkUrl: "/settings",
      linkLabel: "Xem chi tiết",
      pinned: true,
      publishedAt: "2026-09-01T00:00:00.000Z",
      read: false,
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      title: "Đã có Phiếu học tập",
      body: "Vào Toolkit để dùng thử.",
      level: "success" as const,
      linkUrl: null,
      linkLabel: null,
      pinned: false,
      publishedAt: "2026-08-20T00:00:00.000Z",
      read: true,
    },
  ],
  unreadCount: 1,
};

describe("unreadBadgeLabel", () => {
  it("giấu badge khi không còn gì chưa đọc và rút gọn khi quá nhiều", () => {
    expect(unreadBadgeLabel(0)).toBe("");
    expect(unreadBadgeLabel(3)).toBe("3");
    expect(unreadBadgeLabel(42)).toBe("9+");
  });
});

describe("announcementTimeLabel", () => {
  it("đọc theo mốc tương đối khi còn mới và theo ngày khi đã cũ", () => {
    const now = Date.parse("2026-09-07T10:00:00.000Z");
    expect(announcementTimeLabel("2026-09-07T09:59:30.000Z", now)).toBe("Vừa xong");
    expect(announcementTimeLabel("2026-09-07T07:00:00.000Z", now)).toContain("3");
    expect(announcementTimeLabel("2026-06-01T00:00:00.000Z", now)).toMatch(/2026/u);
  });
});

describe("NotificationBell", () => {
  it("hiện số chưa đọc rồi liệt kê thông báo khi mở", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(feed), { status: 200 })));
    render(<NotificationBell />);

    const bell = await screen.findByRole("button", { name: "Thông báo (1 chưa đọc)" });
    expect(bell.textContent).toContain("1");

    fireEvent.click(bell);
    expect(await screen.findByText("Bảo trì hệ thống")).toBeTruthy();
    expect(screen.getByText("Đã có Phiếu học tập")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Xem chi tiết" }).getAttribute("href")).toBe("/settings");
  });

  it("ghi đã đọc và tắt badge khi bấm đánh dấu", async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? new Response(JSON.stringify({ readCount: 1 }), { status: 200 })
        : new Response(JSON.stringify(feed), { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    render(<NotificationBell />);

    fireEvent.click(await screen.findByRole("button", { name: "Thông báo (1 chưa đọc)" }));
    fireEvent.click(await screen.findByRole("button", { name: /Đánh dấu đã đọc/u }));

    await waitFor(() => {
      expect(fetcher).toHaveBeenCalledWith("/api/notifications/read", expect.objectContaining({ method: "POST" }));
    });
    expect(await screen.findByRole("button", { name: "Thông báo" })).toBeTruthy();
  });

  it("giữ im lặng khi phiên chưa đăng nhập thay vì báo lỗi", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    render(<NotificationBell />);

    fireEvent.click(await screen.findByRole("button", { name: "Thông báo" }));
    expect(await screen.findByText("Chưa có thông báo nào.")).toBeTruthy();
  });

  it("không gọi API ở chế độ demo", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    render(<NotificationBell enabled={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Thông báo" }));
    expect(fetcher).not.toHaveBeenCalled();
    expect(await screen.findByText("Chưa có thông báo nào.")).toBeTruthy();
  });
});
