import { describe, expect, it } from "vitest";

import { resolveSubscriptionStatus } from "../lib/admin/subscription-status.js";

const NOW = Date.parse("2026-09-04T08:00:00.000Z");

describe("admin subscription status", () => {
  it("treats a passed expiry as expired even while the stored status says active", () => {
    expect(resolveSubscriptionStatus("active", "2026-09-04T01:00:00.000Z", NOW)).toBe("expired");
    expect(resolveSubscriptionStatus("active", "2026-09-04T08:00:00.000Z", NOW)).toBe("expired");
  });

  it("keeps an unexpired or open-ended subscription active", () => {
    expect(resolveSubscriptionStatus("active", "2026-10-04T08:00:00.000Z", NOW)).toBe("active");
    expect(resolveSubscriptionStatus("active", null, NOW)).toBe("active");
    expect(resolveSubscriptionStatus("active", "not-a-date", NOW)).toBe("active");
  });

  it("never overrides a status an Admin set by hand", () => {
    expect(resolveSubscriptionStatus("paused", "2026-10-04T08:00:00.000Z", NOW)).toBe("paused");
    expect(resolveSubscriptionStatus("expired", null, NOW)).toBe("expired");
  });
});
