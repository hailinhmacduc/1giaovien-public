import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { AVATAR_BUCKET, avatarPublicUrl, isOwnedAvatarPath } from "./avatar-paths.js";

export { AVATAR_BUCKET, avatarPublicUrl, isOwnedAvatarPath } from "./avatar-paths.js";

/**
 * Teacher profile photos. The bucket is public (migration 0136) because these
 * are shown to other teachers on shared library cards; every upload is decoded
 * and re-encoded here, so what lands in Storage is always a square WebP we
 * produced — never the bytes the browser sent.
 */
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 16 * 1024 * 1024;
const AVATAR_SIZE = 256;

type AvatarContentType = "image/jpeg" | "image/png" | "image/webp";

const sharpFormats: Record<AvatarContentType, string> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
};

function isAvatarContentType(value: string): value is AvatarContentType {
  return value === "image/jpeg" || value === "image/png" || value === "image/webp";
}

/**
 * Validates the upload against the application limit, then returns the WebP
 * bytes to store. Throws `image_too_large` or `invalid_image`; the caller maps
 * those onto its HTTP contract.
 */
export async function validateAvatarImage(file: File): Promise<Buffer> {
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) throw new Error("image_too_large");
  if (!isAvatarContentType(file.type)) throw new Error("invalid_image");

  const options = { failOn: "error", limitInputPixels: MAX_IMAGE_PIXELS, pages: 1 } as const;
  try {
    const input = Buffer.from(bytes);
    // Decoding first rejects a payload that merely claims to be an image, and
    // rejects one whose declared type disagrees with its actual container.
    const metadata = await sharp(input, options).metadata();
    if (metadata.format !== sharpFormats[file.type]) throw new Error("invalid_image");
    return await sharp(input, options)
      .rotate()
      .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: "cover", position: "centre" })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    throw new Error("invalid_image");
  }
}

/**
 * Uploads a new immutable object, then points the profile at it. The upload is
 * compensated when the RPC declines, and the object it replaced is deleted only
 * after the pointer has moved.
 */
export async function replaceTeacherAvatar({
  sessionDb,
  serviceDb,
  userId,
  file,
  validatedImage,
}: {
  sessionDb: SupabaseClient;
  serviceDb: SupabaseClient;
  userId: string;
  file: File;
  validatedImage?: Buffer;
}): Promise<{ avatarPath: string; avatarUrl: string }> {
  const webp = validatedImage ?? await validateAvatarImage(file);
  const avatarPath = `teachers/${userId}/${randomUUID()}.webp`;
  const storage = serviceDb.storage.from(AVATAR_BUCKET);

  const { error: uploadError } = await storage.upload(avatarPath, webp, { contentType: "image/webp", upsert: false });
  if (uploadError) throw uploadError;

  const { data: previousPath, error: pointerError } = await sessionDb.rpc("set_teacher_avatar_path", { p_path: avatarPath });
  if (pointerError) {
    const { error: cleanupError } = await storage.remove([avatarPath]);
    if (cleanupError) console.error("avatar upload compensation failed", cleanupError);
    throw pointerError;
  }

  await removeReplacedObject(serviceDb, previousPath, userId, avatarPath);

  const avatarUrl = avatarPublicUrl(serviceDb, avatarPath, userId);
  if (!avatarUrl) throw new Error("avatar_public_url_failed");
  return { avatarPath, avatarUrl };
}

/** Clears the profile pointer and deletes the object it was holding. */
export async function removeTeacherAvatar({
  sessionDb,
  serviceDb,
  userId,
}: {
  sessionDb: SupabaseClient;
  serviceDb: SupabaseClient;
  userId: string;
}): Promise<void> {
  const { data: previousPath, error } = await sessionDb.rpc("set_teacher_avatar_path", { p_path: null });
  if (error) throw error;
  await removeReplacedObject(serviceDb, previousPath, userId);
}

async function removeReplacedObject(serviceDb: SupabaseClient, previousPath: unknown, userId: string, keepPath?: string) {
  if (typeof previousPath !== "string" || previousPath === keepPath) return;
  if (!isOwnedAvatarPath(previousPath, userId)) return;
  const { error } = await serviceDb.storage.from(AVATAR_BUCKET).remove([previousPath]);
  if (error) console.error("avatar replacement cleanup failed", error);
}
