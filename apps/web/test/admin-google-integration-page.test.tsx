// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next/navigation", () => ({ usePathname: () => "/admin/acquisition/settings", useRouter: () => ({ push: vi.fn() }) }));

import { AdminGoogleIntegrationPage } from "../components/admin/admin-google-integration-page.js";
import { CUSTOM_CODE_MAX_LENGTH } from "../lib/analytics/google-config-rules.js";
import type { GoogleIntegrationView } from "../lib/admin/google-integration-service.js";

const EMPTY: GoogleIntegrationView = {
  measurementId: null, siteVerification: null, gtmContainerId: null, facebookPixelId: null,
  customCodeTop: null, customCodeBottom: null, source: "none", updatedAt: null,
};

beforeEach(() => { vi.restoreAllMocks(); });
afterEach(() => { cleanup(); });

it("lưu thành công thì gửi đúng payload và báo đã lưu", async () => {
  const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ settings: { ...EMPTY, measurementId: "G-NEW99999", source: "database" } }), { status: 200 }));
  render(<AdminGoogleIntegrationPage initial={EMPTY} />);
  fireEvent.change(screen.getByLabelText("Mã Google Analytics"), { target: { value: "G-NEW99999" } });
  fireEvent.click(screen.getByRole("button", { name: "Lưu cấu hình" }));
  await waitFor(() => expect(screen.getByText(/Đã lưu/)).toBeTruthy());
  const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("/api/admin/google-integration");
  expect(init.method).toBe("PATCH");
  expect(JSON.parse(init.body as string)).toEqual({
    measurementId: "G-NEW99999",
    siteVerification: "",
    gtmContainerId: "",
    facebookPixelId: "",
    customCodeTop: "",
    customCodeBottom: "",
  });
});

it("điền sẵn cả bốn mã theo dõi và gửi kèm khi lưu", async () => {
  const initial: GoogleIntegrationView = {
    ...EMPTY, measurementId: "G-OLD11111", siteVerification: "verify-old",
    gtmContainerId: "GTM-OLD1234", facebookPixelId: "123456789012345", source: "database",
  };
  const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ settings: initial }), { status: 200 }));
  render(<AdminGoogleIntegrationPage initial={initial} />);
  expect((screen.getByLabelText("Mã Google Analytics") as HTMLInputElement).value).toBe("G-OLD11111");
  expect((screen.getByLabelText("Thẻ xác minh Search Console") as HTMLInputElement).value).toBe("verify-old");
  expect((screen.getByLabelText("Mã Google Tag Manager") as HTMLInputElement).value).toBe("GTM-OLD1234");
  expect((screen.getByLabelText("Mã Facebook Pixel") as HTMLInputElement).value).toBe("123456789012345");

  fireEvent.click(screen.getByRole("button", { name: "Lưu cấu hình" }));
  await waitFor(() => expect(screen.getByText(/Đã lưu/)).toBeTruthy());
  const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  const body = JSON.parse(init.body as string) as { gtmContainerId: string; facebookPixelId: string };
  expect(body.gtmContainerId).toBe("GTM-OLD1234");
  expect(body.facebookPixelId).toBe("123456789012345");
});

/**
 * Ô mã tuỳ ý phải điền sẵn giá trị cũ và gửi lại nguyên vẹn. Khác hẳn ô khoá
 * riêng tư ngày trước (luôn bắt đầu rỗng): ở đây không có bí mật nào để giấu,
 * và bắt người vận hành dán lại cả đoạn mã mỗi lần sửa một ô khác là vô lý.
 */
it("ô mã tuỳ ý điền sẵn giá trị cũ và gửi lại nguyên vẹn", async () => {
  const top = "<script>if(1<2){window.x='a&b';}</script>";
  const initial: GoogleIntegrationView = { ...EMPTY, customCodeTop: top, source: "database" };
  const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ settings: initial }), { status: 200 }));
  render(<AdminGoogleIntegrationPage initial={initial} />);
  expect((screen.getByLabelText("Mã chèn đầu trang") as HTMLTextAreaElement).value).toBe(top);

  fireEvent.change(screen.getByLabelText("Mã chèn cuối trang"), { target: { value: "<noscript>x</noscript>" } });
  fireEvent.click(screen.getByRole("button", { name: "Lưu cấu hình" }));
  await waitFor(() => expect(screen.getByText(/Đã lưu/)).toBeTruthy());
  const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  const body = JSON.parse(init.body as string) as { customCodeTop: string; customCodeBottom: string };
  expect(body.customCodeTop).toBe(top);
  expect(body.customCodeBottom).toBe("<noscript>x</noscript>");
});

