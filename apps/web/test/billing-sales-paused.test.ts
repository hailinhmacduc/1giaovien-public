import { describe, expect, it, vi } from "vitest";
import { quoteBilling } from "../lib/billing/service.js";
import { firstPurchasablePlan, getListPrice, getPlan, isPlanSalesPaused } from "../lib/billing/catalog.js";

describe("plans paused during the sale", () => {
  it.each(["LITE", "STANDARD"] as const)("refuses to quote %s before touching the database", async (planKey) => {
    const from = vi.fn();
    const db = { from } as never;

    await expect(quoteBilling(db, { planKey, billingCycle: "MONTHLY" }, "user-1")).rejects.toMatchObject({ code: "PLAN_SALES_PAUSED", status: 409 });
    await expect(quoteBilling(db, { planKey, billingCycle: "ANNUAL" }, "user-1")).rejects.toMatchObject({ code: "PLAN_SALES_PAUSED" });
    expect(from).not.toHaveBeenCalled();
  });

  it("keeps Pro and Team purchasable and routes paused plans to Pro", () => {
    expect(isPlanSalesPaused("PRO")).toBe(false);
    expect(isPlanSalesPaused("TEAM")).toBe(false);
    expect(firstPurchasablePlan("LITE")).toBe("PRO");
    expect(firstPurchasablePlan("STANDARD")).toBe("PRO");
    expect(firstPurchasablePlan("TEAM")).toBe("TEAM");
  });

  it("only shows a struck-through list price when it is above the sale price", () => {
    expect(getListPrice(getPlan("PRO"), "monthly")).toBe(249_000);
    expect(getListPrice(getPlan("TEAM"), "annual")).toBe(4_790_000);
    expect(getListPrice(getPlan("LITE"), "monthly")).toBeNull();
  });
});
