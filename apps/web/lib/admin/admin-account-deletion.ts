import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { purgeAccountData } from "@soanday/db";
import { AdminAccountServiceError, getAdminAccountForActor, type AdminAccount } from "./admin-account-service.js";

/** Ân hạn cố định. Đổi số này là đổi lời hứa với người dùng, nên nó nằm một chỗ. */
export const ACCOUNT_DELETION_GRACE_DAYS = 7;

/** Cùng thời hạn ban mà nút "Khóa đăng nhập" đang dùng. */
const BAN_FOREVER = "876000h";

const DAY_MS = 86_400_000;

export async function requestAccountDeletion(
  db: SupabaseClient,
  actorId: string,
  userId: string,
): Promise<AdminAccount> {
  if (actorId === userId) throw new AdminAccountServiceError("self_delete");

  // Khóa trước, ghi hàng chờ sau. Hỏng ở bước sau thì tài khoản chỉ bị khóa oan
  // và admin mở lại được; hỏng theo chiều ngược lại thì tài khoản đã nằm trong
  // hàng chờ xóa mà vẫn đăng nhập được.
  const banned = await db.auth.admin.updateUserById(userId, { ban_duration: BAN_FOREVER });
  if (banned.error) throw banned.error;

  const purgeAfter = new Date(Date.now() + ACCOUNT_DELETION_GRACE_DAYS * DAY_MS).toISOString();
  const queued = await db.from("account_deletion_requests").insert({
    user_id: userId,
    requested_by: actorId,
    purge_after: purgeAfter,
  });
  if (queued.error) throw queued.error;

  const account = await getAdminAccountForActor(db, userId);
  if (!account) throw new AdminAccountServiceError("not_found");
  return account;
}

export async function restoreAccount(db: SupabaseClient, userId: string): Promise<AdminAccount> {
  const queued = await db
    .from("account_deletion_requests")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (queued.error) throw queued.error;
  if (!queued.data) throw new AdminAccountServiceError("not_found");

  // Xóa hàng chờ trước khi gỡ khóa: bỏ sót hàng chờ thì bộ dọn vẫn xóa tài
  // khoản sau 7 ngày dù admin tưởng đã khôi phục xong.
  const removed = await db.from("account_deletion_requests").delete().eq("user_id", userId);
  if (removed.error) throw removed.error;

  const unbanned = await db.auth.admin.updateUserById(userId, { ban_duration: "none" });
  if (unbanned.error) throw unbanned.error;

  const account = await getAdminAccountForActor(db, userId);
  if (!account) throw new AdminAccountServiceError("not_found");
  return account;
}

/**
 * Xóa ngay, không chờ hết ân hạn. Chỉ nhận tài khoản đã nằm trong hàng chờ:
 * như vậy admin luôn phải đi qua bước xác nhận email của "Xóa vĩnh viễn" trước,
 * và nút này chỉ là rút ân hạn 7 ngày về 0 chứ không mở thêm đường xóa mới.
 */
export async function purgeAccountNow(
  db: SupabaseClient,
  actorId: string,
  userId: string,
): Promise<void> {
  if (actorId === userId) throw new AdminAccountServiceError("self_delete");

  const queued = await db
    .from("account_deletion_requests")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (queued.error) throw queued.error;
  if (!queued.data) throw new AdminAccountServiceError("not_found");

  try {
    await purgeAccountData(db, userId);
  } catch (error) {
    throw translatePurgeFailure(error);
  }
}

/** admin_purge_account chỉ nói bằng tên lỗi; đổi sang mã mà route đã biết trả lời. */
function translatePurgeFailure(error: unknown): unknown {
  const message =
    error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string"
      ? (error as { message: string }).message
      : "";
  if (message.includes("admin_purge_root_admin_protected")) {
    return new AdminAccountServiceError("primary_admin_protected");
  }
  // Còn thứ trỏ vào tài khoản sau 5 vòng quét: admin phải dọn tay chứ thử lại
  // cũng ra đúng kết quả đó.
  if (message.includes("admin_purge_incomplete")) {
    return new AdminAccountServiceError("dependency_conflict");
  }
  return error;
}
