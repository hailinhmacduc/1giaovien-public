/**
 * Pure rules of an Admin bulk renewal, shared by the API (which writes) and
 * the confirmation dialog (which previews the same dates before sending).
 */
import type { AdminAccount, AdminAccountPatch } from "./admin-account-service.js";
import { addMonthsToDateInput, renewalBaseDate, vnDateInput, vnDateToIso } from "./subscription-dates.js";

export const BULK_RENEW_MONTHS = [1, 3, 6, 12] as const;
export const BULK_RENEW_MAX_ACCOUNTS = 200;

export type BulkRenewMonths = (typeof BULK_RENEW_MONTHS)[number];

export type AdminBulkRenewInput =
  | { userIds: string[]; mode: "extend"; months: BulkRenewMonths }
  | { userIds: string[]; mode: "set"; expiresOn: string };

export type AdminBulkRenewSkipReason = "not_found" | "free_plan" | "pending_deletion" | "expiry_before_start";

export type AdminBulkRenewResult =
  | { userId: string; status: "renewed"; account: AdminAccount; previousExpiresAt: string | null }
  | { userId: string; status: "skipped"; reason: AdminBulkRenewSkipReason; email?: string }
  | { userId: string; status: "failed"; email?: string };

/**
 * The per-account patch a bulk renewal writes. A plan that already lapsed is
 * re-activated from today, so its monthly quota restarts instead of staying
 * anchored on an activation day months in the past; a running plan keeps its
 * activation day and only moves the expiry.
 */
export function bulkRenewPatch(account: AdminAccount, input: AdminBulkRenewInput, now: Date = new Date()): AdminAccountPatch | AdminBulkRenewSkipReason {
  if (account.plan === "free") return "free_plan";
  if (account.purgeAfter) return "pending_deletion";

  const lapsed = !account.expiresAt || Date.parse(account.expiresAt) <= now.getTime();
  const today = vnDateInput(now.toISOString());
  const expiresOn = input.mode === "extend"
    ? addMonthsToDateInput(renewalBaseDate(vnDateInput(account.expiresAt), now), input.months)
    : input.expiresOn;
  const startsOn = lapsed ? today : vnDateInput(account.startsAt);
  if (startsOn && expiresOn <= startsOn) return "expiry_before_start";

  const patch: AdminAccountPatch = { subscriptionStatus: "active", expiresAt: vnDateToIso(expiresOn, "end") };
  if (lapsed) patch.startsAt = vnDateToIso(today, "start") ?? undefined;
  return patch;
}
