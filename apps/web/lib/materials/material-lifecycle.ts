import type { SupabaseClient } from "@supabase/supabase-js";
import { filenameMatchesMaterialMime, type MaterialPatch } from "./material-input.js";

const BUCKET = "materials";

export type UpdateMaterialResult =
  | { status: "updated"; item: Record<string, unknown> }
  | { status: "not_found" }
  | { status: "filename_mismatch" }
  | { status: "invalid_scope" };

export async function updateMaterialMetadata(
  sessionDb: SupabaseClient,
  serviceDb: SupabaseClient,
  id: string,
  input: Extract<MaterialPatch, { action: "metadata" }>,
): Promise<UpdateMaterialResult> {
  const { data: existing, error: readError } = await sessionDb
    .from("source_documents")
    .select("id, mime_type")
    .eq("id", id)
    .maybeSingle();
  if (readError) throw readError;
  if (!existing) return { status: "not_found" };
  if (!filenameMatchesMaterialMime(input.filename, existing.mime_type as string)) return { status: "filename_mismatch" };

  const { data, error } = await serviceDb
    .from("source_documents")
    .update({ filename: input.filename, grade_id: input.gradeId, subject_id: input.subjectId })
    .eq("id", id)
    .eq("mime_type", existing.mime_type as string)
    .select("id, filename, mime_type, size_bytes, status, grade_id, subject_id, error_code, created_at, updated_at")
    .maybeSingle();
  if (error) {
    if (error.code === "23503") return { status: "invalid_scope" };
    throw error;
  }
  return data ? { status: "updated", item: data as Record<string, unknown> } : { status: "not_found" };
}

const RETRYABLE_EXTRACTION_ERRORS = ["no_text_extracted", "extraction_failed", "retry_enqueue_failed", "processing_stalled"];
const ENQUEUE_RECOVERY_DELAY_MS = 30_000;

export type RetryMaterialResult =
  | { status: "queued"; documentId: string }
  | { status: "enqueue_recovery_required"; documentId: string }
  | { status: "not_found" }
  | { status: "not_retryable" }
  | { status: "queue_failed" };

export async function retryMaterialExtraction(
  sessionDb: SupabaseClient,
  serviceDb: SupabaseClient,
  id: string,
  enqueue: (documentId: string) => Promise<void>,
): Promise<RetryMaterialResult> {
  const { data: existing, error: readError } = await sessionDb
    .from("source_documents")
    .select("id, status, error_code")
    .eq("id", id)
    .maybeSingle();
  if (readError) throw readError;
  if (!existing) return { status: "not_found" };
  if (existing.status !== "failed" || !RETRYABLE_EXTRACTION_ERRORS.includes(existing.error_code as string)) {
    return { status: "not_retryable" };
  }

  const { data: claimed, error: claimError } = await serviceDb
    .from("source_documents")
    .update({
      error_code: "retry_enqueue_pending",
      extracted_text: null,
      processing_started_at: null,
      processing_lease_token: null,
      processing_lease_expires_at: null,
      processing_recovery_at: new Date(Date.now() + ENQUEUE_RECOVERY_DELAY_MS).toISOString(),
      processing_attempt_count: 0,
    })
    .eq("id", id)
    .eq("status", "failed")
    .eq("error_code", existing.error_code as string)
    .select("id")
    .maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return { status: "not_retryable" };

  try {
    await enqueue(id);
  } catch {
    const { error: restoreError } = await serviceDb
      .from("source_documents")
      .update({ status: "failed", error_code: "retry_enqueue_failed" })
      .eq("id", id)
      .eq("status", "failed")
      .eq("error_code", "retry_enqueue_pending");
    if (restoreError) throw restoreError;
    return { status: "queue_failed" };
  }

  const { data: pending, error: pendingError } = await serviceDb
    .from("source_documents")
    .update({ status: "pending", error_code: null, processing_recovery_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "failed")
    .eq("error_code", "retry_enqueue_pending")
    .select("id")
    .maybeSingle();
  if (pendingError) return { status: "enqueue_recovery_required", documentId: id };
  if (pending) return { status: "queued", documentId: id };
  const { data: raced, error: racedError } = await serviceDb
    .from("source_documents")
    .select("status")
    .eq("id", id)
    .maybeSingle();
  if (racedError) throw racedError;
  return raced && ["processing", "ready"].includes(raced.status as string)
    ? { status: "queued", documentId: id }
    : { status: "enqueue_recovery_required", documentId: id };
}

export async function deleteMaterial(
  sessionDb: SupabaseClient,
  serviceDb: SupabaseClient,
  id: string,
): Promise<{ status: "deleted" | "not_found" | "forbidden" | "storage_failed" | "database_failed" }> {
  const { data: material, error: readError } = await sessionDb
    .from("source_documents")
    .select("id, organization_id, uploaded_by_user_id, storage_path")
    .eq("id", id)
    .maybeSingle();
  if (readError) throw readError;
  if (!material) return { status: "not_found" };

  const { data: auth, error: authError } = await sessionDb.auth.getUser();
  if (authError) throw authError;
  if (!auth.user) return { status: "forbidden" };
  if (material.uploaded_by_user_id !== auth.user.id) {
    const { data: elevated, error: roleError } = await sessionDb
      .from("organization_members")
      .select("role")
      .eq("organization_id", material.organization_id as string)
      .eq("user_id", auth.user.id)
      .in("role", ["owner", "admin"])
      .maybeSingle();
    if (roleError) throw roleError;
    if (!elevated) return { status: "forbidden" };
  }

  const { error: storageError } = await serviceDb.storage.from(BUCKET).remove([material.storage_path as string]);
  if (storageError) {
    const { error: recordError } = await serviceDb.from("source_documents").update({ error_code: "cleanup_required" }).eq("id", id);
    if (recordError) throw recordError;
    return { status: "storage_failed" };
  }

  const { data: deleted, error: deleteError } = await serviceDb
    .from("source_documents")
    .delete()
    .eq("id", id)
    .eq("organization_id", material.organization_id as string)
    .eq("storage_path", material.storage_path as string)
    .select("id")
    .maybeSingle();
  if (deleteError || !deleted) {
    await serviceDb.from("source_documents").update({ error_code: "cleanup_required" }).eq("id", id);
    return { status: "database_failed" };
  }
  return { status: "deleted" };
}
