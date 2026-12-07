// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/image", () => ({
  default: ({ priority: _priority, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) =>
    React.createElement("img", props),
}));

vi.mock("next/font/google", () => ({
  Dancing_Script: () => ({ variable: "font-dancing", className: "font-dancing" }),
}));

import { LandingPage } from "../components/marketing/landing-page.js";

afterEach(() => {
  cleanup();
});

function hrefOf(name: string | RegExp): string {
  const [link] = screen.getAllByRole("link", { name });
  return link?.getAttribute("href") ?? "";
}

describe("trang chủ công khai", () => {
  it("giữ đường dẫn đăng nhập và dùng thử cho điều hướng trực tiếp", () => {
    render(<LandingPage />);

    expect(hrefOf("Đăng nhập")).toBe("/login");
    expect(hrefOf("Dùng thử miễn phí")).toBe("/login?mode=sign-up");
    expect(hrefOf("Soạn giáo án bằng AI →")).toBe("/login?mode=sign-up");
  });

  it("ẩn lời mời dùng thử, tạo tài khoản và bảng giá khi tạm dừng", () => {
    render(<LandingPage paused />);
    expect(screen.getAllByRole("link", { name: "Đăng nhập" })).toHaveLength(2);
    expect(screen.queryByRole("link", { name: /dùng thử|tạo tài khoản|bảng giá/i })).toBeNull();
  });

  it("dẫn tới đúng hai nhóm cộng đồng, mở tab mới", () => {
    render(<LandingPage />);

    const links = screen.getAllByRole("link");
    const zalo = links.filter((link) => link.getAttribute("href") === "https://zalo.me/g/demo-community");
    const facebook = links.filter(
      (link) => link.getAttribute("href") === "https://www.facebook.com/groups/demo-community",
    );

    expect(zalo.length).toBeGreaterThan(0);
    expect(facebook.length).toBeGreaterThan(0);
    for (const link of [...zalo, ...facebook]) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });

  it("bày đủ bảy mảng sản phẩm, mặc định mở giáo án", () => {
    render(<LandingPage />);

    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Tạo giáo án AI",
      "Thư viện chia sẻ",
      "Slide bài giảng",
      "Đề kiểm tra",
      "Phiếu học tập",
      "Sổ chủ nhiệm",
      "Thời khoá biểu & Zalo",
    ]);
    expect(screen.getByRole("tabpanel").id).toBe("panel-ga");
  });

  it("đổi khung xem trước khi bấm sang mảng khác", () => {
    render(<LandingPage />);

    fireEvent.click(screen.getByRole("tab", { name: "Thời khoá biểu & Zalo" }));

    const panel = screen.getByRole("tabpanel");
    expect(panel.id).toBe("panel-tkb");
    expect(panel.textContent).toContain("Lịch dạy hôm nay");
  });
});
