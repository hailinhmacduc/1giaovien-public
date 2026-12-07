import {
  PRICING_CATALOG,
  type AccessMode,
  type PlanKey,
} from "./catalog.js";

export type ApiBillingCycle = "MONTHLY" | "ANNUAL";
export type PlanChangeTiming = "IMMEDIATE" | "NEXT_PERIOD";
export type PromoStatus = "ACTIVE" | "DISABLED";
export type PromoDiscountType = "PERCENT" | "FIXED";

const PLAN_RANK: Record<PlanKey, number> = { LITE: 1, STANDARD: 2, PRO: 3, TEAM: 4 };

/**
 * SePay purchases are prepaid. Upgrades unlock immediately; renewals,
 * downgrades, and annual-to-monthly changes preserve the already-paid period.
 */
export function getPlanChangeTiming(
  currentPlan: PlanKey,
  currentCycle: ApiBillingCycle,
  targetPlan: PlanKey,
  targetCycle: ApiBillingCycle,
): PlanChangeTiming {
  if (PLAN_RANK[targetPlan] > PLAN_RANK[currentPlan]) return "IMMEDIATE";
  if (targetPlan === currentPlan && currentCycle === "MONTHLY" && targetCycle === "ANNUAL") return "IMMEDIATE";
  return "NEXT_PERIOD";
}

export interface PromoRule {
  code: string;
  status: PromoStatus;
  discountType: PromoDiscountType;
  discountValue: number;
  maxDiscountAmount: number | null;
  validFrom: string | null;
  validUntil: string | null;
  maxRedemptions: number | null;
  perUserLimit: number | null;
  eligiblePlans: PlanKey[] | null;
  eligibleCycles: ApiBillingCycle[] | null;
  minimumAmount: number;
  firstPurchaseOnly: boolean;
}

export function normalizePromoCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{1,63}$/u.test(normalized)) return null;
  return normalized;
}

export function isPromoEligible(
  rule: PromoRule,
  amount: number,
  planKey: PlanKey,
  cycle: ApiBillingCycle,
  now = new Date(),
): { ok: true } | { ok: false; reason: string } {
  if (rule.status !== "ACTIVE") return { ok: false, reason: "PROMO_DISABLED" };
  if (rule.validFrom && now < new Date(rule.validFrom)) return { ok: false, reason: "PROMO_NOT_STARTED" };
  if (rule.validUntil && now >= new Date(rule.validUntil)) return { ok: false, reason: "PROMO_EXPIRED" };
  if (rule.eligiblePlans && !rule.eligiblePlans.includes(planKey)) return { ok: false, reason: "PROMO_INELIGIBLE_PLAN" };
  if (rule.eligibleCycles && !rule.eligibleCycles.includes(cycle)) return { ok: false, reason: "PROMO_INELIGIBLE_CYCLE" };
  if (amount < rule.minimumAmount) return { ok: false, reason: "PROMO_MINIMUM_NOT_MET" };
  return { ok: true };
}

export function calculatePromoDiscount(
  amount: number,
  rule: PromoRule,
  now = new Date(),
): { discountAmount: number; finalAmount: number } {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("INVALID_AMOUNT");
  const raw = rule.discountType === "PERCENT"
    ? Math.floor((amount * rule.discountValue) / 100)
    : Math.floor(rule.discountValue);
  const capped = rule.maxDiscountAmount === null ? raw : Math.min(raw, rule.maxDiscountAmount);
  const discountAmount = Math.max(0, Math.min(amount, capped));
  return { discountAmount, finalAmount: Math.max(0, amount - discountAmount) };
}

/** Calendar-anchored period end; Aug 18 + one month is Sep 18, not Sep 1. */
export function getBillingPeriodEnd(start: Date, cycle: ApiBillingCycle): Date {
  const result = new Date(start.getTime());
  if (cycle === "ANNUAL") {
    result.setUTCFullYear(result.getUTCFullYear() + 1);
    return result;
  }
  const targetYear = result.getUTCFullYear();
  const targetMonth = result.getUTCMonth() + 1;
  const originalDay = result.getUTCDate();
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  result.setUTCDate(1);
  result.setUTCFullYear(targetYear);
  result.setUTCMonth(targetMonth);
  result.setUTCDate(Math.min(originalDay, lastDay));
  return result;
}

/**
 * Converts the unused value of the current prepaid period into time on the
 * target plan. The database repeats this calculation inside the activation
 * transaction; this helper keeps the customer-facing quote and its tests
 * aligned with the server-authoritative policy.
 */
