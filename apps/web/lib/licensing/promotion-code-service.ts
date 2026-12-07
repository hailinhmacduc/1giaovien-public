import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { hashActivationCode, normalizePromotionCode, type SubscriptionPlan } from "./account-entitlement.js";

export type PromotionCodeRedemption = {
  plan: SubscriptionPlan;
  durationDays: number;
  startsAt: string;
  expiresAt: string;
};

export type PromotionCodeRedemptionErrorCode =
  | "promotion_unauthorized"
  | "promotion_code_invalid"
  | "promotion_code_already_used"
  | "promotion_account_not_activated"
  | "promotion_code_exhausted";

export class PromotionCodeRedemptionError extends Error {
  constructor(readonly code: PromotionCodeRedemptionErrorCode) {
    super(code);
    this.name = "PromotionCodeRedemptionError";
  }
}

type PromotionRow = {
  plan?: unknown;
  duration_days?: unknown;
  starts_at?: unknown;
  expires_at?: unknown;
};

function rpcCode(error: { code?: unknown; message?: unknown } | null | undefined): PromotionCodeRedemptionErrorCode | null {
  const message = typeof error?.message === "string" ? error.message : "";
  if (/promotion_(?:unauthorized|code_invalid|code_already_used|code_exhausted|account_not_activated)/u.test(message)) {
    return message.match(/promotion_(?:unauthorized|code_invalid|code_already_used|code_exhausted|account_not_activated)/u)?.[0] as PromotionCodeRedemptionErrorCode;
  }
  if (error?.code === "42501") return "promotion_unauthorized";
  if (error?.code === "22023") return "promotion_code_invalid";
  return null;
}

function validPlan(value: unknown): value is SubscriptionPlan {
  return value === "free" || value === "lite" || value === "medium" || value === "pro" || value === "max";
}

/** Redeems only the hash. The same code can be redeemed by many users, but the RPC enforces one redemption per user. */
export async function redeemPromotionCode(db: SupabaseClient, userId: string, rawCode: unknown): Promise<PromotionCodeRedemption> {
  const normalized = normalizePromotionCode(rawCode);
  if (!normalized) throw new PromotionCodeRedemptionError("promotion_code_invalid");
  const result = await db.rpc("redeem_account_promotion_code", { p_code_hash: hashActivationCode(normalized) });
  if (result.error) {
    const code = rpcCode(result.error);
    if (code) throw new PromotionCodeRedemptionError(code);
    throw result.error;
  }
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as PromotionRow | null;
  if (!row || !validPlan(row.plan) || !Number.isInteger(Number(row.duration_days)) || typeof row.starts_at !== "string" || typeof row.expires_at !== "string") {
    throw new Error("promotion_redemption_invalid_response");
  }
  void userId; // The authenticated RPC derives auth.uid(); keeping the argument documents the boundary.
  return {
    plan: row.plan,
    durationDays: Number(row.duration_days),
    startsAt: row.starts_at,
    expiresAt: row.expires_at,
  };
}
