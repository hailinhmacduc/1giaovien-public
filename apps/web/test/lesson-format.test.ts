import { describe, expect, it } from "vitest";
import { formatUpdatedAt } from "../lib/lesson-format";

// lesson_plans.updated_at is a Postgres timestamptz (stored in UTC). The library
// list renders in a Server Component, so the format must pin Vietnam time
// (UTC+7, no DST) rather than inherit the server's timezone — otherwise a UTC
// production host shows times 7 hours behind Vietnam.
describe("formatUpdatedAt", () => {
  it("renders a UTC timestamp in Vietnam time (UTC+7), independent of the host timezone", () => {
    // 2026-08-17T09:23:00Z is 16:23 the same calendar day in Asia/Ho_Chi_Minh.
    const formatted = formatUpdatedAt("2026-08-17T09:23:00Z");
    expect(formatted).toContain("16:23");
    expect(formatted).toContain("17/8");
  });

  it("rolls to the next Vietnam day when the UTC instant is late evening", () => {
    // 2026-08-16T20:00:00Z is 03:00 on 2026-08-17 in Vietnam.
    const formatted = formatUpdatedAt("2026-08-16T20:00:00Z");
    expect(formatted).toContain("03:00");
    expect(formatted).toContain("17/8");
  });
});
