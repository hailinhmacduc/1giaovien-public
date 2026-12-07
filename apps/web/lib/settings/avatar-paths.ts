import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Avatar addressing, kept free of `sharp` and `server-only` so the settings and
 * shared-library services can resolve a photo URL without pulling the upload
 * pipeline (and its native image codec) into their module graph.
 */
export const AVATAR_BUCKET = "avatars";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/**
 * True only for an object this teacher owns. The user id is interpolated into a
 * pattern, so it is matched against the UUID shape first — a caller-supplied id
 * must never reach the regex as syntax.
 */
export function isOwnedAvatarPath(path: string, userId: string): boolean {
  if (!new RegExp(`^${UUID}$`).test(userId)) return false;
  return new RegExp(`^teachers/${userId}/${UUID}\\.webp$`).test(path);
}

/** Public URL of an avatar, or null when the stored path is not this teacher's. */
export function avatarPublicUrl(db: SupabaseClient, path: string | null | undefined, userId: string): string | null {
  if (!path || !isOwnedAvatarPath(path, userId)) return null;
  return db.storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl ?? null;
}
