// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ pathname: "/dashboard" }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/script", () => ({
  default: ({ children, src, id }: { children?: React.ReactNode; src?: string; id?: string }) =>
    React.createElement("script", { "data-src": src ?? "", "data-id": id ?? "" }, children),
}));

import { GoogleAnalytics, isTrackedPath } from "../components/analytics/google-analytics.js";

beforeEach(() => {
  mocks.pathname = "/dashboard";
  vi.unstubAllEnvs();
  (window as unknown as { gtag?: unknown }).gtag = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

it("không nạp gtag khi thiếu measurement id", () => {
  const { container } = render(<GoogleAnalytics measurementId={null} />);
  expect(container.querySelectorAll("script")).toHaveLength(0);
});

it("nạp gtag và bắn page_view trên trang giáo viên", () => {
  const gtag = vi.fn();
  (window as unknown as { gtag: unknown }).gtag = gtag;
  const { container } = render(<GoogleAnalytics measurementId="G-TEST123" />);
  const sources = Array.from(container.querySelectorAll("script")).map(node => node.getAttribute("data-src"));
  expect(sources).toContain("https://www.googletagmanager.com/gtag/js?id=G-TEST123");
  expect(gtag).toHaveBeenCalledWith("event", "page_view", expect.objectContaining({ page_path: "/dashboard", send_to: "G-TEST123" }));
});

it("khối cấu hình tắt Google signals và cá nhân hoá quảng cáo", () => {
  const { container } = render(<GoogleAnalytics measurementId="G-TEST123" />);
  const inline = Array.from(container.querySelectorAll("script")).map(node => node.textContent ?? "").join("");
  expect(inline).toContain("allow_google_signals:false");
  expect(inline).toContain("allow_ad_personalization_signals:false");
  expect(inline).toContain("anonymize_ip:true");
  // send_page_view phải tắt, nếu không lần tải đầu bị đếm hai lần.
  expect(inline).toContain("send_page_view:false");
});

it("không đo admin console", () => {
  mocks.pathname = "/admin/traffic";
  const gtag = vi.fn();
  (window as unknown as { gtag: unknown }).gtag = gtag;
  const { container } = render(<GoogleAnalytics measurementId="G-TEST123" />);
  expect(container.querySelectorAll("script")).toHaveLength(0);
  expect(gtag).not.toHaveBeenCalled();
  expect(isTrackedPath("/admin")).toBe(false);
  expect(isTrackedPath("/dashboard")).toBe(true);
  expect(isTrackedPath(null)).toBe(false);
});
