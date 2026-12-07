// @vitest-environment jsdom
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import AdminLoading from "../app/admin/loading.js";

const appLoadingPath = resolve(dirname(new URL(import.meta.url).pathname), "../app/(app)/loading.tsx");

afterEach(cleanup);

describe("streamed route loading", () => {
  /**
   * Khu giáo viên CỐ Ý không có khung xương dùng chung. Đây là giao kèo, không
   * phải thiếu sót — đừng thêm `app/(app)/loading.tsx` trở lại.
   *
   * `PageTransition` khoá hoạt ảnh theo `usePathname()`. Khi có `loading.tsx`,
   * Next đổi URL NGAY rồi mới hiện khung xương ⇒ hoạt ảnh `page-enter` 240ms
   * chạy trên chính khung xương; tới lúc nội dung thật về thì pathname không
   * đổi nữa nên khung không dựng lại, và nội dung bật ra KHÔNG có hoạt ảnh nào.
   * Hoạt ảnh chạy nhầm đối tượng, người dùng thấy một cú "bụp".
   *
   * Bỏ ranh giới đó thì trang cũ đứng nguyên cho tới khi nội dung mới sẵn sàng,
   * pathname đổi đúng khoảnh khắc ấy, và page-enter chạy trên nội dung thật.
   * Phản hồi lúc chờ do thanh tiến trình trên đỉnh và mục sidebar sáng lên
   * (`data-nav-pending`) đảm nhiệm.
   */
  it("cố ý KHÔNG có khung xương dùng chung cho khu giáo viên", () => {
    expect(existsSync(appLoadingPath)).toBe(false);
  });

  it("vẫn giữ khung xương riêng cho hai trang nặng", () => {
    const appDir = dirname(appLoadingPath);
    // The storefront moved to its own (storefront) group for store.1giaovien.example.
    expect(existsSync(resolve(appDir, "../(storefront)/store/loading.tsx"))).toBe(true);
    expect(existsSync(resolve(appDir, "so-chu-nhiem/[classId]/loading.tsx"))).toBe(true);
  });

  it("loads only Admin content because the real protected rail remains in the layout", () => {
    render(<AdminLoading />);

    const status = screen.getByRole("status", { name: "Đang tải nội dung Admin Console" });
    expect(status.querySelector("[data-admin-loading-rail]")).toBeNull();
    expect(status.querySelectorAll("[data-loading-card]")).toHaveLength(5);
    expect(status.className).toContain("motion-safe:animate-pulse");
  });
});
