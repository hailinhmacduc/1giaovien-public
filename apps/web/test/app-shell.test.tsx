import { describe, expect, it } from "vitest";

import { resolveSubscriptionView, shouldRedirectToProfileSetup, shouldShowSubscriptionGate } from "../components/app-shell.js";

describe("app shell profile setup gate", () => {
  it("redirects incomplete profiles away from every app route except settings", () => {
    expect(shouldRedirectToProfileSetup("/dashboard", true)).toBe(true);
    expect(shouldRedirectToProfileSetup("/lessons/new", true)).toBe(true);
    expect(shouldRedirectToProfileSetup("/settings", true)).toBe(false);
  });

  it("leaves completed profiles on their requested route", () => {
    expect(shouldRedirectToProfileSetup("/dashboard", false)).toBe(false);
  });

  it("shows a blocking license gate after profile setup, but not during setup or demo", () => {
    expect(shouldShowSubscriptionGate("/dashboard", false, true, false)).toBe(true);
    expect(shouldShowSubscriptionGate("/dashboard", true, true, false)).toBe(false);
    expect(shouldShowSubscriptionGate("/settings", true, true, false)).toBe(false);
    expect(shouldShowSubscriptionGate("/dashboard", false, true, true)).toBe(false);
    expect(shouldShowSubscriptionGate("/dashboard", false, false, false)).toBe(false);
  });
});

describe("app shell subscription refresh", () => {
  it("uses the live billing response so an Admin upgrade replaces the server snapshot", () => {
    expect(resolveSubscriptionView(
      { plan: "LITE", hasAccess: true, expiresAt: "2026-09-01T00:00:00.000Z", quotas: [] },
      { plan: "PRO", hasAccess: true, expiresAt: "2026-09-30T00:00:00.000Z", quotas: [] },
    )).toEqual({ plan: "PRO", hasAccess: true, expiresAt: "2026-09-30T00:00:00.000Z", quotas: [] });
  });
});
