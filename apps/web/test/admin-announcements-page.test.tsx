// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import {
  AdminAnnouncementsPage,
  announcementStateLabel,
  errorLabel,
  fromLocalInput,
  toLocalInput,
} from "../components/admin/admin-announcements-page.js";
import type { AdminAnnouncement } from "../lib/announcements/announcement-service.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const published: AdminAnnouncement = {
  id: "22222222-2222-4222-8222-222222222222",
  title: "Bảo trì hệ thống",
  body: "Hệ thống bảo trì tối thứ Bảy.",
  level: "warning",
  linkUrl: "/settings",
  linkLabel: "Xem chi tiết",
  pinned: true,
  status: "published",
  publishAt: "2026-09-01T00:00:00.000Z",
  expiresAt: null,
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
  live: true,
};

const initial = { items: [published], page: 1, pageSize: 50, total: 1 };

describe("chuyển đổi mốc thời gian", () => {
  it("đi và về giữa ISO với ô datetime-local", () => {
    const local = toLocalInput("2026-09-01T00:00:00.000Z");
    expect(local).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u);
    expect(fromLocalInput(local)).toBe("2026-09-01T00:00:00.000Z");
    expect(toLocalInput(null)).toBe("");
    expect(fromLocalInput("")).toBeNull();
  });
});

describe("announcementStateLabel", () => {
  const now = Date.parse("2026-09-07T00:00:00.000Z");
  it("nói rõ thông báo đang ở đâu trong vòng đời", () => {
    expect(announcementStateLabel({ ...published, status: "draft" }, now)).toBe("Chưa đăng");
    expect(announcementStateLabel({ ...published, status: "archived" }, now)).toBe("Đã gỡ khỏi chuông");
    expect(announcementStateLabel(published, now)).toBe("Đang hiển thị");
    expect(announcementStateLabel({ ...published, publishAt: "2026-09-20T00:00:00.000Z" }, now)).toContain("Chờ tới");
    expect(announcementStateLabel({ ...published, expiresAt: "2026-09-05T00:00:00.000Z" }, now)).toBe("Đã hết hạn");
  });
});

describe("Trang Thông báo của Admin", () => {
  it("liệt kê thông báo đã đăng kèm trạng thái", () => {
    render(<AdminAnnouncementsPage initial={initial} />);
    expect(screen.getByRole("heading", { name: "Thông báo", level: 1 })).toBeTruthy();
    expect(screen.getByText("Bảo trì hệ thống")).toBeTruthy();
    // "Đã đăng" cũng là một lựa chọn trong bộ lọc, nên nhãn trên thẻ là mục thứ hai.
    expect(screen.getAllByText("Đã đăng").length).toBeGreaterThan(1);
    // "Đang hiển thị" xuất hiện cả ở thẻ thống kê lẫn nhãn vòng đời của mục.
    expect(screen.getAllByText("Đang hiển thị").length).toBeGreaterThan(1);
  });

  it("đăng thông báo mới cho mọi người", async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? new Response(JSON.stringify({ announcement: published }), { status: 201 })
        : new Response(JSON.stringify(initial), { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    render(<AdminAnnouncementsPage initial={initial} />);

    fireEvent.change(screen.getByLabelText(/Tiêu đề/u), { target: { value: "Nghỉ lễ 2/9" } });
    fireEvent.change(screen.getByLabelText(/Nội dung/u), { target: { value: "Hệ thống vẫn chạy bình thường." } });
    fireEvent.click(screen.getByRole("button", { name: /Đăng ngay cho mọi người/u }));

    await waitFor(() => expect(fetcher).toHaveBeenCalledWith("/api/admin/announcements", expect.objectContaining({ method: "POST" })));
    const body = JSON.parse((fetcher.mock.calls[0]?.[1] as RequestInit).body as string) as Record<string, unknown>;
    expect(body).toMatchObject({ title: "Nghỉ lễ 2/9", body: "Hệ thống vẫn chạy bình thường.", status: "published", level: "info", pinned: false });
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Đã đăng. Giáo viên sẽ thấy thông báo trên chuông.");
  });

  it("chặn gửi khi thiếu tiêu đề hoặc nội dung", () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    render(<AdminAnnouncementsPage initial={initial} />);

    fireEvent.click(screen.getByRole("button", { name: /Đăng ngay cho mọi người/u }));
    expect(fetcher).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Tiêu đề và nội dung không được để trống.");
  });

  it("gỡ thông báo khỏi chuông bằng một lần bấm", async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "PATCH"
        ? new Response(JSON.stringify({ announcement: { ...published, status: "archived", live: false } }), { status: 200 })
        : new Response(JSON.stringify({ ...initial, items: [{ ...published, status: "archived", live: false }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    render(<AdminAnnouncementsPage initial={initial} />);

    fireEvent.click(screen.getByRole("button", { name: /Gỡ khỏi chuông/u }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith(`/api/admin/announcements/${published.id}`, expect.objectContaining({ method: "PATCH" })));
    expect(JSON.parse((fetcher.mock.calls[0]?.[1] as RequestInit).body as string)).toEqual({ status: "archived" });
  });

  it("hỏi lại trong trang trước khi xoá vĩnh viễn", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ id: published.id }), { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    render(<AdminAnnouncementsPage initial={initial} />);

    fireEvent.click(screen.getByRole("button", { name: /^Xoá$/u }));
    expect(screen.getByText("Xoá vĩnh viễn?")).toBeTruthy();
    expect(fetcher).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /^Xoá$/u }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith(`/api/admin/announcements/${published.id}`, { method: "DELETE" }));
  });
});

describe("errorLabel", () => {
  it("gọi tên đúng từng lỗi, kể cả khi bản triển khai chưa có route", () => {
    expect(errorLabel("invalid_input")).toContain("chưa hợp lệ");
    expect(errorLabel("forbidden")).toContain("không có quyền");
    // 404 không kèm mã JSON = route chưa tồn tại trên máy chủ, không phải lỗi nhập liệu.
    expect(errorLabel(undefined, 404)).toContain("bản triển khai đang chạy cũ hơn");
    expect(errorLabel(undefined, 503)).toContain("Máy chủ đang lỗi");
    expect(errorLabel(undefined)).toBe("Không thực hiện được. Vui lòng thử lại.");
  });
});
