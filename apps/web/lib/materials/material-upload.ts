import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { MaterialScope, MaterialUploadMeta } from "./material-input.js";

export const MATERIALS_BUCKET = "materials";
const MATERIAL_STORAGE_EXTENSIONS: Record<MaterialUploadMeta["mimeType"], string> = {
  "application/pdf": ".pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-excel": ".xls",
  "text/plain": ".txt",
  "text/csv": ".csv",
};
const UPLOAD_RECOVERY_ERROR = "upload_recovery_required";
const ENQUEUE_PENDING_ERROR = "enqueue_pending";
const CLEANUP_PENDING_ERROR = "cleanup_pending";
const UPLOAD_ATTEMPT_STALE_MS = 30_000;
const ENQUEUE_RECOVERY_DELAY_MS = 30_000;
const RECOVERY_ERRORS = new Set([
  UPLOAD_RECOVERY_ERROR,
  ENQUEUE_PENDING_ERROR,
  "upload_failed",
  "enqueue_failed",
  "cleanup_required",
  "enqueue_recovery_required",
  "retry_enqueue_pending",
]);

function materialStoragePath(organizationId: string, documentId: string, mimeType: MaterialUploadMeta["mimeType"]): string {
  return `${organizationId}/${documentId}/source${MATERIAL_STORAGE_EXTENSIONS[mimeType] ?? ".bin"}`;
}

export type MaterialUploadResult =
  | { status: "queued"; documentId: string; replayed: boolean }
  | { status: "upload_in_progress"; documentId: string }
  | { status: "existing_failed"; documentId: string; errorCode: string | null }
  | { status: "invalid_scope" }
  | { status: "idempotency_conflict" }
  | { status: "bucket_not_private" }
  | { status: "upload_failed" | "enqueue_failed" | "cleanup_required" }
  | { status: "enqueue_recovery_required"; documentId: string };

export type MaterialStoreResult =
  | { status: "stored"; documentId: string; replayed: boolean }
  | { status: "upload_in_progress"; documentId: string }
  | { status: "existing_failed"; documentId: string; errorCode: string | null }
  | { status: "invalid_scope" }
  | { status: "idempotency_conflict" }
  | { status: "bucket_not_private" }
  | { status: "upload_failed" }
  | { status: "storage_recovery_required"; documentId: string };

export interface MaterialUploadInput {
  service: SupabaseClient;
  organizationId: string;
  userId: string;
  meta: MaterialUploadMeta;
  scope: MaterialScope;
  idempotencyKey: string;
  bytes: Buffer;
  enqueue(documentId: string, jobId: string): Promise<void>;
}

/**
 * Store a material as the original uploaded file only. This is deliberately
 * separate from the historical extraction pipeline below: a successful upload
 * is immediately marked ready and never enters Redis or a text-indexing worker.
 */
export async function storeMaterial(input: Omit<MaterialUploadInput, "enqueue">): Promise<MaterialStoreResult> {
  const contentSha256 = createHash("sha256").update(input.bytes).digest("hex");
  let staged: StagedMaterial;
  try {
    staged = await stageMaterialUploadRecovery(input, contentSha256);
  } catch (error) {
    if (error instanceof MaterialIdempotencyConflict) return { status: "idempotency_conflict" };
    if (isPostgresError(error, "23503")) return { status: "invalid_scope" };
    throw error;
  }
  if (staged.disposition === "completed") return { status: "stored", documentId: staged.id, replayed: true };
  if (staged.disposition === "in_progress") return { status: "upload_in_progress", documentId: staged.id };
  if (staged.disposition === "existing_failed") {
    return { status: "existing_failed", documentId: staged.id, errorCode: staged.errorCode };
  }

  try {
    await ensureMaterialsBucket(input.service);
    await ensureExactObject(input.service, staged.storagePath, input.meta.mimeType, input.bytes, contentSha256);
  } catch (error) {
    if (error instanceof MaterialIdempotencyConflict) return { status: "idempotency_conflict" };
    if (error instanceof Error && error.message === "materials_bucket_not_private") {
      return { status: "bucket_not_private" };
    }
    await recordOwnedFailure(input.service, staged, UPLOAD_RECOVERY_ERROR, "upload_failed");
    return { status: "upload_failed" };
  }

  const { data: stored, error: storedError } = await input.service
    .from("source_documents")
    .update({
      status: "ready",
      error_code: null,
      extracted_text: null,
      upload_attempt_token: null,
      upload_attempt_started_at: null,
      processing_started_at: null,
      processing_lease_token: null,
      processing_lease_expires_at: null,
      processing_recovery_at: null,
      processing_attempt_count: 0,
    })
    .eq("id", staged.id)
    .eq("organization_id", input.organizationId)
    .eq("upload_idempotency_key", input.idempotencyKey)
    .eq("status", "failed")
    .eq("error_code", UPLOAD_RECOVERY_ERROR)
    .eq("upload_attempt_token", staged.attemptToken)
    .select("id")
    .maybeSingle();
  if (storedError) return { status: "storage_recovery_required", documentId: staged.id };
  if (stored) return { status: "stored", documentId: staged.id, replayed: staged.replayed };

  const { data: raced, error: racedError } = await input.service
    .from("source_documents")
    .select("status")
    .eq("id", staged.id)
    .maybeSingle();
  if (racedError) return { status: "storage_recovery_required", documentId: staged.id };
  return raced?.status === "ready"
    ? { status: "stored", documentId: staged.id, replayed: staged.replayed }
    : { status: "storage_recovery_required", documentId: staged.id };
}

