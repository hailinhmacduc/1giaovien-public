import { describe, expect, it } from "vitest";
import {
  addIsoDays, addIsoMonths, dayOfWeekOf, isoWeekNumber, isoWeekStart, lastDateOfMonth, weekDates, weekEndOf,
} from "../src/timetable/week-dates.js";

describe("week-dates", () => {
  it("snaps any day to its Monday", () => {
    expect(isoWeekStart("2026-09-02")).toBe("2026-08-31"); // Wednesday -> Monday
    expect(isoWeekStart("2026-08-31")).toBe("2026-08-31"); // Monday stays
    expect(isoWeekStart("2026-09-06")).toBe("2026-08-31"); // Sunday belongs to the week that started Monday
  });

  it("adds days across a month boundary", () => {
    expect(addIsoDays("2026-08-31", 1)).toBe("2026-09-01");
    expect(addIsoDays("2026-09-01", -1)).toBe("2026-08-31");
    expect(addIsoDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("handles a leap day", () => {
    expect(addIsoDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addIsoDays("2028-02-29", 1)).toBe("2028-03-01");
  });

  it("returns the six teaching dates Thứ Hai..Thứ Bảy", () => {
    expect(weekDates("2026-08-31")).toEqual([
      "2026-08-31", "2026-09-01", "2026-09-02",
      "2026-09-03", "2026-09-04", "2026-09-05", "2026-09-06",
    ]);
    expect(weekEndOf("2026-08-31")).toBe("2026-09-06");
  });

  it("maps a date to the 2..8 day-of-week used by the schema", () => {
    expect(dayOfWeekOf("2026-08-31")).toBe(2); // Thứ Hai
    expect(dayOfWeekOf("2026-09-05")).toBe(7); // Thứ Bảy
    expect(dayOfWeekOf("2026-09-06")).toBe(8); // Chủ Nhật
  });

  it("numbers weeks so the banner can say Tuần 36", () => {
    expect(isoWeekNumber("2026-08-31")).toBe(36);
  });

  it("shifts a YYYY-MM month string, wrapping across a year boundary", () => {
    expect(addIsoMonths("2026-09", 1)).toBe("2026-10");
    expect(addIsoMonths("2026-12", 1)).toBe("2027-01");
    expect(addIsoMonths("2027-01", -1)).toBe("2026-12");
    expect(addIsoMonths("2026-09", -12)).toBe("2025-09");
  });

  it("finds the last calendar date of a month, including a leap February", () => {
    expect(lastDateOfMonth("2026-09")).toBe("2026-09-30");
    expect(lastDateOfMonth("2026-12")).toBe("2026-12-31");
    expect(lastDateOfMonth("2027-02")).toBe("2027-02-28");
    expect(lastDateOfMonth("2028-02")).toBe("2028-02-29"); // năm nhuận
  });
});
