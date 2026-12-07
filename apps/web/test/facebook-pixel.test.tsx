// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ pathname: "/dashboard" }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
}));
vi.mock("next/script", () => ({
  default: ({ children, id }: { children?: React.ReactNode; id?: string }) =>
    React.createElement("script", { "data-id": id ?? "" }, children),
}));

import { FacebookPixel } from "../components/analytics/facebook-pixel.js";

beforeEach(() => {
  mocks.pathname = "/dashboard";
  window.fbq = vi.fn() as unknown as typeof window.fbq;
});
afterEach(() => { cleanup(); delete window.fbq; });

it("không nạp gì khi pixelId là null", () => {
  const { container } = render(<FacebookPixel pixelId={null} />);
  expect(container.querySelectorAll("script")).toHaveLength(0);
  expect(container.querySelector("noscript")).toBeNull();
  expect(window.fbq).not.toHaveBeenCalled();
});

it("không đo admin console dù có pixelId", () => {
  mocks.pathname = "/admin/traffic";
  const { container } = render(<FacebookPixel pixelId="123456789012345" />);
  expect(container.querySelectorAll("script")).toHaveLength(0);
  expect(container.querySelector("noscript")).toBeNull();
  expect(window.fbq).not.toHaveBeenCalled();
});

it("nạp script khởi tạo và ảnh noscript trên trang giáo viên", () => {
  const { container } = render(<FacebookPixel pixelId="123456789012345" />);
  const inline = Array.from(container.querySelectorAll("script")).map(node => node.textContent ?? "").join("");
  expect(inline).toContain("connect.facebook.net/en_US/fbevents.js");
  expect(inline).toContain("fbq('init','123456789012345')");
  // jsdom coi nội dung <noscript> là văn bản thuần, nên kiểm bằng chuỗi markup.
  expect(container.querySelector("noscript")?.innerHTML).toContain("facebook.com/tr?id=123456789012345");
});

/**
 * Đoạn khởi tạo cố ý KHÔNG gọi fbq('track','PageView') — nếu nó gọi, lượt xem
 * đầu tiên bị đếm hai lần vì PageViewReporter cũng bắn một lượt lúc gắn kết.
 */
it("script khởi tạo không tự bắn PageView; reporter mới là nơi bắn", () => {
  const { container } = render(<FacebookPixel pixelId="123456789012345" />);
  const inline = Array.from(container.querySelectorAll("script")).map(node => node.textContent ?? "").join("");
  expect(inline).not.toContain("PageView");
  expect(window.fbq).toHaveBeenCalledTimes(1);
  expect(window.fbq).toHaveBeenCalledWith("track", "PageView");
});

it("đổi đường dẫn thì bắn thêm một PageView — app một trang không tải lại", () => {
  const { rerender } = render(<FacebookPixel pixelId="123456789012345" />);
  expect(window.fbq).toHaveBeenCalledTimes(1);

  mocks.pathname = "/lessons";
  rerender(<FacebookPixel pixelId="123456789012345" />);
  expect(window.fbq).toHaveBeenCalledTimes(2);
});
