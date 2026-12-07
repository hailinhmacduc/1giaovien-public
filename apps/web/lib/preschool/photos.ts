import "server-only";
import type IORedis from "ioredis";
import {
  PRESCHOOL_PHOTO_BUCKET,
  createRedisConnection,
  downloadPexelsJpeg,
  getPexelsPhoto,
  toPexelsPhotoRef,
} from "@soanday/domain";
import {
  preschoolPlanPhotoPaths,
  type PexelsPhotoRef,
  type PreschoolPlanContent,
} from "@soanday/ai-contracts/src/preschool.js";
import { createServiceSupabase } from "../supabase/service.js";

export const PRESCHOOL_PHOTO_SEARCH_DAILY_LIMIT = 60;

let limiterRedis: IORedis | null = null;

export function pexelsApiKey(): string | undefined {
  return process.env.PEXELS_API_KEY?.trim() || undefined;
}

function vietnamDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Counts one search against the teacher's daily allowance; returns remaining searches or null when exhausted. */
export async function consumePhotoSearch(
  userId: string,
  options: { redis?: Pick<IORedis, "incr" | "expire">; now?: Date } = {},
): Promise<number | null> {
  const redis = options.redis ?? (limiterRedis ??= createRedisConnection());
  const key = `preschool-photo-search:${userId}:${vietnamDay(options.now ?? new Date())}`;
  const used = await redis.incr(key);
  if (used === 1) await redis.expire(key, 36 * 60 * 60);
  return used > PRESCHOOL_PHOTO_SEARCH_DAILY_LIMIT ? null : PRESCHOOL_PHOTO_SEARCH_DAILY_LIMIT - used;
}

/** Fetches the photo by id from Pexels (never from a client URL) and stores it under the teacher's folder. */
export async function storePexelsPhoto(userId: string, photoId: number, apiKey: string): Promise<PexelsPhotoRef | null> {
  const photo = await getPexelsPhoto(photoId, apiKey);
  if (!photo) return null;
  const bytes = await downloadPexelsJpeg(photo.mediumUrl);
  if (!bytes) return null;
  const ref = toPexelsPhotoRef(userId, photo);
  const uploaded = await createServiceSupabase()
    .storage.from(PRESCHOOL_PHOTO_BUCKET)
    .upload(ref.path, bytes, { contentType: "image/jpeg", upsert: true });
  return uploaded.error ? null : ref;
}

export function planPhotosOwnedBy(content: PreschoolPlanContent, userId: string): boolean {
  return preschoolPlanPhotoPaths(content).every((path) => path.startsWith(`${userId}/`));
}
