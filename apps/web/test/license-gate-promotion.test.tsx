// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

vi.mock("next/link", () => ({ default: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => <a {...props}>{children}</a> }));

import { LicenseGateModal } from "../components/auth/license-gate-modal.js";

const base = {
  revision: 2,
  enabled: true,
  name: "Ưu đãi tháng 9",
  startDate: "2026-09-10",
  endDate: "2026-09-30",
  headline: "MIỄN PHÍ MÃ KÍCH HOẠT",
  description: "Dùng thử có hạn toàn bộ công cụ.",
  primaryCta: "Nhận mã kích hoạt miễn phí",
  primaryCtaUrl: "https://example.com/free",
  communityCta: "Cộng đồng Zalo",
  communityCtaUrl: "https://example.com/zalo",
  facebookCta: "Nhóm Facebook",
  facebookCtaUrl: "https://example.com/facebook",
  adminCta: "Liên hệ Admin qua Zalo",
  adminCtaUrl: "https://example.com/admin",
  contactCtaEnabled: true,
  contactCtaHeading: "CHƯA CÓ MÃ? LIÊN HỆ VỚI CHÚNG TÔI",
  timezone: "Asia/Ho_Chi_Minh",
  updatedAt: null,
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ promotion: { ...base, stage: "live" } }) }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("LicenseGateModal activation promotion", () => {
  it("renders a live campaign CTA and hides pricing", async () => {
    render(<LicenseGateModal userEmail="teacher@example.com" onActivated={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("MIỄN PHÍ MÃ KÍCH HOẠT")).toBeTruthy());
    expect(screen.getByRole("status", { name: "Trạng thái chương trình: Đang diễn ra" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Nhận mã kích hoạt miễn phí" }).getAttribute("href")).toBe("https://example.com/free");
    expect(screen.queryByText("Nội dung này đang lấy từ cấu hình Admin — giáo viên sẽ thấy đúng bản copy đã duyệt.")).toBeNull();
    expect(screen.queryByRole("link", { name: "Mua gói cước" })).toBeNull();
  });

  it("keeps pricing and independent contact links after the campaign ends", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ promotion: { ...base, stage: "ended" } }) }));
    render(<LicenseGateModal userEmail="teacher@example.com" onActivated={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("status", { name: "Trạng thái chương trình: Đã kết thúc" })).toBeTruthy());
    expect(screen.getByRole("link", { name: "Mua gói cước" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cộng đồng Zalo" }).getAttribute("href")).toBe("https://example.com/zalo");
    expect(screen.getByRole("link", { name: "Nhóm Facebook" }).getAttribute("href")).toBe("https://example.com/facebook");
    expect(screen.getByRole("link", { name: "Liên hệ Admin qua Zalo" }).getAttribute("href")).toBe("https://example.com/admin");
  });
});
