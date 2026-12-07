import { describe, expect, it } from "vitest";

import { vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  hasActiveSubscription,
  normalizeActivationCode,
  hashActivationCode,
  planLabel,
  type SubscriptionSnapshot,
} from "../lib/licensing/account-entitlement.js";

const now = new Date("2026-08-29T00:00:00.000Z");

function snapshot(overrides: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot {
  return {
    plan: "free",
    status: "active",
    startsAt: "2026-08-01T00:00:00.000Z",
    expiresAt: null,
    ...overrides,
  };
}

describe("account entitlement", () => {
  it("uses the public pricing names for legacy compatibility plans", () => {
    expect(planLabel("medium")).toBe("Standard");
    expect(planLabel("max")).toBe("Team");
  });

  it("blocks a missing/free subscription while trial access is disabled", () => {
    expect(hasActiveSubscription(null, now)).toBe(false);
    expect(hasActiveSubscription(snapshot(), now)).toBe(false);
  });

  it("allows every paid plan while active and within its expiry", () => {
    for (const plan of ["lite", "medium", "pro", "max"] as const) {
      expect(hasActiveSubscription(snapshot({ plan, expiresAt: "2026-09-29T00:00:00.000Z" }), now)).toBe(true);
    }
  });

  it("blocks paused and expired subscriptions", () => {
    expect(hasActiveSubscription(snapshot({ plan: "pro", status: "paused" }), now)).toBe(false);
    expect(hasActiveSubscription(snapshot({ plan: "pro", expiresAt: "2026-08-28T23:59:59.000Z" }), now)).toBe(false);
  });
});

describe("activation code normalization", () => {
  it("normalizes copy-pasted codes without retaining whitespace", () => {
    expect(normalizeActivationCode("  1gv-lite-ABC123  ")).toBe("1GV-LITE-ABC123");
    expect(normalizeActivationCode("1GV LITE ABC123")).toBe("1GVLITEABC123");
  });

  it("rejects malformed or oversized input", () => {
    expect(normalizeActivationCode("short")).toBeNull();
    expect(normalizeActivationCode("not valid! code")).toBeNull();
    expect(normalizeActivationCode("A".repeat(129))).toBeNull();
  });

  it("hashes the normalized code rather than exposing the plaintext", () => {
    const normalized = normalizeActivationCode("1gv-lite-ABC123")!;
    expect(hashActivationCode(normalized)).toMatch(/^[a-f0-9]{64}$/);
    expect(hashActivationCode(normalized)).not.toContain(normalized);
  });
});
