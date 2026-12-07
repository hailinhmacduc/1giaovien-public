import { describe, expect, it } from "vitest";
import { mergePromotionGrants, type PromotionGrantSnapshot } from "../lib/licensing/account-entitlement.js";

const base = {
  userId: "teacher-1",
  plan: "medium" as const,
  status: "active" as const,
  startsAt: "2026-09-01T00:00:00.000Z",
  expiresAt: "2026-09-30T00:00:00.000Z",
  hasAccess: true,
  isAdmin: false,
};

describe("promotion entitlement overlay", () => {
  it("raises an active Standard entitlement to Pro without shortening its paid expiry", () => {
    const grant: PromotionGrantSnapshot = { plan: "pro", startsAt: "2026-09-17T00:00:00.000Z", expiresAt: "2026-10-30T00:00:00.000Z" };
    expect(mergePromotionGrants(base, [grant], new Date("2026-09-20T00:00:00.000Z"))).toMatchObject({ plan: "pro", expiresAt: "2026-10-30T00:00:00.000Z", hasAccess: true });
  });

  it("ignores grants for an account without an active base entitlement", () => {
    const grant: PromotionGrantSnapshot = { plan: "pro", startsAt: "2026-09-17T00:00:00.000Z", expiresAt: "2026-10-30T00:00:00.000Z" };
    expect(mergePromotionGrants({ ...base, hasAccess: false, plan: "free", status: "missing", expiresAt: null }, [grant], new Date("2026-09-20T00:00:00.000Z"))).toMatchObject({ plan: "free", hasAccess: false, expiresAt: null });
  });
});
