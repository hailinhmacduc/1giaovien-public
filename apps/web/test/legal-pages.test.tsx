// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

vi.mock("next/image", () => ({
  default: ({ priority: _priority, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) =>
    React.createElement("img", props),
}));

vi.mock("next/font/google", () => ({
  Dancing_Script: () => ({ variable: "font-dancing", className: "font-dancing" }),
}));

import { LandingPage } from "../components/marketing/landing-page.js";
import { PrivacyPage } from "../components/marketing/privacy-page.js";
import { TermsPage } from "../components/marketing/terms-page.js";
import { SUPPORT_EMAIL } from "../components/marketing/site-chrome.js";

afterEach(() => {
  cleanup();
});

function hrefs(): string[] {
  return screen.getAllByRole("link").map((link) => link.getAttribute("href") ?? "");
}

describe("liên kết pháp lý ở chân trang", () => {
  it("trang chủ dẫn tới cả hai trang pháp lý", () => {
    render(<LandingPage />);
    expect(hrefs()).toEqual(expect.arrayContaining(["/privacy", "/terms"]));
  });

  it("dùng email hỗ trợ hiện hành, không còn địa chỉ cũ", () => {
    render(<LandingPage />);
    expect(screen.getByText(SUPPORT_EMAIL)).toBeTruthy();
    expect(document.body.textContent).not.toContain("hotro@1giaovien.example");
  });
});

describe("trang chính sách quyền riêng tư", () => {
  it("nêu cam kết không dùng dữ liệu vào mục đích trái pháp luật và không mua bán dữ liệu", () => {
    render(<PrivacyPage />);
    const text = document.body.textContent ?? "";
    expect(text).toContain("trái pháp luật");
    expect(text).toContain("Không mua, không bán dữ liệu cá nhân");
  });

  it("dẫn chiếu Luật Bảo vệ dữ liệu cá nhân 2025 và nghị định hướng dẫn còn hiệu lực", () => {
    render(<PrivacyPage />);
    const text = document.body.textContent ?? "";
    expect(text).toContain("91/2025/QH15");
    expect(text).toContain("356/2025/NĐ-CP");
    // Điều 7 (hành vi bị nghiêm cấm) và Điều 24 (dữ liệu trẻ em) là hai căn cứ
    // cốt lõi của trang; mất một trong hai là chính sách hụt nội dung.
    expect(text).toContain("Điều 7 Luật Bảo vệ dữ liệu cá nhân 2025");
    expect(text).toContain("Điều 24 Luật Bảo vệ dữ liệu cá nhân 2025");
  });

  it("công bố việc chuyển dữ liệu xuyên biên giới thay vì giấu", () => {
    render(<PrivacyPage />);
    const text = document.body.textContent ?? "";
    expect(text).toContain("xuyên biên giới");
    expect(text).toContain("Singapore");
    expect(text).toContain("Điều 20 Luật Bảo vệ dữ liệu cá nhân 2025");
  });

  it("mô tả đúng cơ chế ẩn danh hoá mà mã nguồn đang thực thi", () => {
    render(<PrivacyPage />);
    expect(document.body.textContent).toContain("HS-1");
  });

  // Nền tảng CÓ nạp GA4/GTM/Meta Pixel, nên trang không được phép hứa "không có
  // công cụ theo dõi". Test này canh đúng điều đó: phải khai báo, kèm ranh giới
  // dữ liệu lớp học không bao giờ chảy sang các công cụ ấy.
  it("khai báo trung thực các công cụ đo lường đang dùng", () => {
    render(<PrivacyPage />);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Google Analytics");
    expect(text).toContain("Meta Pixel");
    expect(text).not.toContain("không cài Google Analytics");
    expect(text).toContain("không bao giờ nhận tên học sinh");
  });

  it("liệt kê mọi bên thứ ba nhận dữ liệu", () => {
    render(<PrivacyPage />);
    const text = document.body.textContent ?? "";
    for (const vendor of ["SePay", "Zalo", "Pexels", "Telegram"]) {
      expect(text).toContain(vendor);
    }
  });

  it("có neo tới các mục được liên kết từ chân trang", () => {
    render(<PrivacyPage />);
    for (const id of ["quyen-cua-ban", "tre-em", "bao-mat", "ai"]) {
      expect(document.getElementById(id)).not.toBeNull();
    }
  });

  it("mục lục liệt kê đúng mọi mục có trong thân trang", () => {
    render(<PrivacyPage />);
    const toc = screen.getByRole("navigation", { name: "Mục lục" });
    const anchors = within(toc)
      .getAllByRole("link")
      .map((link) => (link.getAttribute("href") ?? "").replace("#", ""));
    expect(anchors.length).toBeGreaterThan(0);
    for (const id of anchors) {
      expect(document.getElementById(id)).not.toBeNull();
    }
  });

  it("nêu đầu mối tiếp nhận yêu cầu về dữ liệu cá nhân", () => {
    render(<PrivacyPage />);
    expect(hrefs()).toEqual(expect.arrayContaining([`mailto:${SUPPORT_EMAIL}`]));
    expect(document.body.textContent).toContain("72 giờ");
  });
});

describe("trang điều khoản sử dụng", () => {
  it("nêu rõ nội dung AI chỉ là bản nháp và giáo viên chịu trách nhiệm chuyên môn", () => {
    render(<TermsPage />);
    const text = document.body.textContent ?? "";
    expect(text).toContain("bản nháp");
    expect(text).toContain("chịu trách nhiệm chuyên môn");
  });

  it("dẫn ngược sang chính sách quyền riêng tư", () => {
    render(<TermsPage />);
    expect(hrefs().some((href) => href.startsWith("/privacy"))).toBe(true);
  });
});
