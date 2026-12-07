// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { CommunityCta } from "../components/dashboard/community-cta.js";
import { FACEBOOK_GROUP_URL, ZALO_GROUP_URL } from "../lib/community-links.js";

afterEach(() => {
  cleanup();
});

describe("khối cộng đồng ở màn Tổng quan", () => {
  it("dẫn tới đúng hai nhóm và mở sang tab mới", () => {
    render(<CommunityCta />);

    const zalo = screen.getByRole("link", { name: /Nhóm Zalo 1giaovien/ });
    const facebook = screen.getByRole("link", { name: /Giáo viên 5\.0/ });

    expect(zalo.getAttribute("href")).toBe(ZALO_GROUP_URL);
    expect(facebook.getAttribute("href")).toBe(FACEBOOK_GROUP_URL);
    for (const link of [zalo, facebook]) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });

  it("dùng chung link với trang chủ công khai", () => {
    render(<CommunityCta />);

    expect(screen.getByRole("heading", { name: "Tham gia cộng đồng" })).toBeTruthy();
    expect(screen.getByText("Nhóm Zalo 1giaovien")).toBeTruthy();
    expect(screen.getByText("Giáo viên 5.0")).toBeTruthy();
  });
});
