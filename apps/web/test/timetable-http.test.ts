import { describe, it, expect } from "vitest";
import {
  isValidIsoDate, isValidIsoMonth, weekStartFromQuery, monthFromQuery, mergeTermDates, ISO_DATE_SCHEMA,
} from "../lib/timetable/http.js";

describe("isValidIsoDate", () => {
  it("accepts valid dates", () => {
    expect(isValidIsoDate("2026-09-01")).toBe(true);
    expect(isValidIsoDate("2026-01-01")).toBe(true);
    expect(isValidIsoDate("2026-12-31")).toBe(true);
    // Leap day in a leap year
    expect(isValidIsoDate("2028-02-29")).toBe(true);
  });

  it("rejects invalid dates", () => {
    // February 30 does not exist
    expect(isValidIsoDate("2026-02-30")).toBe(false);
    // February 29 in a non-leap year
    expect(isValidIsoDate("2027-02-29")).toBe(false);
    // Month 13
    expect(isValidIsoDate("2026-13-01")).toBe(false);
    // Month 0
    expect(isValidIsoDate("2026-00-10")).toBe(false);
    // September 31
    expect(isValidIsoDate("2026-09-31")).toBe(false);
  });

  it("rejects shape mismatches", () => {
    // Single digit month/day
    expect(isValidIsoDate("2026-9-1")).toBe(false);
    // Missing separator
    expect(isValidIsoDate("20260901")).toBe(false);
    // Garbage
    expect(isValidIsoDate("not-a-date")).toBe(false);
  });
});

describe("ISO_DATE_SCHEMA", () => {
  it("rejects calendar-invalid dates that are shape-valid", () => {
    // Tháng 13 và ngày 30/2 khớp regex \d{4}-\d{2}-\d{2} nhưng không phải lịch thật —
    // trước fix, boundary chỉ xét hình dạng nên lọt xuống Postgres và vỡ thành 500.
    expect(ISO_DATE_SCHEMA.safeParse("2026-13-45").success).toBe(false);
    expect(ISO_DATE_SCHEMA.safeParse("2026-02-30").success).toBe(false);
    // 2027 không phải năm nhuận.
    expect(ISO_DATE_SCHEMA.safeParse("2027-02-29").success).toBe(false);
  });

  it("rejects shape-invalid dates", () => {
    expect(ISO_DATE_SCHEMA.safeParse("2026-9-1").success).toBe(false);
  });

  it("accepts valid calendar dates, including a real leap day", () => {
    expect(ISO_DATE_SCHEMA.safeParse("2026-09-01").success).toBe(true);
    expect(ISO_DATE_SCHEMA.safeParse("2028-02-29").success).toBe(true);
  });
});

describe("weekStartFromQuery", () => {
  it("snaps a valid in-week date to that week's Monday", () => {
    // 2026-09-01 is a Tuesday; the week starts on Monday 2026-08-31.
    expect(weekStartFromQuery("2026-09-01", "2026-09-08")).toBe("2026-08-31");
    // 2026-09-07 is a Monday; week starts on itself.
    expect(weekStartFromQuery("2026-09-07", "2026-09-08")).toBe("2026-09-07");
  });

  it("falls back to today's week when given a calendar-invalid but shape-valid value", () => {
    // 2026-02-30 is not a date, but matches the regex; should fall back to today's week.
    const today = "2026-09-08"; // Tuesday
    const todayWeek = "2026-09-07"; // Monday of that week
    expect(weekStartFromQuery("2026-02-30", today)).toBe(todayWeek);
  });

  it("falls back to today's week when given null", () => {
    const today = "2026-09-08";
    const todayWeek = "2026-09-07";
    expect(weekStartFromQuery(null, today)).toBe(todayWeek);
  });

  it("falls back to today's week when given a garbage string", () => {
    const today = "2026-09-08";
    const todayWeek = "2026-09-07";
    expect(weekStartFromQuery("not-a-date", today)).toBe(todayWeek);
  });
});

describe("isValidIsoMonth", () => {
  it("accepts a valid month", () => {
    expect(isValidIsoMonth("2026-09")).toBe(true);
    expect(isValidIsoMonth("2026-01")).toBe(true);
    expect(isValidIsoMonth("2026-12")).toBe(true);
  });

  it("rejects an out-of-range or malformed month", () => {
    expect(isValidIsoMonth("2026-00")).toBe(false);
    expect(isValidIsoMonth("2026-13")).toBe(false);
    expect(isValidIsoMonth("2026-9")).toBe(false);
    expect(isValidIsoMonth("2026-09-01")).toBe(false);
    expect(isValidIsoMonth("not-a-month")).toBe(false);
  });
});

describe("monthFromQuery", () => {
  it("accepts a valid month value as-is", () => {
    expect(monthFromQuery("2026-10", "2026-09-08")).toBe("2026-10");
  });

  it("falls back to today's month when given null, garbage, or an out-of-range month", () => {
    expect(monthFromQuery(null, "2026-09-08")).toBe("2026-09");
    expect(monthFromQuery("garbage", "2026-09-08")).toBe("2026-09");
    expect(monthFromQuery("2026-13", "2026-09-08")).toBe("2026-09");
  });
});

describe("mergeTermDates", () => {
  const current = { startDate: "2026-09-01", endDate: "2026-12-31" };

  it("returns the current pair when patch is empty", () => {
    expect(mergeTermDates(current, {})).toEqual(current);
  });

  it("patches only startDate", () => {
    expect(mergeTermDates(current, { startDate: "2026-08-15" })).toEqual({
      startDate: "2026-08-15",
      endDate: "2026-12-31",
    });
  });

  it("patches only endDate", () => {
    expect(mergeTermDates(current, { endDate: "2027-01-15" })).toEqual({
      startDate: "2026-09-01",
      endDate: "2027-01-15",
    });
  });

  it("patches both dates with a valid order", () => {
    expect(mergeTermDates(current, { startDate: "2026-08-01", endDate: "2027-02-28" })).toEqual({
      startDate: "2026-08-01",
      endDate: "2027-02-28",
    });
  });

  it("returns null when patching only endDate earlier than stored startDate", () => {
    expect(mergeTermDates(current, { endDate: "2026-08-31" })).toBeNull();
  });

  it("returns null when patching both with inverted order", () => {
    expect(mergeTermDates(current, { startDate: "2027-01-01", endDate: "2026-12-31" })).toBeNull();
  });

  it("accepts equal startDate and endDate", () => {
    expect(mergeTermDates(current, { startDate: "2026-09-15", endDate: "2026-09-15" })).toEqual({
      startDate: "2026-09-15",
      endDate: "2026-09-15",
    });
  });
});