it("bộ đếm ký tự chuyển sang cảnh báo khi vượt giới hạn", () => {
  render(<AdminGoogleIntegrationPage initial={EMPTY} />);
  fireEvent.change(screen.getByLabelText("Mã chèn đầu trang"), { target: { value: "a".repeat(CUSTOM_CODE_MAX_LENGTH + 1) } });
  const counter = screen.getByText(new RegExp(`^${(CUSTOM_CODE_MAX_LENGTH + 1).toLocaleString("vi-VN")}/`));
  expect(counter.className).toContain("text-rose-700");
});

it("cảnh báo GA4 trùng GTM chỉ hiện khi CẢ HAI đều có giá trị", () => {
  render(<AdminGoogleIntegrationPage initial={EMPTY} />);
  expect(screen.queryByText(/Google Analytics và Google Tag Manager/)).toBeNull();

  fireEvent.change(screen.getByLabelText("Mã Google Analytics"), { target: { value: "G-ABC12345" } });
  expect(screen.queryByText(/Google Analytics và Google Tag Manager/)).toBeNull();

  fireEvent.change(screen.getByLabelText("Mã Google Tag Manager"), { target: { value: "GTM-ABC1234" } });
  expect(screen.getByText(/Google Analytics và Google Tag Manager/)).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Mã Google Analytics"), { target: { value: "" } });
  expect(screen.queryByText(/Google Analytics và Google Tag Manager/)).toBeNull();
});

it("cảnh báo Pixel trùng GTM chỉ hiện khi CẢ HAI đều có giá trị", () => {
  render(<AdminGoogleIntegrationPage initial={EMPTY} />);
  expect(screen.queryByText(/Facebook Pixel và Google Tag Manager/)).toBeNull();

  fireEvent.change(screen.getByLabelText("Mã Facebook Pixel"), { target: { value: "123456789012345" } });
  expect(screen.queryByText(/Facebook Pixel và Google Tag Manager/)).toBeNull();

  fireEvent.change(screen.getByLabelText("Mã Google Tag Manager"), { target: { value: "GTM-ABC1234" } });
  expect(screen.getByText(/Facebook Pixel và Google Tag Manager/)).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Mã Facebook Pixel"), { target: { value: "" } });
  expect(screen.queryByText(/Facebook Pixel và Google Tag Manager/)).toBeNull();
});

it("lỗi từ máy chủ hiện thông báo tiếng Việt cụ thể, không hiện mã thô", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "measurement_id_invalid" }), { status: 400 }));
  render(<AdminGoogleIntegrationPage initial={EMPTY} />);
  fireEvent.click(screen.getByRole("button", { name: "Lưu cấu hình" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toMatch(/Mã Google Analytics không đúng định dạng/);
  expect(alert.textContent).not.toContain("measurement_id_invalid");
});

it("lỗi mã tuỳ ý quá dài cũng có câu tiếng Việt riêng", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "custom_code_bottom_too_long" }), { status: 400 }));
  render(<AdminGoogleIntegrationPage initial={EMPTY} />);
  fireEvent.click(screen.getByRole("button", { name: "Lưu cấu hình" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toMatch(/Mã chèn cuối trang dài quá/);
  expect(alert.textContent).not.toContain("custom_code_bottom_too_long");
});

it("mất mạng thì báo lỗi mạng, không treo nút Lưu", async () => {
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  render(<AdminGoogleIntegrationPage initial={EMPTY} />);
  fireEvent.click(screen.getByRole("button", { name: "Lưu cấu hình" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toMatch(/Không kết nối được máy chủ/);
  expect((screen.getByRole("button", { name: "Lưu cấu hình" }) as HTMLButtonElement).disabled).toBe(false);
});