export type StagedMaterial =
  | { disposition: "owned"; id: string; storagePath: string; attemptToken: string; replayed: boolean }
  | { disposition: "completed"; id: string }
  | { disposition: "in_progress"; id: string }
  | { disposition: "existing_failed"; id: string; errorCode: string | null };

export async function ensureMaterialsBucket(service: SupabaseClient): Promise<void> {
  const existing = await service.storage.getBucket(MATERIALS_BUCKET);
  if (existing.data) {
    if (existing.data.public !== false) throw new Error("materials_bucket_not_private");
    return;
  }
  if (existing.error && !/not found|does not exist/i.test(existing.error.message)) throw existing.error;
  const created = await service.storage.createBucket(MATERIALS_BUCKET, { public: false });
  if (created.error && !/already exists/i.test(created.error.message)) throw created.error;
  if (created.error) {
    const raced = await service.storage.getBucket(MATERIALS_BUCKET);
    if (raced.error) throw raced.error;
    if (!raced.data || raced.data.public !== false) throw new Error("materials_bucket_not_private");
  }
}

export async function uploadAndEnqueueMaterial(input: MaterialUploadInput): Promise<MaterialUploadResult> {
  const contentSha256 = createHash("sha256").update(input.bytes).digest("hex");
  let staged: StagedMaterial;
  try {
    staged = await stageMaterialUploadRecovery(input, contentSha256);
  } catch (error) {
    if (error instanceof MaterialIdempotencyConflict) return { status: "idempotency_conflict" };
    if (isPostgresError(error, "23503")) return { status: "invalid_scope" };
    throw error;
  }
  if (staged.disposition === "completed") return { status: "queued", documentId: staged.id, replayed: true };
  if (staged.disposition === "in_progress") return { status: "upload_in_progress", documentId: staged.id };
  if (staged.disposition === "existing_failed") {
    return { status: "existing_failed", documentId: staged.id, errorCode: staged.errorCode };
  }

  try {
    await ensureMaterialsBucket(input.service);
    await ensureExactObject(input.service, staged.storagePath, input.meta.mimeType, input.bytes, contentSha256);
  } catch (error) {
    if (error instanceof MaterialIdempotencyConflict) return { status: "idempotency_conflict" };
    if (error instanceof Error && error.message === "materials_bucket_not_private") {
      return { status: "bucket_not_private" };
    }
    await recordOwnedFailure(input.service, staged, UPLOAD_RECOVERY_ERROR, "upload_failed");
    return { status: "upload_failed" };
  }

  const enqueueClaim = await transitionOwnedState(
    input.service,
    staged,
    UPLOAD_RECOVERY_ERROR,
    ENQUEUE_PENDING_ERROR,
    new Date(Date.now() + ENQUEUE_RECOVERY_DELAY_MS).toISOString(),
  );
  if (!enqueueClaim) return { status: "enqueue_recovery_required", documentId: staged.id };

  try {
    await input.enqueue(staged.id, `material-upload-${staged.id}-${staged.attemptToken}`);
  } catch {
    const status = await compensateOwnedObject(input.service, staged);
    return status === "enqueue_recovery_required" ? { status, documentId: staged.id } : { status };
  }

  const { data: pending, error: pendingError } = await input.service
    .from("source_documents")
    .update({
      status: "pending",
      error_code: null,
      upload_attempt_token: null,
      upload_attempt_started_at: null,
      processing_started_at: null,
      processing_lease_token: null,
      processing_lease_expires_at: null,
      processing_recovery_at: new Date().toISOString(),
    })
    .eq("id", staged.id)
    .eq("organization_id", input.organizationId)
    .eq("upload_idempotency_key", input.idempotencyKey)
    .eq("status", "failed")
    .eq("error_code", ENQUEUE_PENDING_ERROR)
    .eq("upload_attempt_token", staged.attemptToken)
    .select("id")
    .maybeSingle();
  if (pendingError) return { status: "enqueue_recovery_required", documentId: staged.id };
  if (!pending) {
    const { data: raced, error: racedError } = await input.service
      .from("source_documents")
      .select("status")
      .eq("id", staged.id)
      .maybeSingle();
    if (racedError || !raced || !["pending", "processing", "ready"].includes(raced.status as string)) {
      return { status: "enqueue_recovery_required", documentId: staged.id };
    }
  }
  return { status: "queued", documentId: staged.id, replayed: staged.replayed };
}

