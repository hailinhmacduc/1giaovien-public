import "server-only";

import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { QUEUE } from "@soanday/domain";

import { assertEntitlement as assertBillingEntitlement } from "../billing/service.js";
import { getQueue } from "../queue.js";
import { createServiceSupabase } from "../supabase/service.js";
import {
  SLIDE_INTAKE_BUCKET,
  slideIntakeStoragePath,
  type ParsedSlideIntakeFile,
} from "./slide-intake-input.js";

export type SlideIntakeStatus =
  | "uploading"
  | "queued"
  | "processing"
  | "ready"
  | "failed"
  | "finalized"
  | "cleanup_pending"
  | "expired";

export interface SlideIntakeRow {
  id: string;
  organization_id: string;
  owner_user_id: string;
  status: SlideIntakeStatus;
  filename: string;
  mime_type: string;
  size_bytes: number;
  content_sha256: string;
  storage_path: string | null;
  upload_idempotency_key: string;
  analysis: unknown;
  confirmed_brief: unknown;
  analysis_revision: number;
  lesson_plan_id: string | null;
  lesson_plan_version_id: string | null;
  error_code: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export interface SlideIntakeDto {
  id: string;
  status: SlideIntakeStatus;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  analysis: unknown;
  confirmedBrief: unknown;
  revision: number;
  lessonPlanId: string | null;
  lessonPlanVersionId: string | null;
  error: string | null;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export type SlideIntakeErrorCode =
  | "entitlement_denied"
  | "workspace_not_found"
  | "too_many_active_intakes"
  | "idempotency_conflict"
  | "upload_failed"
  | "enqueue_failed"
  | "cleanup_pending"
  | "not_found"
  | "revision_conflict"
  | "invalid_catalog_pair"
  | "invalid_brief"
  | "confirmation_required"
  | "intake_not_ready"
  | "intake_expired"
  | "internal_error";

export class SlideIntakeServiceError extends Error {
  constructor(public readonly code: SlideIntakeErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.name = "SlideIntakeServiceError";
  }
}

export interface CreateSlideIntakeDependencies {
  assertEntitlement(userId: string): Promise<void>;
  resolveOrganizationId(userId: string): Promise<string | null>;
  findByIdempotencyKey(organizationId: string, userId: string, key: string): Promise<SlideIntakeRow | null>;
  countActive(userId: string): Promise<number>;
  insertStaged(input: {
    id: string;
    organizationId: string;
    userId: string;
    idempotencyKey: string;
    storagePath: string;
    file: Extract<ParsedSlideIntakeFile, { ok: true }>;
  }): Promise<SlideIntakeRow>;
  assertPrivateBucket(): Promise<void>;
  upload(path: string, bytes: Uint8Array, mimeType: string): Promise<void>;
  transitionQueued(intakeId: string): Promise<SlideIntakeRow>;
  markFailure(
    intakeId: string,
    status: "failed" | "cleanup_pending",
    errorCode: string,
    scrubStoragePath: boolean,
  ): Promise<void>;
  remove(path: string): Promise<void>;
  enqueue(intakeId: string): Promise<void>;
  randomUuid(): string;
}

const INTAKE_COLUMNS = "id,organization_id,owner_user_id,status,filename,mime_type,size_bytes,content_sha256,storage_path,upload_idempotency_key,analysis,confirmed_brief,analysis_revision,lesson_plan_id,lesson_plan_version_id,error_code,expires_at,created_at,updated_at";

function throwIfError(error: { message?: string } | null): void {
  if (error) throw new Error(error.message ?? "slide_intake_database_error");
}

function productionDependencies(serviceDb: SupabaseClient = createServiceSupabase()): CreateSlideIntakeDependencies {
  return {
    async assertEntitlement(userId) {
      try {
        await assertBillingEntitlement(serviceDb, { userId, featureKey: "slide.create_ai" });
      } catch (error) {
        throw new SlideIntakeServiceError("entitlement_denied", { cause: error });
      }
    },
    async resolveOrganizationId(userId) {
      const result = await serviceDb
        .from("organization_members")
        .select("organization_id")
        .eq("user_id", userId)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      throwIfError(result.error);
      return (result.data?.organization_id as string | undefined) ?? null;
    },
    async findByIdempotencyKey(organizationId, userId, key) {
      const result = await serviceDb.from("slide_intakes").select(INTAKE_COLUMNS)
        .eq("organization_id", organizationId)
        .eq("owner_user_id", userId)
        .eq("upload_idempotency_key", key)
        .maybeSingle();
      throwIfError(result.error);
      return result.data as SlideIntakeRow | null;
    },
    async countActive(userId) {
      const result = await serviceDb.from("slide_intakes")
        .select("id", { count: "exact", head: true })
        .eq("owner_user_id", userId)
        .in("status", ["uploading", "queued", "processing", "ready", "cleanup_pending"])
        .gt("expires_at", new Date().toISOString());
      throwIfError(result.error);
      return result.count ?? 0;
    },
    async insertStaged(input) {
      const result = await serviceDb.from("slide_intakes").insert({
        id: input.id,
        organization_id: input.organizationId,
        owner_user_id: input.userId,
        status: "uploading",
        filename: input.file.filename,
        mime_type: input.file.mimeType,
        size_bytes: input.file.sizeBytes,
        content_sha256: input.file.contentSha256,
        storage_path: input.storagePath,
        upload_idempotency_key: input.idempotencyKey,
      }).select(INTAKE_COLUMNS).single();
      throwIfError(result.error);
      return result.data as SlideIntakeRow;
    },
    async assertPrivateBucket() {
      const result = await serviceDb.storage.getBucket(SLIDE_INTAKE_BUCKET);
      throwIfError(result.error);
      const bucket = result.data;
      if (!bucket || bucket.public !== false || bucket.file_size_limit !== 20 * 1024 * 1024) {
        throw new Error("slide_intake_bucket_invalid");
      }
      const allowed = bucket.allowed_mime_types ?? [];
      for (const mime of [
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "text/plain",
      ]) {
        if (!allowed.includes(mime)) throw new Error("slide_intake_bucket_invalid");
      }
    },
    async upload(path, bytes, mimeType) {
      const result = await serviceDb.storage.from(SLIDE_INTAKE_BUCKET).upload(path, bytes, {
        contentType: mimeType,
        upsert: false,
      });
      throwIfError(result.error);
    },
    async transitionQueued(intakeId) {
      const result = await serviceDb.from("slide_intakes")
        .update({ status: "queued", error_code: null })
        .eq("id", intakeId)
        .eq("status", "uploading")
        .select(INTAKE_COLUMNS)
        .single();
      throwIfError(result.error);
      return result.data as SlideIntakeRow;
    },
    async markFailure(intakeId, status, errorCode, scrubStoragePath) {
      const result = await serviceDb.from("slide_intakes").update({
        status,
        error_code: errorCode,
        extracted_text: null,
        ...(scrubStoragePath ? { storage_path: null } : {}),
      }).eq("id", intakeId);
      throwIfError(result.error);
    },
    async remove(path) {
      const result = await serviceDb.storage.from(SLIDE_INTAKE_BUCKET).remove([path]);
      throwIfError(result.error);
    },
    async enqueue(intakeId) {
      await getQueue(QUEUE.slideIntake).add(
        QUEUE.slideIntake,
        { intakeId },
        { jobId: intakeId, attempts: 3, backoff: { type: "exponential", delay: 1_000 } },
      );
    },
    randomUuid: randomUUID,
  };
}

export function slideIntakeDto(row: SlideIntakeRow): SlideIntakeDto {
  return {
    id: row.id,
    status: row.status,
    filename: row.filename,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    analysis: row.analysis,
    confirmedBrief: row.confirmed_brief,
    revision: row.analysis_revision,
    lessonPlanId: row.lesson_plan_id,
    lessonPlanVersionId: row.lesson_plan_version_id,
    error: row.error_code,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isExactReplay(row: SlideIntakeRow, file: Extract<ParsedSlideIntakeFile, { ok: true }>): boolean {
  return row.filename === file.filename
    && row.mime_type === file.mimeType
    && Number(row.size_bytes) === file.sizeBytes
    && row.content_sha256 === file.contentSha256;
}

export async function createSlideIntake(
  request: {
    userId: string;
    idempotencyKey: string;
    file: Extract<ParsedSlideIntakeFile, { ok: true }>;
  },
  provided?: CreateSlideIntakeDependencies,
): Promise<SlideIntakeDto & { replay: boolean }> {
  const dependencies = provided ?? productionDependencies();
  await dependencies.assertEntitlement(request.userId);
  const organizationId = await dependencies.resolveOrganizationId(request.userId);
  if (!organizationId) throw new SlideIntakeServiceError("workspace_not_found");

  const existing = await dependencies.findByIdempotencyKey(
    organizationId,
    request.userId,
    request.idempotencyKey,
  );
  if (existing) {
    if (!isExactReplay(existing, request.file)) {
      throw new SlideIntakeServiceError("idempotency_conflict");
    }
    return { ...slideIntakeDto(existing), replay: true };
  }

  if (await dependencies.countActive(request.userId) >= 3) {
    throw new SlideIntakeServiceError("too_many_active_intakes");
  }

  const intakeId = dependencies.randomUuid();
  const storagePath = slideIntakeStoragePath(
    organizationId,
    request.userId,
    intakeId,
    request.file.mimeType,
  );
  const staged = await dependencies.insertStaged({
    id: intakeId,
    organizationId,
    userId: request.userId,
    idempotencyKey: request.idempotencyKey,
    storagePath,
    file: request.file,
  });

  try {
    await dependencies.assertPrivateBucket();
    await dependencies.upload(storagePath, request.file.bytes, request.file.mimeType);
  } catch (error) {
    await dependencies.markFailure(staged.id, "failed", "upload_failed", false).catch(() => undefined);
    throw new SlideIntakeServiceError("upload_failed", { cause: error });
  }

  const queued = await dependencies.transitionQueued(staged.id);
  try {
    await dependencies.enqueue(staged.id);
  } catch (error) {
    try {
      await dependencies.remove(storagePath);
      await dependencies.markFailure(staged.id, "failed", "enqueue_failed", true);
      throw new SlideIntakeServiceError("enqueue_failed", { cause: error });
    } catch (cleanupError) {
      if (cleanupError instanceof SlideIntakeServiceError) throw cleanupError;
      await dependencies.markFailure(staged.id, "cleanup_pending", "enqueue_failed", false).catch(() => undefined);
      throw new SlideIntakeServiceError("cleanup_pending", { cause: error });
    }
  }
  return { ...slideIntakeDto(queued), replay: false };
}

export { INTAKE_COLUMNS };
