// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ pathname: "/dashboard" }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
}));
vi.mock("next/script", () => ({
  default: ({ children, src, id }: { children?: React.ReactNode; src?: string; id?: string }) =>
    React.createElement("script", { "data-src": src ?? "", "data-id": id ?? "" }, children),
}));

import { GoogleTagManager } from "../components/analytics/google-tag-manager.js";

beforeEach(() => { mocks.pathname = "/dashboard"; });
afterEach(() => { cleanup(); });

it("không nạp gì khi containerId là null", () => {
  const { container } = render(<GoogleTagManager containerId={null} />);
  expect(container.querySelectorAll("script")).toHaveLength(0);
  expect(container.querySelectorAll("iframe")).toHaveLength(0);
});

it("không đo admin console dù có containerId", () => {
  mocks.pathname = "/admin/traffic";
  const { container } = render(<GoogleTagManager containerId="GTM-ABC1234" />);
  expect(container.querySelectorAll("script")).toHaveLength(0);
  expect(container.querySelectorAll("iframe")).toHaveLength(0);
});

it("nạp script bootstrap và iframe noscript trên trang giáo viên", () => {
  const { container } = render(<GoogleTagManager containerId="GTM-ABC1234" />);
  const inline = Array.from(container.querySelectorAll("script")).map(node => node.textContent ?? "").join("");
  expect(inline).toContain("googletagmanager.com/gtm.js?id=");
  expect(inline).toContain("GTM-ABC1234");
  // jsdom coi nội dung <noscript> là văn bản thuần (đúng luật HTML khi
  // scripting bật), nên không parse ra phần tử con thật — querySelector bên
  // trong noscript sẽ luôn null. Kiểm bằng chuỗi markup thay vì querySelector.
  const noscript = container.querySelector("noscript");
  expect(noscript?.innerHTML).toContain("https://www.googletagmanager.com/ns.html?id=GTM-ABC1234");
});
