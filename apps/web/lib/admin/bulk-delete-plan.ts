/**
 * Shared rules of an Admin bulk deletion. Bulk deletion only ever queues the
 * accounts (locked now, purged after the grace period, restorable until then);
 * there is deliberately no bulk "purge now".
 */
export const BULK_DELETE_MAX_ACCOUNTS = 200;

export type AdminBulkDeleteSkipReason = "not_found" | "already_pending" | "primary_admin";

export type AdminBulkDeleteResult<Account = unknown> =
  | { userId: string; status: "queued"; account: Account }
  | { userId: string; status: "skipped"; reason: AdminBulkDeleteSkipReason; email?: string }
  | { userId: string; status: "failed"; email?: string };

/**
 * Typing a word, not clicking twice, is what confirms a destructive batch.
 * Accepts "XOA" or "XÓA" in any case so a Vietnamese keyboard is not a trap.
 */
export function isBulkDeleteConfirmation(value: string): boolean {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toUpperCase() === "XOA";
}
