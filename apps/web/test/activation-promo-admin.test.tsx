// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ActivationPromoAdmin } from "../components/admin/activation-promo-admin.js";

const promotion = {
  revision: 1,
  enabled: false,
  stage: "disabled",
  name: "Ưu đãi tháng 9",
  startDate: "2026-09-10",
  endDate: "2026-09-30",
  headline: "MIỄN PHÍ MÃ KÍCH HOẠT",
  description: "Dùng thử có hạn.",
  primaryCta: "Nhận mã",
  primaryCtaUrl: "https://example.com/free",
  communityCta: "Cộng đồng Zalo",
  communityCtaUrl: "https://example.com/zalo",
  facebookCta: "Nhóm Facebook",
  facebookCtaUrl: "https://example.com/facebook",
  adminCta: "Liên hệ Admin",
  adminCtaUrl: "https://example.com/admin",
  contactCtaEnabled: true,
  contactCtaHeading: "Liên hệ với chúng tôi",
  timezone: "Asia/Ho_Chi_Minh",
  updatedAt: null,
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ promotion }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ promotion: { ...promotion, revision: 2, name: "Ưu đãi đã lưu" } }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ promotion: { ...promotion, revision: 3, name: "Ưu đãi lần hai" } }) }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ActivationPromoAdmin", () => {
  it("loads the persisted draft, saves edits through the admin API, and reports success", async () => {
    render(<ActivationPromoAdmin />);
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Tên chương trình" }) as HTMLInputElement).value).toBe("Ưu đãi tháng 9"));
    fireEvent.change(screen.getByRole("textbox", { name: "Tên chương trình" }), { target: { value: "Ưu đãi đã lưu" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu cấu hình" }));
    await waitFor(() => expect(screen.getByText("Đã lưu cấu hình")).toBeTruthy());
    fireEvent.change(screen.getByRole("textbox", { name: "Tên chương trình" }), { target: { value: "Ưu đãi lần hai" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu cấu hình" }));
    await waitFor(() => expect(screen.getByText("Đã lưu cấu hình")).toBeTruthy());
    expect(fetch).toHaveBeenCalledWith("/api/admin/activation-promotion", expect.objectContaining({ method: "PUT" }));
    const putBodies = (fetch as ReturnType<typeof vi.fn>).mock.calls
      .filter(([url, init]) => url === "/api/admin/activation-promotion" && (init as RequestInit)?.method === "PUT")
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as { revision: number });
    expect(putBodies.map((body) => body.revision)).toEqual([1, 2]);
  });

  it("renders a recoverable API error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({ error: "unavailable" }) }));
    render(<ActivationPromoAdmin />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/không tải được cấu hình/i));
  });

  it("renders reusable code management under the Khuyến mãi & mã kích hoạt page", async () => {
    render(<ActivationPromoAdmin promotionCodes={[{
      id: "code-1",
      codeHash: "a".repeat(64),
      codeLabel: "Mã ••••aaaaaaaa",
      code: null,
      maxRedemptions: null,
      name: "Tặng Pro tháng 9",
      plan: "pro",
      durationDays: 30,
      status: "active",
      startsAt: "2026-09-01T00:00:00.000Z",
      expiresAt: null,
      createdAt: "2026-09-01T00:00:00.000Z",
      createdBy: "admin-1",
      redeemedCount: 4,
    }]} canManagePromotionCodes />);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Mã khuyến mại dùng nhiều tài khoản" })).toBeTruthy());
    expect(screen.getByText("Tặng Pro tháng 9")).toBeTruthy();
  });
});
