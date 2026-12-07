import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));

import { redeemPromotionCode } from "../lib/licensing/promotion-code-service.js";
import { hashActivationCode, normalizePromotionCode } from "../lib/licensing/account-entitlement.js";

function createDb(result: { data?: unknown; error?: { message?: string; code?: string } }) {
  const rpc = vi.fn().mockResolvedValue(result);
  return { db: { rpc } as unknown as SupabaseClient, rpc };
}

describe("redeeming an Admin-chosen promotion code", () => {
  it("accepts a short code an Admin typed and redeems it by hash", async () => {
    const { db, rpc } = createDb({ data: [{ plan: "pro", duration_days: 30, starts_at: "2026-09-20T00:00:00.000Z", expires_at: "2026-10-20T00:00:00.000Z" }] });
    const redemption = await redeemPromotionCode(db, "user-1", " 1gvzalo ");
    expect(rpc).toHaveBeenCalledWith("redeem_account_promotion_code", { p_code_hash: hashActivationCode("1GVZALO") });
    expect(redemption.plan).toBe("pro");
  });

  it("reports an exhausted code instead of a generic failure", async () => {
    const { db } = createDb({ error: { message: "promotion_code_exhausted", code: "P0001" } });
    await expect(redeemPromotionCode(db, "user-1", "1GVZALO")).rejects.toMatchObject({ code: "promotion_code_exhausted" });
  });

  it("still rejects a code too short to type by accident", () => {
    expect(normalizePromotionCode("1GV")).toBeNull();
    expect(normalizePromotionCode("1GV ZALO")).toBe("1GVZALO");
  });
});