export function calculateProratedCreditSeconds(input: {
  sourcePaidAmount: number;
  sourcePeriodStart: Date;
  sourcePeriodEnd: Date;
  asOf: Date;
  targetPriceAmount: number;
  targetCycleStart: Date;
  targetCycleEnd: Date;
}): number {
  const sourceCycleSeconds = (input.sourcePeriodEnd.getTime() - input.sourcePeriodStart.getTime()) / 1000;
  const remainingSeconds = Math.max(0, (input.sourcePeriodEnd.getTime() - input.asOf.getTime()) / 1000);
  const targetCycleSeconds = (input.targetCycleEnd.getTime() - input.targetCycleStart.getTime()) / 1000;
  if (
    !Number.isSafeInteger(input.sourcePaidAmount)
    || input.sourcePaidAmount < 0
    || !Number.isSafeInteger(input.targetPriceAmount)
    || input.targetPriceAmount <= 0
    || sourceCycleSeconds <= 0
    || targetCycleSeconds <= 0
  ) return 0;
  return Math.max(
    0,
    Math.floor((input.sourcePaidAmount * remainingSeconds * targetCycleSeconds) / (sourceCycleSeconds * input.targetPriceAmount)),
  );
}

const MODE_BY_PLAN: Record<PlanKey, Partial<Record<string, AccessMode>>> = {
  LITE: {
    "lesson_plan.create_ai": "ENABLED",
    "slide.create_ai": "ENABLED",
    "sgk.reference": "DISABLED",
    "worksheet.create": "DISABLED",
    "test.create": "DISABLED",
    "homeroom.smart": "DISABLED",
    "class.analytics.ai": "DISABLED",
    "differentiation.ai": "DISABLED",
    "pptx.advanced": "DISABLED",
    "team.workspace": "DISABLED",
    "team.shared_library": "DISABLED",
    "store.pro_included": "DISABLED",
  },
  STANDARD: {
    "lesson_plan.create_ai": "ENABLED",
    "slide.create_ai": "ENABLED",
    "sgk.reference": "ENABLED",
    "worksheet.create": "DEMO_ONLY",
    "test.create": "DEMO_ONLY",
    "homeroom.smart": "DEMO_ONLY",
    "class.analytics.ai": "DEMO_ONLY",
    "differentiation.ai": "DEMO_ONLY",
    "pptx.advanced": "DEMO_ONLY",
    "team.workspace": "DISABLED",
    "team.shared_library": "DISABLED",
    "store.pro_included": "DISABLED",
  },
  PRO: {
    "lesson_plan.create_ai": "ENABLED",
    "slide.create_ai": "ENABLED",
    "sgk.reference": "ENABLED",
    "worksheet.create": "ENABLED",
    "test.create": "ENABLED",
    "homeroom.smart": "ENABLED",
    "class.analytics.ai": "ENABLED",
    "differentiation.ai": "ENABLED",
    "pptx.advanced": "ENABLED",
    "team.workspace": "DISABLED",
    "team.shared_library": "DISABLED",
    "store.pro_included": "ENABLED",
  },
  TEAM: {
    "lesson_plan.create_ai": "ENABLED",
    "slide.create_ai": "ENABLED",
    "sgk.reference": "ENABLED",
    "worksheet.create": "ENABLED",
    "test.create": "ENABLED",
    "homeroom.smart": "ENABLED",
    "class.analytics.ai": "ENABLED",
    "differentiation.ai": "ENABLED",
    "pptx.advanced": "ENABLED",
    "team.workspace": "ENABLED",
    "team.shared_library": "ENABLED",
    "store.pro_included": "ENABLED",
  },
};

export function getEntitlementMode(planKey: PlanKey, featureKey: string): AccessMode {
  return MODE_BY_PLAN[planKey][featureKey] ?? "DISABLED";
}

export function getQuotaDefinition(planKey: PlanKey, meterKey: "lesson_plan_ai" | "slide_ai"):
  { limit: number; scope: "USER" | "TEAM"; tier?: "BASIC" } {
  const plan = PRICING_CATALOG.find((item) => item.key === planKey);
  if (!plan) throw new Error("UNKNOWN_PLAN");
  const limit = meterKey === "lesson_plan_ai"
    ? ({ LITE: 2, STANDARD: 3, PRO: 30, TEAM: 100 } as const)[planKey]
    : ({ LITE: 1, STANDARD: 3, PRO: 15, TEAM: 50 } as const)[planKey];
  return { limit, scope: planKey === "TEAM" ? "TEAM" : "USER", ...(meterKey === "slide_ai" && planKey === "LITE" ? { tier: "BASIC" as const } : {}) };
}

export function isValidPlanKey(value: unknown): value is PlanKey {
  return typeof value === "string" && PRICING_CATALOG.some((plan) => plan.key === value);
}

export function isValidApiCycle(value: unknown): value is ApiBillingCycle {
  return value === "MONTHLY" || value === "ANNUAL";
}
