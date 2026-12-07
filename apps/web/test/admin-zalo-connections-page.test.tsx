// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import {
  AdminZaloConnectionsPage,
  formatLastDigest,
  unlinkErrorLabel,
} from "../components/admin/admin-zalo-connections-page.js";
import type { AdminZaloConnection } from "../lib/admin/zalo-connections-service.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const USER_ID = "11111111-1111-4111-8111-111111111111";

const connection: AdminZaloConnection = {
  ownerUserId: USER_ID,
  email: "teacher@example.test",
  chatIdMasked: "12345678…",
  linkedAt: "2026-09-09T02:00:00.000Z",
  digestEnabled: true,
  digestSendAt: "06:00",
  lastDigestSentOn: null,
};

describe("formatLastDigest", () => {
  it("nói rõ khi chưa gửi lần nào, và giữ nguyên ngày đã gửi", () => {
    expect(formatLastDigest(null)).toBe("Chưa gửi lần nào");
    // `date` thuần không được lùi một ngày vì múi giờ của máy admin.
    expect(formatLastDigest("2026-09-10")).toBe("10/09/2026");
  });
});

describe("unlinkErrorLabel", () => {
  it("phân biệt được kết nối đã biến mất với lỗi máy chủ", () => {
    expect(unlinkErrorLabel("not_found")).toContain("không còn kết nối");
    expect(unlinkErrorLabel("invalid_input")).toContain("không hợp lệ");
    expect(unlinkErrorLabel(undefined, 500)).toContain("Máy chủ đang lỗi");
  });
});

describe("Trang Kết nối Zalo của Admin", () => {
  it("hiện trạng thái rỗng khi chưa có ai kết nối", () => {
    render(<AdminZaloConnectionsPage initial={[]} />);

    expect(screen.getByRole("heading", { name: "Kết nối Zalo", level: 1 })).toBeTruthy();
    expect(screen.getByText("Chưa có tài khoản nào kết nối Zalo.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("liệt kê kết nối kèm tổng số, và chỉ hiện chat_id đã che", () => {
    render(<AdminZaloConnectionsPage initial={[connection]} />);

    expect(screen.getByText("teacher@example.test")).toBeTruthy();
    expect(screen.getByText("12345678…")).toBeTruthy();
    expect(screen.getByText("1 tài khoản")).toBeTruthy();
    expect(screen.getByText("Bật · 06:00")).toBeTruthy();
    expect(screen.getByText("Chưa gửi lần nào")).toBeTruthy();
  });

  it("không gọi API cho tới khi quản trị viên xác nhận", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminZaloConnectionsPage initial={[connection]} />);

    fireEvent.click(screen.getByRole("button", { name: /Ngắt kết nối/u }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Ngắt$/u })).toBeTruthy();
  });

  it("xác nhận xong thì gọi đúng DELETE và bỏ hàng khỏi bảng", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminZaloConnectionsPage initial={[connection]} />);

    fireEvent.click(screen.getByRole("button", { name: /Ngắt kết nối/u }));
    fireEvent.click(screen.getByRole("button", { name: /^Ngắt$/u }));

    await waitFor(() => expect(screen.queryByText("teacher@example.test")).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith(`/api/admin/zalo-connections/${USER_ID}`, { method: "DELETE" });
    expect(screen.getByText("Chưa có tài khoản nào kết nối Zalo.")).toBeTruthy();
  });

  it("API lỗi thì hiện lỗi và GIỮ NGUYÊN hàng trong bảng", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: "internal_error" }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminZaloConnectionsPage initial={[connection]} />);

    fireEvent.click(screen.getByRole("button", { name: /Ngắt kết nối/u }));
    fireEvent.click(screen.getByRole("button", { name: /^Ngắt$/u }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Máy chủ đang lỗi"));
    expect(screen.getByText("teacher@example.test")).toBeTruthy();
  });
});
