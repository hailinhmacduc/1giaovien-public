import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";
import {
  MAX_MATERIAL_BYTES,
  parseMaterialFilters,
  parseMaterialIdempotencyKey,
  parseMaterialUpload,
  parseMaterialUploadScope,
} from "../../../lib/materials/material-input.js";
import { storeMaterial } from "../../../lib/materials/material-upload.js";
import {
  evaluateMaterialStorage,
  readMaterialStorageUsedBytes,
  toMaterialStorageQuota,
  type MaterialStorageQuota,
} from "../../../lib/materials/material-storage-quota.js";
import { getActivePlanKey } from "../../../lib/billing/service.js";

export async function GET(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(request.url);
  const filters = parseMaterialFilters(url.searchParams);
  if (!filters.ok) return NextResponse.json({ error: "invalid_filters", issues: filters.issues }, { status: 400 });
  let query = supabase
    .from("source_documents")
    .select("id, filename, mime_type, size_bytes, status, grade_id, subject_id, error_code, created_at, updated_at")
    .order("updated_at", { ascending: false });
  if (filters.value.status) query = query.eq("status", filters.value.status);
  if (filters.value.gradeId) query = query.eq("grade_id", filters.value.gradeId);
  if (filters.value.subjectId) query = query.eq("subject_id", filters.value.subjectId);
  const [{ data, error }, { data: grades, error: gradesError }, { data: subjects, error: subjectsError }] = await Promise.all([
    query,
    supabase.from("grades").select("id, name_vi").order("id"),
    supabase.from("subjects").select("id, name_vi").order("name_vi"),
  ]);
  if (error || gradesError || subjectsError) {
    console.error("GET /api/materials failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  let storage: MaterialStorageQuota & { maxFileBytes: number };
  try {
    const [plan, usedBytes] = await Promise.all([
      getActivePlanKey(supabase, user.id),
      readMaterialStorageUsedBytes(supabase, user.id),
    ]);
    storage = { ...toMaterialStorageQuota(plan, usedBytes), maxFileBytes: MAX_MATERIAL_BYTES };
  } catch (storageError) {
    console.error("GET /api/materials failed to resolve storage quota", storageError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  return NextResponse.json({ items: data ?? [], grades: grades ?? [], subjects: subjects ?? [], storage });
}

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "invalid_form" }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "missing_file" }, { status: 400 });
  const parsed = parseMaterialUpload(file);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, maxBytes: MAX_MATERIAL_BYTES }, { status: 400 });
  const scope = parseMaterialUploadScope({ gradeId: form.get("gradeId"), subjectId: form.get("subjectId") });
  if (!scope.ok) return NextResponse.json({ error: "invalid_scope", issues: scope.issues }, { status: 400 });
  const idempotency = parseMaterialIdempotencyKey(request.headers.get("idempotency-key"));
  if (!idempotency.ok) return NextResponse.json({ error: "invalid_idempotency_key" }, { status: 400 });

  const { data: membership, error: membershipError } = await supabase
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();
  if (membershipError) {
    console.error("POST /api/materials failed to resolve organization", membershipError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!membership) return NextResponse.json({ error: "no_organization" }, { status: 403 });
  const organizationId = membership.organization_id as string;

  // A replay of an upload that already has a row was charged on its first
  // attempt; re-charging it here would strand recoverable uploads at the limit.
  const { data: replayed, error: replayError } = await supabase
    .from("source_documents")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("upload_idempotency_key", idempotency.value)
    .maybeSingle();
  if (replayError) {
    console.error("POST /api/materials failed to check upload replay", replayError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!replayed) {
    let quota: MaterialStorageQuota;
    try {
      const [plan, usedBytes] = await Promise.all([
        getActivePlanKey(supabase, user.id),
        readMaterialStorageUsedBytes(supabase, user.id),
      ]);
      quota = toMaterialStorageQuota(plan, usedBytes);
    } catch (quotaError) {
      console.error("POST /api/materials failed to resolve storage quota", quotaError);
      return NextResponse.json({ error: "internal_error" }, { status: 500 });
    }
    const decision = evaluateMaterialStorage(quota, parsed.value.sizeBytes);
    if (!decision.ok) {
      return NextResponse.json(
        {
          error: decision.reason === "plan_excluded" ? "storage_not_in_plan" : "storage_quota_exceeded",
          plan: quota.plan,
          limitBytes: quota.limitBytes,
          usedBytes: quota.usedBytes,
          remainingBytes: quota.remainingBytes,
        },
        { status: decision.reason === "plan_excluded" ? 403 : 413 },
      );
    }
  }

  try {
    const result = await storeMaterial({
      service: createServiceSupabase(),
      organizationId,
      userId: user.id,
      meta: parsed.value,
      scope: scope.value,
      idempotencyKey: idempotency.value,
      bytes: Buffer.from(await file.arrayBuffer()),
    });
    if (result.status === "stored") return NextResponse.json({ documentId: result.documentId, status: "ready" }, { status: 201 });
    if (result.status === "upload_in_progress") return NextResponse.json({ error: "upload_in_progress", documentId: result.documentId }, { status: 409 });
    if (result.status === "existing_failed") return NextResponse.json({ error: "existing_failed", documentId: result.documentId, errorCode: result.errorCode }, { status: 409 });
    if (result.status === "invalid_scope") return NextResponse.json({ error: "invalid_scope" }, { status: 400 });
    if (result.status === "idempotency_conflict") return NextResponse.json({ error: "idempotency_conflict" }, { status: 409 });
    if (result.status === "bucket_not_private") return NextResponse.json({ error: "storage_privacy_misconfigured" }, { status: 503 });
    if (result.status === "storage_recovery_required") return NextResponse.json({ documentId: result.documentId, error: "storage_recovery_required" }, { status: 502 });
    return NextResponse.json({ error: result.status }, { status: 502 });
  } catch (error) {
    console.error("POST /api/materials failed to store file", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