export async function stageMaterialUploadRecovery(
  input: Omit<MaterialUploadInput, "enqueue">,
  contentSha256 = createHash("sha256").update(input.bytes).digest("hex"),
): Promise<StagedMaterial> {
  const canonicalFilename = input.meta.filename.normalize("NFC");
  const { data: existing, error: readError } = await input.service
    .from("source_documents")
    .select("id, filename, mime_type, size_bytes, storage_path, status, error_code, grade_id, subject_id, upload_content_sha256, upload_attempt_token, upload_attempt_started_at")
    .eq("organization_id", input.organizationId)
    .eq("upload_idempotency_key", input.idempotencyKey)
    .maybeSingle();
  if (readError) throw readError;
  if (existing) {
    const matches = (typeof existing.filename === "string" ? existing.filename.normalize("NFC") : existing.filename) === canonicalFilename
      && existing.mime_type === input.meta.mimeType
      && Number(existing.size_bytes) === input.meta.sizeBytes
      && existing.grade_id === input.scope.gradeId
      && existing.subject_id === input.scope.subjectId
      && existing.upload_content_sha256 === contentSha256;
    if (!matches) throw new MaterialIdempotencyConflict();
    const id = existing.id as string;
    if (["pending", "processing", "ready"].includes(existing.status as string)) return { disposition: "completed", id };
    const errorCode = existing.error_code as string | null;
    if (errorCode === CLEANUP_PENDING_ERROR) return { disposition: "in_progress", id };
    if (existing.status !== "failed" || !RECOVERY_ERRORS.has(errorCode ?? "")) {
      return { disposition: "existing_failed", id, errorCode };
    }
    const startedAt = existing.upload_attempt_started_at ? Date.parse(existing.upload_attempt_started_at as string) : 0;
    if (startedAt > Date.now() - UPLOAD_ATTEMPT_STALE_MS) return { disposition: "in_progress", id };

    const attemptToken = randomUUID();
    const repairLegacyStoragePath = errorCode === UPLOAD_RECOVERY_ERROR || errorCode === "upload_failed";
    const storagePath = repairLegacyStoragePath
      ? materialStoragePath(input.organizationId, id, input.meta.mimeType)
      : existing.storage_path as string;
    const takeoverValues: Record<string, unknown> = {
      error_code: UPLOAD_RECOVERY_ERROR,
      upload_attempt_token: attemptToken,
      upload_attempt_started_at: new Date().toISOString(),
      processing_recovery_at: null,
    };
    if (repairLegacyStoragePath) {
      takeoverValues.filename = canonicalFilename;
      takeoverValues.storage_path = storagePath;
    }
    let takeover = input.service
      .from("source_documents")
      .update(takeoverValues)
      .eq("id", id)
      .eq("status", "failed")
      .eq("error_code", errorCode as string);
    takeover = existing.upload_attempt_token
      ? takeover.eq("upload_attempt_token", existing.upload_attempt_token as string)
      : takeover.is("upload_attempt_token", null);
    const { data: claimed, error: claimError } = await takeover.select("id").maybeSingle();
    if (claimError) throw claimError;
    return claimed
      ? { disposition: "owned", id, storagePath, attemptToken, replayed: true }
      : { disposition: "in_progress", id };
  }

  const id = randomUUID();
  const attemptToken = randomUUID();
  const storagePath = materialStoragePath(input.organizationId, id, input.meta.mimeType);
  const { error } = await input.service.from("source_documents").insert({
    id,
    organization_id: input.organizationId,
    uploaded_by_user_id: input.userId,
    filename: canonicalFilename,
    mime_type: input.meta.mimeType,
    size_bytes: input.meta.sizeBytes,
    storage_path: storagePath,
    status: "failed",
    error_code: UPLOAD_RECOVERY_ERROR,
    grade_id: input.scope.gradeId,
    subject_id: input.scope.subjectId,
    upload_idempotency_key: input.idempotencyKey,
    upload_content_sha256: contentSha256,
    upload_attempt_token: attemptToken,
    upload_attempt_started_at: new Date().toISOString(),
  });
  if (error) {
    if (isPostgresError(error, "23505")) return stageMaterialUploadRecovery(input, contentSha256);
    throw error;
  }
  return { disposition: "owned", id, storagePath, attemptToken, replayed: false };
}

