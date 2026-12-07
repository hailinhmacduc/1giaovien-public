import { describe, expect, it } from "vitest";
import {
  calculateProratedCreditSeconds,
  calculatePromoDiscount,
  getBillingPeriodEnd,
  getPlanChangeTiming,
  getEntitlementMode,
  getQuotaDefinition,
  isPromoEligible,
  normalizePromoCode,
  type PromoRule,
} from "../lib/billing/domain.js";

const proRule: PromoRule = {
  code: "TEACHER10",
  status: "ACTIVE",
  discountType: "PERCENT",
  discountValue: 10,
  maxDiscountAmount: null,
  validFrom: "2026-01-01T00:00:00.000Z",
  validUntil: "2026-12-31T23:59:59.000Z",
  maxRedemptions: null,
  perUserLimit: 1,
  eligiblePlans: ["PRO"],
  eligibleCycles: ["MONTHLY"],
  minimumAmount: 0,
  firstPurchaseOnly: false,
};

describe("billing domain", () => {
  it("normalizes promo codes at the server boundary", () => {
    expect(normalizePromoCode("  teacher10 ")).toBe("TEACHER10");
    expect(normalizePromoCode("---")).toBeNull();
  });

  it("calculates an integer VND discount and never makes the final negative", () => {
    expect(calculatePromoDiscount(249_000, proRule, new Date("2026-08-30T00:00:00.000Z"))).toEqual({
      discountAmount: 24_900,
      finalAmount: 224_100,
    });
    expect(calculatePromoDiscount(5_000, { ...proRule, discountValue: 100 }, new Date("2026-08-30T00:00:00.000Z"))).toEqual({
      discountAmount: 5_000,
      finalAmount: 0,
    });
  });

  it("keeps a monthly period anchored to the activation day", () => {
    expect(getBillingPeriodEnd(new Date("2026-08-18T08:00:00.000Z"), "MONTHLY").toISOString()).toBe("2026-09-18T08:00:00.000Z");
  });

  it("converts unused prepaid value into target-plan time", () => {
    const creditSeconds = calculateProratedCreditSeconds({
      sourcePaidAmount: 99_000,
      sourcePeriodStart: new Date("2026-09-01T00:00:00.000Z"),
      sourcePeriodEnd: new Date("2026-10-01T00:00:00.000Z"),
      asOf: new Date("2026-09-16T00:00:00.000Z"),
      targetPriceAmount: 149_000,
      targetCycleStart: new Date("2026-09-16T00:00:00.000Z"),
      targetCycleEnd: new Date("2026-10-16T00:00:00.000Z"),
    });
    expect(creditSeconds).toBe(861_100);
    expect(creditSeconds / 86_400).toBeCloseTo(9.97, 2);
  });

  it("uses the actual annual calendar duration and never credits expired time", () => {
    expect(calculateProratedCreditSeconds({
      sourcePaidAmount: 2_388_000,
      sourcePeriodStart: new Date("2028-01-01T00:00:00.000Z"),
      sourcePeriodEnd: new Date("2029-01-01T00:00:00.000Z"),
      asOf: new Date("2028-07-02T00:00:00.000Z"),
      targetPriceAmount: 1_490_000,
      targetCycleStart: new Date("2028-07-02T00:00:00.000Z"),
      targetCycleEnd: new Date("2029-07-02T00:00:00.000Z"),
    })).toBeGreaterThan(0);
    expect(calculateProratedCreditSeconds({
      sourcePaidAmount: 99_000,
      sourcePeriodStart: new Date("2026-09-01T00:00:00.000Z"),
      sourcePeriodEnd: new Date("2026-10-01T00:00:00.000Z"),
      asOf: new Date("2026-10-02T00:00:00.000Z"),
      targetPriceAmount: 149_000,
      targetCycleStart: new Date("2026-10-02T00:00:00.000Z"),
      targetCycleEnd: new Date("2026-11-02T00:00:00.000Z"),
    })).toBe(0);
  });

  it("starts upgrades now but queues prepaid renewals and downgrades for the next period", () => {
    expect(getPlanChangeTiming("PRO", "MONTHLY", "TEAM", "MONTHLY")).toBe("IMMEDIATE");
    expect(getPlanChangeTiming("PRO", "MONTHLY", "PRO", "ANNUAL")).toBe("IMMEDIATE");
    expect(getPlanChangeTiming("PRO", "MONTHLY", "PRO", "MONTHLY")).toBe("NEXT_PERIOD");
    expect(getPlanChangeTiming("PRO", "ANNUAL", "PRO", "MONTHLY")).toBe("NEXT_PERIOD");
    expect(getPlanChangeTiming("PRO", "MONTHLY", "LITE", "MONTHLY")).toBe("NEXT_PERIOD");
  });

  it("maps plan access modes without trusting client UI state", () => {
    expect(getEntitlementMode("LITE", "worksheet.create")).toBe("DISABLED");
    expect(getEntitlementMode("STANDARD", "worksheet.create")).toBe("DEMO_ONLY");
    expect(getEntitlementMode("PRO", "worksheet.create")).toBe("ENABLED");
    expect(getEntitlementMode("TEAM", "team.workspace")).toBe("ENABLED");
  });

  it("enables Store Pro-included access only for Pro and Team plans", () => {
    expect(getEntitlementMode("LITE", "store.pro_included")).toBe("DISABLED");
    expect(getEntitlementMode("STANDARD", "store.pro_included")).toBe("DISABLED");
    expect(getEntitlementMode("PRO", "store.pro_included")).toBe("ENABLED");
    expect(getEntitlementMode("TEAM", "store.pro_included")).toBe("ENABLED");
  });

  it("keeps the monthly quota matrix aligned with each package", () => {
    expect(getQuotaDefinition("LITE", "lesson_plan_ai")).toEqual({ limit: 2, scope: "USER" });
    expect(getQuotaDefinition("LITE", "slide_ai")).toEqual({ limit: 1, scope: "USER", tier: "BASIC" });
    expect(getQuotaDefinition("STANDARD", "lesson_plan_ai")).toEqual({ limit: 3, scope: "USER" });
    expect(getQuotaDefinition("STANDARD", "slide_ai")).toEqual({ limit: 3, scope: "USER" });
    expect(getQuotaDefinition("PRO", "lesson_plan_ai")).toEqual({ limit: 30, scope: "USER" });
    expect(getQuotaDefinition("PRO", "slide_ai")).toEqual({ limit: 15, scope: "USER" });
    expect(getQuotaDefinition("TEAM", "lesson_plan_ai")).toEqual({ limit: 100, scope: "TEAM" });
    expect(getQuotaDefinition("TEAM", "slide_ai")).toEqual({ limit: 50, scope: "TEAM" });
  });

  it("rejects expired and out-of-scope promotions before calculating a quote", () => {
    const now = new Date("2026-08-30T00:00:00.000Z");
    expect(isPromoEligible(proRule, 249_000, "PRO", "MONTHLY", now)).toEqual({ ok: true });
    expect(isPromoEligible({ ...proRule, validUntil: "2026-08-29T23:59:59.000Z" }, 249_000, "PRO", "MONTHLY", now)).toEqual({ ok: false, reason: "PROMO_EXPIRED" });
    expect(isPromoEligible(proRule, 249_000, "STANDARD", "MONTHLY", now)).toEqual({ ok: false, reason: "PROMO_INELIGIBLE_PLAN" });
    expect(isPromoEligible(proRule, 249_000, "PRO", "ANNUAL", now)).toEqual({ ok: false, reason: "PROMO_INELIGIBLE_CYCLE" });
  });
});
