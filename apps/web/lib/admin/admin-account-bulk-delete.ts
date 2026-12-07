import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { requestAccountDeletion } from "./admin-account-deletion.js";
import {
  AdminAccountServiceError,
  getAdminAccountForActor,
  withAdminAccountDeletionLease,
  type AdminAccount,
} from "./admin-account-service.js";
import { BULK_DELETE_MAX_ACCOUNTS, isBulkDeleteConfirmation, type AdminBulkDeleteResult } from "./bulk-delete-plan.js";

export type AdminBulkDeleteInput = { userIds: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/**
 * The client must echo the typed confirmation and the exact number of accounts
 * it showed, so a stale or tampered selection cannot grow the batch.
 */
export function parseAdminBulkDeleteInput(value: unknown): AdminBulkDeleteInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AdminAccountServiceError("invalid_input");
  const source = value as Record<string, unknown>;
  const allowedKeys = new Set(["userIds", "confirmation", "confirmCount"]);
  if (Object.keys(source).some((key) => !allowedKeys.has(key))) throw new AdminAccountServiceError("invalid_input");
  if (!Array.isArray(source.userIds) || source.userIds.length === 0 || source.userIds.length > BULK_DELETE_MAX_ACCOUNTS
    || source.userIds.some((id) => typeof id !== "string" || !UUID.test(id))) throw new AdminAccountServiceError("invalid_input");
  const userIds = [...new Set((source.userIds as string[]).map((id) => id.toLowerCase()))];
  if (typeof source.confirmation !== "string" || !isBulkDeleteConfirmation(source.confirmation)
    || source.confirmCount !== userIds.length) throw new AdminAccountServiceError("confirmation_mismatch");
  return { userIds };
}

/**
 * Queues each account through the single-account deletion path, each under
 * its own deletion lease (the database refuses the primary Admin and a busy
 * target there). One account failing never stops the others.
 */
export async function requestAccountDeletions(
  db: SupabaseClient,
  actorId: string,
  input: AdminBulkDeleteInput,
): Promise<AdminBulkDeleteResult<AdminAccount>[]> {
  const results: AdminBulkDeleteResult<AdminAccount>[] = [];
  for (const userId of input.userIds) {
    let account: AdminAccount | null = null;
    try {
      account = await getAdminAccountForActor(db, userId);
      if (!account) {
        results.push({ userId, status: "skipped", reason: "not_found" });
        continue;
      }
      if (account.purgeAfter) {
        results.push({ userId, status: "skipped", reason: "already_pending", email: account.email });
        continue;
      }
      if (userId === actorId || account.role === "Quản trị viên cao nhất") {
        results.push({ userId, status: "skipped", reason: "primary_admin", email: account.email });
        continue;
      }
      const queued = await withAdminAccountDeletionLease(db, actorId, userId, () => requestAccountDeletion(db, actorId, userId));
      results.push({ userId, status: "queued", account: queued });
    } catch (error) {
      if (error instanceof AdminAccountServiceError && (error.code === "self_delete" || error.code === "primary_admin_protected")) {
        results.push({ userId, status: "skipped", reason: "primary_admin", email: account?.email });
        continue;
      }
      if (error instanceof AdminAccountServiceError && error.code === "not_found") {
        results.push({ userId, status: "skipped", reason: "not_found", email: account?.email });
        continue;
      }
      console.error("admin bulk delete failed for account", userId, error);
      results.push({ userId, status: "failed", email: account?.email });
    }
  }
  return results;
}
