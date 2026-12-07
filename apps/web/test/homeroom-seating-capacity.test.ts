import { describe, expect, it } from "vitest";
import { resolveDefaultGrid } from "../lib/homeroom/seating.js";

describe("resolveDefaultGrid", () => {
  it("luôn đủ chỗ cho sĩ số thật của lớp Việt Nam", () => {
    for (const size of [30, 36, 40, 45, 50]) {
      const { rows, cols } = resolveDefaultGrid(size);
      expect(rows * cols).toBeGreaterThanOrEqual(size);
    }
  });

  it("giữ 6 cột và tăng số hàng cho lớp 40 học sinh", () => {
    // Lưới 6×6 cố định chỉ có 36 chỗ nên 4 em không có chỗ ngồi.
    expect(resolveDefaultGrid(40)).toEqual({ rows: 7, cols: 6 });
  });

  it("không nhỏ hơn lưới 6x6 khi lớp ít học sinh", () => {
    expect(resolveDefaultGrid(12)).toEqual({ rows: 6, cols: 6 });
    expect(resolveDefaultGrid(0)).toEqual({ rows: 6, cols: 6 });
  });
});
