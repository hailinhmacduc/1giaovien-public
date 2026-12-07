import { describe, expect, it } from "vitest";
import {
  addMonthsToDateInput,
  describeDuration,
  describeRemaining,
  durationDays,
  renewalBaseDate,
  vnDateInput,
  vnDateLabel,
  vnDateToIso,
} from "../lib/admin/subscription-dates.js";

describe("admin subscription dates", () => {
  it("reads an instant as the Vietnamese calendar day, not the UTC day", () => {
    // 20:00 UTC on 29/09 is already 03:00 on 30/09 in Vietnam.
    expect(vnDateInput("2026-09-29T20:00:00.000Z")).toBe("2026-09-30");
    expect(vnDateLabel("2026-09-30T14:26:30.657375+00:00")).toBe("30/09/2026");
    expect(vnDateInput(null)).toBe("");
    expect(vnDateLabel(undefined)).toBe("—");
  });

  it("stores an activation from the start of the day and an expiry through its end", () => {
    expect(vnDateToIso("2026-08-30", "start")).toBe("2026-08-29T17:00:00.000Z");
    expect(vnDateToIso("2026-09-30", "end")).toBe("2026-09-30T16:59:59.000Z");
    expect(vnDateInput(vnDateToIso("2026-09-30", "end"))).toBe("2026-09-30");
    expect(vnDateToIso("30/09/2026", "end")).toBeNull();
  });

  it("adds calendar months and clamps to the end of shorter months", () => {
    expect(addMonthsToDateInput("2026-09-30", 1)).toBe("2026-10-30");
    expect(addMonthsToDateInput("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsToDateInput("2026-11-15", 3)).toBe("2027-02-15");
    expect(addMonthsToDateInput("2026-09-30", 12)).toBe("2027-09-30");
  });

  it("describes the plan length in months, years and leftover days", () => {
    expect(describeDuration("2026-08-30", "2026-09-30")).toBe("1 tháng");
    expect(durationDays("2026-08-30", "2026-09-30")).toBe(31);
    expect(describeDuration("2026-08-30", "2027-10-30")).toBe("1 năm 2 tháng");
    expect(describeDuration("2026-08-30", "2026-10-04")).toBe("1 tháng 4 ngày");
    expect(describeDuration("2026-09-01", "2026-09-21")).toBe("20 ngày");
    expect(describeDuration("2026-09-30", "2026-09-30")).toBeNull();
  });

  it("counts remaining or overdue days against Vietnamese today", () => {
    const now = new Date("2026-09-13T09:49:00.000Z");
    expect(describeRemaining("2026-09-30T14:26:30.000Z", now)).toBe("Còn 17 ngày");
    expect(describeRemaining("2026-09-13T16:59:59.000Z", now)).toBe("Hết hạn hôm nay");
    expect(describeRemaining("2026-09-10T16:59:59.000Z", now)).toBe("Đã hết hạn 3 ngày");
    expect(describeRemaining(null, now)).toBeNull();
  });

  it("renews from the current expiry while it is ahead, otherwise from today", () => {
    const now = new Date("2026-09-13T09:49:00.000Z");
    expect(renewalBaseDate("2026-09-30", now)).toBe("2026-09-30");
    expect(renewalBaseDate("2026-09-01", now)).toBe("2026-09-13");
    expect(renewalBaseDate("", now)).toBe("2026-09-13");
  });
});
