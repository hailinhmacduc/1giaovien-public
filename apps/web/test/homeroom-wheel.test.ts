import { describe, expect, it } from "vitest";
import { wheelIndexUnderPointer, wheelTargetRotation } from "../lib/homeroom/wheel.js";

describe("vòng quay gọi tên", () => {
  it("dừng đúng ô đã chọn, với mọi sĩ số và mọi góc bắt đầu", () => {
    for (const count of [3, 5, 12, 39, 40, 45]) {
      for (let index = 0; index < count; index += 1) {
        for (const start of [0, 0.37, Math.PI, 5.9]) {
          const rotation = wheelTargetRotation(start, index, count, 5);
          expect(wheelIndexUnderPointer(rotation, count)).toBe(index);
        }
      }
    }
  });

  it("quay ít nhất số vòng yêu cầu và luôn quay tới trước", () => {
    const rotation = wheelTargetRotation(1.2, 7, 40, 5);
    expect(rotation - 1.2).toBeGreaterThanOrEqual(5 * 2 * Math.PI);
    expect(rotation - 1.2).toBeLessThan(6 * 2 * Math.PI);
  });

  it("tên dưới kim đổi nếu vẽ lại bánh xe sau khi bớt người trúng", () => {
    // Đây chính là lỗi đã gặp: quay trúng ô 27/40, gỡ người trúng khỏi vòng rồi
    // vẽ lại 39 ô ở cùng góc thì kim chỉ sang tên khác — bảng "Đã gọi" đúng,
    // nhưng bánh xe lại hiển thị sai người.
    const rotation = wheelTargetRotation(0, 27, 40, 5);
    expect(wheelIndexUnderPointer(rotation, 40)).toBe(27);
    expect(wheelIndexUnderPointer(rotation, 39)).not.toBe(27);
  });
});
