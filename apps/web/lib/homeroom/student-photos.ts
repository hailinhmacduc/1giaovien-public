import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";

const BUCKET = "homeroom";
const MAX_BYTES = 5 * 1024 * 1024;
const SIGNED_URL_TTL_SECONDS = 120;
const MAX_IMAGE_PIXELS = 16 * 1024 * 1024;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export type StudentPhotoContentType = "image/jpeg" | "image/png" | "image/webp";
export type ValidatedStudentPhoto = { bytes: ArrayBuffer; contentType: StudentPhotoContentType };

const extensions: Record<StudentPhotoContentType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const sharpFormats: Record<StudentPhotoContentType, string> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
};

function isStudentPhotoContentType(value: string): value is StudentPhotoContentType {
  return value === "image/jpeg" || value === "image/png" || value === "image/webp";
}

function matchesBytes(bytes: Uint8Array, expected: number[], offset = 0) {
  return bytes.length >= offset + expected.length && expected.every((value, index) => bytes[offset + index] === value);
}

async function isDecodableStudentPhoto(bytes: ArrayBuffer, contentType: StudentPhotoContentType) {
  const view = new Uint8Array(bytes);
  const signature = contentType === "image/png"
    ? [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    : contentType === "image/jpeg"
      ? [0xff, 0xd8, 0xff]
      : [0x52, 0x49, 0x46, 0x46];
  if (!matchesBytes(view, signature) || (contentType === "image/webp" && !matchesBytes(view, [0x57, 0x45, 0x42, 0x50], 8))) return false;
  if (contentType === "image/png" && !matchesBytes(view, [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82], view.length - 12)) return false;
  if (contentType === "image/jpeg" && !matchesBytes(view, [0xff, 0xd9], view.length - 2)) return false;
  if (contentType === "image/webp" && new DataView(bytes).getUint32(4, true) !== view.length - 8) return false;

  try {
    const input = Buffer.from(bytes);
    const options = {
      failOn: "error",
      limitInputPixels: MAX_IMAGE_PIXELS,
      pages: 1,
    } as const;
    const metadata = await sharp(input, options).metadata();
    const { info } = await sharp(input, options).raw().toBuffer({ resolveWithObject: true });
    return metadata.format === sharpFormats[contentType]
      && metadata.width === info.width
      && metadata.height === info.height
      && typeof info.width === "number"
      && typeof info.height === "number"
      && info.width > 0
      && info.height > 0
      && info.width * info.height <= MAX_IMAGE_PIXELS;
  } catch {
    return false;
  }
}

export function isOwnedStudentPhotoPath(path: string, organizationId: string, studentId: string) {
  return new RegExp(`^students/${organizationId}/${studentId}/${UUID}\\.(jpg|png|webp)$`).test(path);
}

/** Validates the application limit before any privileged Storage work begins. */
export async function validateStudentPhoto(file: File): Promise<ValidatedStudentPhoto> {
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) throw new Error("image_too_large");
  if (!isStudentPhotoContentType(file.type) || !(await isDecodableStudentPhoto(bytes, file.type))) throw new Error("invalid_image");
  return { bytes, contentType: file.type };
}

async function organizationForClass(sessionDb: SupabaseClient, classId: string): Promise<string> {
  const { data, error } = await sessionDb
    .from("homeroom_classes")
    .select("organization_id")
    .eq("id", classId)
    .maybeSingle();
  if (error) throw error;
  const organizationId = (data as { organization_id?: unknown } | null)?.organization_id;
  if (typeof organizationId !== "string") throw new Error("homeroom_class_not_found");
  return organizationId;
}

/**
 * Creates a new immutable private object, then atomically points the authorized
 * student at it. The just-uploaded object is compensated when the RPC declines.
 */
export async function replaceStudentPhoto({
  sessionDb,
  serviceDb,
  classId,
  studentId,
  file,
  validatedPhoto,
}: {
  sessionDb: SupabaseClient;
  serviceDb: SupabaseClient;
  classId: string;
  studentId: string;
  file: File;
  validatedPhoto?: ValidatedStudentPhoto;
}): Promise<{ photoPath: string; photoUrl: string }> {
  const { bytes, contentType } = validatedPhoto ?? await validateStudentPhoto(file);
  const organizationId = await organizationForClass(sessionDb, classId);
  const photoPath = `students/${organizationId}/${studentId}/${randomUUID()}.${extensions[contentType]}`;
  const storage = serviceDb.storage.from(BUCKET);
  const { error: uploadError } = await storage.upload(photoPath, bytes, { contentType, upsert: false });
  if (uploadError) throw uploadError;

  const { data: previousPath, error: updateError } = await sessionDb.rpc("homeroom_set_student_photo_path", {
    p_class_id: classId,
    p_student_id: studentId,
    p_photo_path: photoPath,
  });
  if (updateError) {
    const { error: cleanupError } = await storage.remove([photoPath]);
    if (cleanupError) console.error("student photo upload compensation failed", cleanupError);
    throw updateError;
  }

  if (typeof previousPath === "string" && isOwnedStudentPhotoPath(previousPath, organizationId, studentId)) {
    const { error: oldObjectError } = await storage.remove([previousPath]);
    if (oldObjectError) console.error("student photo replacement cleanup failed", oldObjectError);
  }

  const photoUrl = await signStudentPhoto(serviceDb, photoPath, organizationId, studentId);
  if (!photoUrl) throw new Error("student_photo_sign_failed");
  return { photoPath, photoUrl };
}

/** Called only after the route has successfully completed its RLS profile read. */
export async function signStudentPhoto(serviceDb: SupabaseClient, path: string, organizationId: string, studentId: string): Promise<string | null> {
  if (!isOwnedStudentPhotoPath(path, organizationId, studentId)) return null;
  const { data, error } = await serviceDb.storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}
