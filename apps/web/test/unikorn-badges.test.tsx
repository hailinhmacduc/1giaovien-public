// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next/image", () => ({
  default: ({ priority: _priority, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) =>
    React.createElement("img", props),
}));

vi.mock("next/font/google", () => ({
  Dancing_Script: () => ({ variable: "font-dancing", className: "font-dancing" }),
}));

import { LandingPage } from "../components/marketing/landing-page.js";
import { UnikornBadges } from "../components/marketing/unikorn-badges.js";

afterEach(() => {
  cleanup();
});

function badgeImages(): HTMLImageElement[] {
  return Array.from(document.querySelectorAll<HTMLImageElement>('img[src*="unikorn.vn"]'));
}

describe("badge Unikorn", () => {
  it("nhúng đúng hai badge, dùng endpoint đã xác thực", () => {
    render(<UnikornBadges />);
    const sources = badgeImages().map((img) => img.getAttribute("src"));

    expect(sources).toEqual([
      "https://unikorn.vn/api/widgets/badge/1giaovien?theme=light&type=daily",
      "https://unikorn.vn/api/widgets/badge/1giaovien/rank?theme=light&type=daily",
    ]);
  });

  // Đoạn nhúng Unikorn cấp ghi 250×64 cho cả hai badge, nhưng SVG gốc là 256×64
  // và 264×64 — khai sai làm badge bị bóp ngang và méo chữ. Test này giữ đúng
  // kích thước nội tại, đồng thời đảm bảo có width+height để không nhảy layout.
  it("khai kích thước nội tại đúng theo SVG gốc, không phải 250×64", () => {
    render(<UnikornBadges />);
    const images = badgeImages();
    expect(images).toHaveLength(2);
    const [featured, rank] = images as [HTMLImageElement, HTMLImageElement];

    expect([featured.getAttribute("width"), featured.getAttribute("height")]).toEqual(["256", "64"]);
    expect([rank.getAttribute("width"), rank.getAttribute("height")]).toEqual(["264", "64"]);
    for (const img of badgeImages()) {
      expect(img.getAttribute("width")).not.toBe("250");
    }
  });

  it("mở tab mới an toàn và có chữ thay thế mô tả được", () => {
    render(<UnikornBadges />);
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="unikorn.vn"]'));

    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link.getAttribute("href")).toBe("https://unikorn.vn/p/1giaovien?ref=embed-1giaovien");
      expect(link.getAttribute("target")).toBe("_blank");
      // Thiếu noopener là lỗ reverse-tabnabbing; repo đã theo quy ước này.
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
    expect(screen.getByAltText("1giaovien có mặt trên Unikorn.vn")).toBeTruthy();
    expect(screen.getByAltText("1giaovien — Product of the Day trên Unikorn.vn")).toBeTruthy();
  });

  it("tải trễ vì badge nằm dưới hàng nút, không chặn hiển thị hero", () => {
    render(<UnikornBadges />);
    for (const img of badgeImages()) {
      expect(img.getAttribute("loading")).toBe("lazy");
      expect(img.getAttribute("decoding")).toBe("async");
    }
  });

  it("nằm ngay dưới hàng nút CTA của hero trên trang chủ", () => {
    render(<LandingPage />);

    const badges = document.querySelector(".unikorn");
    expect(badges).not.toBeNull();
    // Cùng cha với .cta và đứng liền sau nó — đúng vị trí chủ dự án chỉ định.
    const cta = document.querySelector(".hero .cta");
    expect(cta?.nextElementSibling).toBe(badges);
    expect(badgeImages()).toHaveLength(2);
  });
});
