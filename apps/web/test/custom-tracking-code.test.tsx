// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ pathname: "/dashboard" }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));

import { CustomTrackingCode } from "../components/analytics/custom-tracking-code.js";

const SNIPPET = "<script>window.__probe=1;</script><noscript><img src=\"https://e.test/t?id=1&ev=PageView\"/></noscript>";

beforeEach(() => { mocks.pathname = "/dashboard"; });
afterEach(() => { cleanup(); });

it("không chèn gì khi chưa có mã", () => {
  const { container } = render(<CustomTrackingCode code={null} position="top" />);
  expect(container.innerHTML).toBe("");
});

it("chuỗi rỗng cũng không sinh thẻ rỗng trên trang", () => {
  // Lớp đọc cấu hình đã chuẩn hoá về null, nhưng component không được phép dựa
  // vào điều đó: một chuỗi rỗng lọt qua sẽ để lại một <div> vô nghĩa.
  const { container } = render(<CustomTrackingCode code="" position="top" />);
  expect(container.innerHTML).toBe("");
});

it("không chạy trong khu vực quản trị dù đã có mã", () => {
  mocks.pathname = "/admin/accounts";
  const { container } = render(<CustomTrackingCode code={SNIPPET} position="top" />);
  expect(container.innerHTML).toBe("");
});

/**
 * Đoạn mã phải ra HTML y nguyên. Nếu React escape nó thành text thì trình duyệt
 * sẽ hiện chữ "&lt;script&gt;" giữa trang thay vì chạy mã — nên khẳng định cả
 * việc thẻ script tồn tại thật lẫn việc nội dung không bị đổi.
 */
it("chèn nguyên vẹn đoạn mã, không escape thành chữ", () => {
  const { container } = render(<CustomTrackingCode code={SNIPPET} position="top" />);
  expect(container.querySelector("script")).not.toBeNull();
  expect(container.querySelector("script")?.textContent).toBe("window.__probe=1;");
  // Dấu & còn nguyên chứ không thành &amp;: chuỗi đi thẳng vào markup, không
  // qua vòng escape nào. (jsdom giữ nội dung <noscript> là văn bản thô, đúng
  // luật HTML khi scripting bật — nên đây là chuỗi y hệt lúc dán vào.)
  expect(container.innerHTML).toContain("id=1&ev=PageView");
  expect(container.textContent).not.toContain("<script>");
});

it("đánh dấu vị trí để soi trang biết đoạn nào là mã tuỳ ý", () => {
  const { container: top } = render(<CustomTrackingCode code={SNIPPET} position="top" />);
  expect(top.querySelector("[data-custom-tracking='top']")).not.toBeNull();
  cleanup();
  const { container: bottom } = render(<CustomTrackingCode code={SNIPPET} position="bottom" />);
  expect(bottom.querySelector("[data-custom-tracking='bottom']")).not.toBeNull();
});
