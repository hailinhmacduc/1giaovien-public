import type { SupabaseClient } from "@supabase/supabase-js";

const STORAGE_CHUNK = 100;

/**
 * Xóa hẳn một tài khoản. Dùng chung cho hai đường: bộ dọn trong worker khi hết
 * ân hạn, và nút "Xóa ngay" của admin khi không muốn chờ hết ân hạn — hai
 * đường phải xóa y hệt nhau, nên chúng chỉ được có một bản.
 *
 * File trước, hàng database sau: đường dẫn file chỉ nằm trong chính những hàng
 * sắp bị xóa, nên đảo thứ tự là để lại rác vĩnh viễn trên đĩa.
 */
export async function purgeAccountData(client: SupabaseClient, userId: string): Promise<void> {
  const objects = await client.rpc("admin_account_storage_objects", { p_user_id: userId });
  if (objects.error) throw objects.error;

  const byBucket = new Map<string, string[]>();
  for (const object of (objects.data ?? []) as Array<{ bucket_id: string; storage_path: string }>) {
    const paths = byBucket.get(object.bucket_id) ?? [];
    paths.push(object.storage_path);
    byBucket.set(object.bucket_id, paths);
  }
  for (const [bucket, paths] of byBucket) {
    for (let index = 0; index < paths.length; index += STORAGE_CHUNK) {
      const removal = await client.storage.from(bucket).remove(paths.slice(index, index + STORAGE_CHUNK));
      // File đã biến mất không phải lý do để giữ lại hàng database.
      if (removal.error) {
        console.warn("[account-purge] storage removal failed", { bucket, error: removal.error.message });
      }
    }
  }

  const purge = await client.rpc("admin_purge_account", { p_user_id: userId });
  if (purge.error) throw purge.error;
}
