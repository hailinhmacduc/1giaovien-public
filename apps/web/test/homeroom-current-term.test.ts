import { describe, expect, it } from "vitest";
import { currentTerm, termDateRange } from "../lib/homeroom/school-year.js";

/**
 * Mốc chia kỳ phải trùng với `termDateRange`, nếu không thì màn Xếp loại mặc
 * định một kỳ mà bộ đếm rèn luyện lại đếm theo kỳ khác.
 */
describe("học kỳ đang diễn ra", () => {
  it("tháng 8 tới hết tháng 12 là học kỳ 1", () => {
    expect(currentTerm(new Date("2026-08-01T00:00:00"))).toBe("HK1");
    expect(currentTerm(new Date("2026-09-17T00:00:00"))).toBe("HK1");
    expect(currentTerm(new Date("2026-12-31T00:00:00"))).toBe("HK1");
  });

  it("tháng 1 tới hết tháng 7 là học kỳ 2", () => {
    expect(currentTerm(new Date("2027-01-01T00:00:00"))).toBe("HK2");
    expect(currentTerm(new Date("2027-05-20T00:00:00"))).toBe("HK2");
    expect(currentTerm(new Date("2027-07-31T00:00:00"))).toBe("HK2");
  });

  it("không bao giờ mặc định Cả năm — kỳ đó cần cả hai học kỳ mới tính được", () => {
    for (let month = 0; month < 12; month += 1) {
      expect(currentTerm(new Date(2026, month, 15))).not.toBe("CN");
    }
  });

  it("ngày hôm đó nằm đúng trong khoảng của kỳ mà hàm trả về", () => {
    const ref = new Date("2026-09-17T00:00:00");
    const { from, to } = termDateRange("2026-2027", currentTerm(ref));
    const day = "2026-09-17";
    expect(day >= from && day <= to).toBe(true);
  });
});