async function ensureExactObject(
  service: SupabaseClient,
  storagePath: string,
  contentType: string,
  bytes: Buffer,
  contentSha256: string,
): Promise<void> {
  const existing = await service.storage.from(MATERIALS_BUCKET).download(storagePath);
  if (existing.data) {
    const existingHash = createHash("sha256").update(Buffer.from(await existing.data.arrayBuffer())).digest("hex");
    if (existingHash !== contentSha256) throw new MaterialIdempotencyConflict();
    return;
  }
  if (existing.error && !/not found|does not exist/i.test(existing.error.message)) throw existing.error;
  const upload = await service.storage.from(MATERIALS_BUCKET).upload(storagePath, bytes, { contentType, upsert: false });
  if (upload.error) throw upload.error;
}

async function transitionOwnedState(
  service: SupabaseClient,
  staged: Extract<StagedMaterial, { disposition: "owned" }>,
  expectedError: string,
  nextError: string,
  processingRecoveryAt?: string,
): Promise<boolean> {
  const values: Record<string, unknown> = { error_code: nextError };
  if (processingRecoveryAt) values.processing_recovery_at = processingRecoveryAt;
  const { data, error } = await service
    .from("source_documents")
    .update(values)
    .eq("id", staged.id)
    .eq("status", "failed")
    .eq("error_code", expectedError)
    .eq("upload_attempt_token", staged.attemptToken)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

async function recordOwnedFailure(
  service: SupabaseClient,
  staged: Extract<StagedMaterial, { disposition: "owned" }>,
  expectedError: string,
  failureCode: "upload_failed" | "enqueue_failed",
): Promise<void> {
  const { error } = await service
    .from("source_documents")
    .update({ error_code: failureCode, processing_recovery_at: null })
    .eq("id", staged.id)
    .eq("status", "failed")
    .eq("error_code", expectedError)
    .eq("upload_attempt_token", staged.attemptToken);
  if (error) throw error;
}

async function compensateOwnedObject(
  service: SupabaseClient,
  staged: Extract<StagedMaterial, { disposition: "owned" }>,
): Promise<"enqueue_failed" | "cleanup_required" | "enqueue_recovery_required"> {
  const claimed = await transitionOwnedState(
    service,
    staged,
    ENQUEUE_PENDING_ERROR,
    CLEANUP_PENDING_ERROR,
    new Date(Date.now() + ENQUEUE_RECOVERY_DELAY_MS).toISOString(),
  );
  if (!claimed) return "enqueue_recovery_required";
  const { error: removeError } = await service.storage.from(MATERIALS_BUCKET).remove([staged.storagePath]);
  const finalCode = removeError ? "cleanup_required" : "enqueue_failed";
  const { data: recorded, error: recordError } = await service
    .from("source_documents")
    .update({ error_code: finalCode, processing_recovery_at: null })
    .eq("id", staged.id)
    .eq("status", "failed")
    .eq("error_code", CLEANUP_PENDING_ERROR)
    .eq("upload_attempt_token", staged.attemptToken)
    .select("id")
    .maybeSingle();
  if (recordError || !recorded) return "cleanup_required";
  return finalCode;
}

export class MaterialIdempotencyConflict extends Error {
  constructor() {
    super("material_idempotency_conflict");
  }
}

function isPostgresError(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === code;
}
