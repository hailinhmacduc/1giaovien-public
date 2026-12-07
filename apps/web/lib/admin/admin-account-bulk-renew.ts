import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AdminAccountServiceError,
  getAdminAccountForActor,
  updateAdminAccount,
  type AdminAccount,
} from "./admin-account-service.js";
import {
  BULK_RENEW_MAX_ACCOUNTS,
  BULK_RENEW_MONTHS,
  bulkRenewPatch,
  type AdminBulkRenewInput,
  type AdminBulkRenewResult,
  type BulkRenewMonths,
} from "./bulk-renew-plan.js";
import { vnDateToIso } from "./subscription-dates.js";

export type { AdminBulkRenewInput, AdminBulkRenewResult } from "./bulk-renew-plan.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const DATE_INPUT = /^\d{4}-\d{2}-\d{2}$/u;

function isRenewMonths(value: unknown): value is BulkRenewMonths {
  return BULK_RENEW_MONTHS.some((months) => months === value);
}

/** Accepts only a bounded list of account ids plus one renewal rule. */
export function parseAdminBulkRenewInput(value: unknown): AdminBulkRenewInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AdminAccountServiceError("invalid_input");
  const source = value as Record<string, unknown>;
  const allowedKeys = new Set(["userIds", "mode", "months", "expiresOn"]);
  if (Object.keys(source).some((key) => !allowedKeys.has(key))) throw new AdminAccountServiceError("invalid_input");
  if (!Array.isArray(source.userIds) || source.userIds.length === 0 || source.userIds.length > BULK_RENEW_MAX_ACCOUNTS
    || source.userIds.some((id) => typeof id !== "string" || !UUID.test(id))) throw new AdminAccountServiceError("invalid_input");
  const userIds = [...new Set((source.userIds as string[]).map((id) => id.toLowerCase()))];

  if (source.mode === "extend") {
    if (source.expiresOn !== undefined || !isRenewMonths(source.months)) throw new AdminAccountServiceError("invalid_input");
    return { userIds, mode: "extend", months: source.months };
  }
  if (source.mode === "set") {
    if (source.months !== undefined || typeof source.expiresOn !== "string" || !DATE_INPUT.test(source.expiresOn)
      || !vnDateToIso(source.expiresOn, "end")) throw new AdminAccountServiceError("invalid_input");
    return { userIds, mode: "set", expiresOn: source.expiresOn };
  }
  throw new AdminAccountServiceError("invalid_input");
}

/**
 * Renews each account through the same single-account write path as the
 * drawer, one at a time. One account failing never aborts the others; the
 * caller holds the Admin mutation lease for the whole batch.
 */
export async function renewAdminAccounts(
  db: SupabaseClient,
  actorId: string,
  input: AdminBulkRenewInput,
  now: Date = new Date(),
): Promise<AdminBulkRenewResult[]> {
  const results: AdminBulkRenewResult[] = [];
  for (const userId of input.userIds) {
    let account: AdminAccount | null = null;
    try {
      account = await getAdminAccountForActor(db, userId);
      if (!account) {
        results.push({ userId, status: "skipped", reason: "not_found" });
        continue;
      }
      const patch = bulkRenewPatch(account, input, now);
      if (typeof patch === "string") {
        results.push({ userId, status: "skipped", reason: patch, email: account.email });
        continue;
      }
      const updated = await updateAdminAccount(db, actorId, userId, patch);
      results.push({ userId, status: "renewed", account: updated, previousExpiresAt: account.expiresAt });
    } catch (error) {
      if (error instanceof AdminAccountServiceError && error.code === "invalid_input") {
        results.push({ userId, status: "skipped", reason: "expiry_before_start", email: account?.email });
        continue;
      }
      console.error("admin bulk renew failed for account", userId, error);
      results.push({ userId, status: "failed", email: account?.email });
    }
  }
  return results;
}
