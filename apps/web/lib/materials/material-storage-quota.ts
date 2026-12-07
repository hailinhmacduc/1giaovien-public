import type { SupabaseClient } from "@supabase/supabase-js";
import { getPlan, type PlanKey } from "../billing/catalog.js";

/**
 * Private material storage is a balance, not a per-period meter: it is the sum
 * of what an account currently keeps in the library, so it is measured against
 * `source_documents` directly instead of the billing quota buckets that reset
 * every cycle. An account without an active subscription stores nothing.
 */
export const NO_PLAN_STORAGE_BYTES = 0;

export interface MaterialStorageQuota {
  plan: PlanKey | null;
  limitBytes: number;
  usedBytes: number;
  remainingBytes: number;
}

export type MaterialStorageDecision =
  | { ok: true }
  | { ok: false; reason: "plan_excluded" | "quota_exceeded" };

export function materialStorageLimitBytes(plan: PlanKey | null): number {
  return plan === null ? NO_PLAN_STORAGE_BYTES : getPlan(plan).storageBytes;
}

export function evaluateMaterialStorage(quota: MaterialStorageQuota, incomingBytes: number): MaterialStorageDecision {
  if (quota.limitBytes <= 0) return { ok: false, reason: "plan_excluded" };
  if (quota.usedBytes + incomingBytes > quota.limitBytes) return { ok: false, reason: "quota_exceeded" };
  return { ok: true };
}

export function toMaterialStorageQuota(plan: PlanKey | null, usedBytes: number): MaterialStorageQuota {
  const limitBytes = materialStorageLimitBytes(plan);
  return { plan, limitBytes, usedBytes, remainingBytes: Math.max(0, limitBytes - usedBytes) };
}

/**
 * Bytes the user personally keeps in the library. A Team library is shared for
 * reading, but every seat is charged only for the files it uploaded.
 */
export async function readMaterialStorageUsedBytes(db: SupabaseClient, userId: string): Promise<number> {
  const { data, error } = await db
    .from("source_documents")
    .select("size_bytes")
    .eq("uploaded_by_user_id", userId);
  if (error) throw error;
  return (data ?? []).reduce((total, row) => total + Number((row as { size_bytes: unknown }).size_bytes ?? 0), 0);
}
