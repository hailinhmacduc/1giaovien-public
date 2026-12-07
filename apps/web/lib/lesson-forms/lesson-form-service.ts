import type { SupabaseClient } from "@supabase/supabase-js";
import type IORedis from "ioredis";
import { buildFormSuggestionInput, parseLessonFormV1, parseLessonPlanCustomV1, type LessonFormV1 } from "@soanday/ai-contracts";
import { createRedisConnection, isInteractiveAiSerializedValueWithinLimit, QUEUE } from "@soanday/domain";
import { normalizeEducationLevel } from "@soanday/domain/src/homeroom/gradebook-policy.js";
import { filterSubjectsByLevel } from "@soanday/domain/src/homeroom/subject-catalog.js";
import { enqueueInteractiveAi } from "../ai/interactive-jobs.js";
import { matchDetectedSubject } from "./form-tree.js";
import { getQueue } from "../queue.js";

/**
 * "Form của tôi" — sample giáo án uploads analyzed into reusable lesson forms.
 * Routes stay thin adapters around these functions.
 */

export const LESSON_FORM_MAX_BYTES = 20 * 1024 * 1024;
/** Analyses a teacher may start per rolling 24 hours (each one is an AI call). */
export const LESSON_FORM_DAILY_LIMIT = 10;
/** An analysis still `analyzing` after this long with no live job is reported as failed. */
export const LESSON_FORM_STALE_MS = 15 * 60 * 1000;

const BUCKET = "materials";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PDF_MIME = "application/pdf";

export type LessonFormMimeType = typeof DOCX_MIME | typeof PDF_MIME;

export type SampleFormUploadCheck =
  | { ok: true; fileName: string; mimeType: LessonFormMimeType; extension: "docx" | "pdf" }
  | { ok: false; error: "invalid_filename" | "legacy_doc" | "unsupported_type" | "empty_file" | "file_too_large" };

/**
 * Validates an upload by extension AND magic bytes — browsers report .docx
 * with inconsistent MIME types (or none), so the declared type is ignored.
 */
export function checkSampleFormUpload(input: { name: string; size: number }, head: Uint8Array): SampleFormUploadCheck {
  // eslint-disable-next-line no-control-regex
  const fileName = input.name.trim().normalize("NFC").replace(/[\\/\u0000-\u001f]/g, "_");
  if (!fileName || fileName.length > 255) return { ok: false, error: "invalid_filename" };
  const extension = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase();
  if (extension === "doc") return { ok: false, error: "legacy_doc" };
  if (!Number.isInteger(input.size) || input.size <= 0) return { ok: false, error: "empty_file" };
  if (input.size > LESSON_FORM_MAX_BYTES) return { ok: false, error: "file_too_large" };
  const startsWith = (...bytes: number[]) => bytes.every((byte, index) => head[index] === byte);
  if (extension === "docx" && startsWith(0x50, 0x4b, 0x03, 0x04)) return { ok: true, fileName, mimeType: DOCX_MIME, extension };
  if (extension === "pdf" && startsWith(0x25, 0x50, 0x44, 0x46, 0x2d)) return { ok: true, fileName, mimeType: PDF_MIME, extension };
  // An old binary .doc renamed to .docx starts with the OLE2 signature.
  if (startsWith(0xd0, 0xcf, 0x11, 0xe0)) return { ok: false, error: "legacy_doc" };
  return { ok: false, error: "unsupported_type" };
}

export interface LessonFormSummary {
  id: string;
  name: string;
  status: "analyzing" | "ready" | "failed";
  errorCode: string | null;
  analysisMode: "ai" | "fallback" | null;
  sourceFileName: string;
  createdAt: string;
  updatedAt: string;
}

export interface LessonFormDetail extends LessonFormSummary {
  structure: LessonFormV1 | null;
}

const SUMMARY_COLUMNS = "id, name, status, error_code, analysis_mode, source_file_name, created_at, updated_at";

type Row = Record<string, unknown>;

function toSummary(row: Row): LessonFormSummary {
  return {
    id: row.id as string,
    name: row.name as string,
    status: row.status as LessonFormSummary["status"],
    errorCode: (row.error_code as string | null) ?? null,
    analysisMode: (row.analysis_mode as LessonFormSummary["analysisMode"]) ?? null,
    sourceFileName: row.source_file_name as string,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export class LessonFormServiceError extends Error {
  constructor(
    readonly code: "no_organization" | "daily_limit_reached" | "storage_failed" | "not_found" | "not_ready" | "invalid_structure" | "needs_info",
    readonly status: number,
    readonly details?: Record<string, unknown>,
  ) {
    super(code);
    this.name = "LessonFormServiceError";
  }
}

export async function listLessonForms(db: SupabaseClient, userId: string): Promise<LessonFormSummary[]> {
  const { data, error } = await db
    .from("lesson_forms")
    .select(SUMMARY_COLUMNS)
    .eq("owner_user_id", userId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  return (data ?? []).map((row) => toSummary(row as Row));
}

/**
 * Upload → storage → `analyzing` row → analysis job. `db` is the caller's
 * session client (membership); `service` writes storage and the row, since
 * teachers cannot insert into lesson_forms themselves.
 */
export async function createLessonFormFromUpload(args: {
  db: SupabaseClient;
  service: SupabaseClient;
  userId: string;
  upload: Extract<SampleFormUploadCheck, { ok: true }>;
  bytes: Buffer;
  enqueue?: typeof enqueueInteractiveAi;
  now?: Date;
}): Promise<LessonFormSummary> {
  const { db, service, userId, upload, bytes } = args;
  const now = args.now ?? new Date();

  const { data: membership, error: membershipError } = await db
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", userId)
    .limit(1)
    .maybeSingle();
  if (membershipError) throw membershipError;
  if (!membership) throw new LessonFormServiceError("no_organization", 403);
  const organizationId = membership.organization_id as string;

  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error: countError } = await service
    .from("lesson_forms")
    .select("id", { count: "exact", head: true })
    .eq("owner_user_id", userId)
    .gte("created_at", since);
  if (countError) throw countError;
  if ((count ?? 0) >= LESSON_FORM_DAILY_LIMIT) throw new LessonFormServiceError("daily_limit_reached", 429);

  const formId = crypto.randomUUID();
  const storagePath = `lesson-forms/${organizationId}/${formId}/source.${upload.extension}`;
  const { error: uploadError } = await service.storage.from(BUCKET).upload(storagePath, bytes, {
    contentType: upload.mimeType,
    upsert: false,
  });
  if (uploadError) {
    console.error("lesson form upload failed", { name: uploadError.name, message: uploadError.message });
    throw new LessonFormServiceError("storage_failed", 502);
  }

  const jobId = `ai-authoring-${crypto.randomUUID()}`;
  const { data: row, error: insertError } = await service
    .from("lesson_forms")
    .insert({
      id: formId,
      organization_id: organizationId,
      owner_user_id: userId,
      name: upload.fileName.replace(/\.(docx|pdf)$/i, "").slice(0, 120).trim() || "Form giáo án mẫu",
      status: "analyzing",
      source_file_name: upload.fileName,
      source_mime_type: upload.mimeType,
      source_storage_path: storagePath,
      analysis_job_id: jobId,
    })
    .select(SUMMARY_COLUMNS)
    .single();
  if (insertError) {
    await service.storage.from(BUCKET).remove([storagePath]).then(() => undefined, () => undefined);
    throw insertError;
  }

  try {
    await (args.enqueue ?? enqueueInteractiveAi)({
      version: 1,
      kind: "lesson_form_analyze",
      jobId,
      userId,
      organizationId,
      context: { formId },
    });
  } catch (enqueueError) {
    console.error("lesson form analysis enqueue failed", enqueueError);
    await service.from("lesson_forms").update({ status: "failed", error_code: "ai_unavailable", updated_at: now.toISOString() }).eq("id", formId);
    return { ...toSummary(row as Row), status: "failed", errorCode: "ai_unavailable" };
  }
  return toSummary(row as Row);
}

/**
 * Reads one form. While it is `analyzing`, reconciles with the queue so a job
 * that failed (or vanished) never leaves the teacher waiting forever.
 */
export async function getLessonForm(args: {
  db: SupabaseClient;
  service: SupabaseClient;
  userId: string;
  formId: string;
  jobState?: (jobId: string) => Promise<{ state: string; failedReason?: string } | null>;
  now?: Date;
}): Promise<LessonFormDetail> {
  const { db, service, userId, formId } = args;
  const { data, error } = await db
    .from("lesson_forms")
    .select(`${SUMMARY_COLUMNS}, structure, analysis_job_id`)
    .eq("id", formId)
    .eq("owner_user_id", userId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new LessonFormServiceError("not_found", 404);
  const row = data as Row;
  const detail: LessonFormDetail = { ...toSummary(row), structure: null };
  if (detail.status === "ready") {
    const parsed = parseLessonFormV1(row.structure);
    return parsed.ok ? { ...detail, structure: parsed.value } : { ...detail, status: "failed", errorCode: "invalid_structure" };
  }
  if (detail.status !== "analyzing") return detail;

  const now = args.now ?? new Date();
  const jobId = row.analysis_job_id as string | null;
  let failureCode: string | null = null;
  try {
    const job = jobId ? await (args.jobState ?? readJobState)(jobId) : null;
    if (job?.state === "failed") {
      failureCode = /^interactive_ai_error:([a-z][a-z0-9_]{2,63})$/u.exec(job.failedReason ?? "")?.[1] ?? "ai_unavailable";
    } else if (!job && now.getTime() - Date.parse(detail.createdAt) > LESSON_FORM_STALE_MS) {
      failureCode = "analysis_timeout";
    }
  } catch (queueError) {
    console.error("lesson form job state lookup failed", queueError);
  }
  if (failureCode) {
    await service
      .from("lesson_forms")
      .update({ status: "failed", error_code: failureCode, updated_at: now.toISOString() })
      .eq("id", formId)
      .eq("status", "analyzing");
    return { ...detail, status: "failed", errorCode: failureCode };
  }
  return detail;
}

async function readJobState(jobId: string): Promise<{ state: string; failedReason?: string } | null> {
  const job = await getQueue(QUEUE.interactiveAuthoring).getJob(jobId);
  if (!job) return null;
  return { state: await job.getState(), failedReason: job.failedReason };
}

/** Teacher edits from the preview dialog: rename and/or replace the tree (validated). */
export async function updateLessonForm(args: {
  db: SupabaseClient;
  userId: string;
  formId: string;
  body: unknown;
}): Promise<LessonFormDetail> {
  const body = (typeof args.body === "object" && args.body !== null ? args.body : {}) as { name?: unknown; structure?: unknown };
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : undefined;
  if (name !== undefined && name.length === 0) throw new LessonFormServiceError("invalid_structure", 400);

  const { data: current, error: readError } = await args.db
    .from("lesson_forms")
    .select("status, structure")
    .eq("id", args.formId)
    .eq("owner_user_id", args.userId)
    .is("deleted_at", null)
    .maybeSingle();
  if (readError) throw readError;
  if (!current) throw new LessonFormServiceError("not_found", 404);
  if (current.status !== "ready") throw new LessonFormServiceError("not_ready", 409);

  const baseStructure = body.structure !== undefined ? body.structure : current.structure;
  if (typeof baseStructure !== "object" || baseStructure === null) throw new LessonFormServiceError("invalid_structure", 400);
  const candidate = { ...(baseStructure as Record<string, unknown>), ...(name !== undefined ? { name } : {}) };
  const parsed = parseLessonFormV1(candidate);
  if (!parsed.ok) throw new LessonFormServiceError("invalid_structure", 400);

  const { data, error } = await args.db
    .from("lesson_forms")
    .update({ name: parsed.value.name, structure: parsed.value, updated_at: new Date().toISOString() })
    .eq("id", args.formId)
    .eq("owner_user_id", args.userId)
    .is("deleted_at", null)
    .select(SUMMARY_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new LessonFormServiceError("not_found", 404);
  return { ...toSummary(data as Row), structure: parsed.value };
}

/** Soft delete; lessons already written with the form keep their own copy of the tree. */
export async function deleteLessonForm(args: { db: SupabaseClient; service: SupabaseClient; userId: string; formId: string }): Promise<void> {
  const stamp = new Date().toISOString();
  const { data, error } = await args.db
    .from("lesson_forms")
    .update({ deleted_at: stamp, updated_at: stamp })
    .eq("id", args.formId)
    .eq("owner_user_id", args.userId)
    .is("deleted_at", null)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new LessonFormServiceError("not_found", 404);
  // Ảnh trong giáo án soạn từ form này được đọc thẳng từ file gốc, nên còn
  // giáo án nào dùng form thì giữ file lại; xoá đi là giáo án mất hết tranh.
  const { data: inUse } = await args.service
    .from("lesson_plans")
    .select("id")
    .contains("input_config", { sampleFormId: args.formId })
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();
  if (inUse) return;
  const { data: source } = await args.service.from("lesson_forms").select("source_storage_path").eq("id", args.formId).maybeSingle();
  const path = (source as { source_storage_path?: string } | null)?.source_storage_path;
  if (path) await args.service.storage.from(BUCKET).remove([path]).then(() => undefined, () => undefined);
}

/** Loads a ready form for create-draft through the caller's RLS client. */
export async function loadReadyLessonForm(db: SupabaseClient, userId: string, formId: string): Promise<LessonFormV1 | null> {
  const { data, error } = await db
    .from("lesson_forms")
    .select("status, structure")
    .eq("id", formId)
    .eq("owner_user_id", userId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.status !== "ready") return null;
  const parsed = parseLessonFormV1(data.structure);
  return parsed.ok ? parsed.value : null;
}

// ---------------------------------------------------------------------------
// Editor assistant (AI gợi ý / AI kiểm tra) — free, capped per day
// ---------------------------------------------------------------------------

export const LESSON_FORM_ASSIST_DAILY_LIMITS = Object.freeze({ suggest: 60, review: 10 });
export type LessonFormAssistAction = keyof typeof LESSON_FORM_ASSIST_DAILY_LIMITS;

export class LessonFormAssistError extends Error {
  constructor(readonly code: "not_found" | "unsupported_lesson_schema" | "invalid_content" | "content_too_large" | "daily_limit_reached" | "no_organization", readonly status: number) {
    super(code);
    this.name = "LessonFormAssistError";
  }
}

let assistRedis: IORedis | undefined;

/** Atomically counts one assistant call against today's (Vietnam time) allowance; false when the cap is reached. */
export async function consumeLessonFormAssistAllowance(
  userId: string,
  action: LessonFormAssistAction,
  options: { redis?: Pick<IORedis, "incr" | "expire">; now?: Date } = {},
): Promise<{ allowed: boolean; used: number; limit: number }> {
  const redis = options.redis ?? (assistRedis ??= createRedisConnection());
  const day = new Date((options.now ?? new Date()).getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const key = `lesson-form-assist:${action}:${userId}:${day}`;
  const used = await redis.incr(key);
  if (used === 1) await redis.expire(key, 36 * 60 * 60);
  const limit = LESSON_FORM_ASSIST_DAILY_LIMITS[action];
  return { allowed: used <= limit, used, limit };
}

/**
 * Validates the editor's current plan snapshot for a lesson the caller can
 * see, charges the daily allowance and queues the assistant job. The snapshot
 * (not the stored row) is used so suggestions follow unsaved edits too.
 */
export async function startLessonFormAssist(args: {
  db: SupabaseClient;
  userId: string;
  lessonPlanId: string;
  body: unknown;
  enqueue?: typeof enqueueInteractiveAi;
  allowance?: typeof consumeLessonFormAssistAllowance;
}): Promise<{ jobId: string; statusUrl: string; remaining: number }> {
  const body = (typeof args.body === "object" && args.body !== null ? args.body : {}) as Record<string, unknown>;
  const action = body.action === "suggest" || body.action === "review" ? body.action : null;
  if (!action) throw new LessonFormAssistError("invalid_content", 400);

  const { data: lesson, error } = await args.db
    .from("lesson_plans")
    .select("id, organization_id, working_schema_version")
    .eq("id", args.lessonPlanId)
    .maybeSingle();
  if (error) throw error;
  if (!lesson) throw new LessonFormAssistError("not_found", 404);
  if (lesson.working_schema_version !== "lesson-plan-custom-v1") throw new LessonFormAssistError("unsupported_lesson_schema", 409);

  const plan = parseLessonPlanCustomV1(body.content);
  if (!plan.ok) throw new LessonFormAssistError("invalid_content", 400);
  const nodeId = typeof body.nodeId === "string" ? body.nodeId : null;
  if (action === "suggest" && (!nodeId || !buildFormSuggestionInput({ plan: plan.value, nodeId }))) {
    throw new LessonFormAssistError("invalid_content", 400);
  }

  const { data: membership, error: membershipError } = await args.db
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", args.userId)
    .eq("organization_id", lesson.organization_id as string)
    .maybeSingle();
  if (membershipError) throw membershipError;
  if (!membership) throw new LessonFormAssistError("no_organization", 403);

  const job = {
    version: 1 as const,
    kind: "lesson_form_assist" as const,
    jobId: `ai-authoring-${crypto.randomUUID()}`,
    userId: args.userId,
    organizationId: lesson.organization_id as string,
    context: {
      lessonPlanId: args.lessonPlanId,
      action,
      plan: plan.value as unknown as Record<string, never>,
      ...(action === "suggest" ? { nodeId } : {}),
      ...(typeof body.instruction === "string" && body.instruction.trim() ? { instruction: body.instruction.trim().slice(0, 500) } : {}),
    },
  };
  if (!isInteractiveAiSerializedValueWithinLimit(job)) throw new LessonFormAssistError("content_too_large", 413);

  const allowance = await (args.allowance ?? consumeLessonFormAssistAllowance)(args.userId, action);
  if (!allowance.allowed) throw new LessonFormAssistError("daily_limit_reached", 429);
  const queued = await (args.enqueue ?? enqueueInteractiveAi)(job);
  return { ...queued, remaining: Math.max(0, allowance.limit - allowance.used) };
}

// ---------------------------------------------------------------------------
// Lesson straight from a form: info read from the sample, asked only if missing
// ---------------------------------------------------------------------------

export interface LessonFromFormInput {
  gradeId?: number;
  subjectId?: string;
  title?: string;
  durationMinutes?: number;
}

/**
 * Creates the lesson for a ready form without asking the teacher for what the
 * sample already states: tên bài, lớp, môn and số tiết come from the sample
 * (then the teacher's "Mặc định soạn bài"); only a missing lớp/môn is returned
 * as `needs_info` so the page can ask for exactly that.
 */
export async function createLessonFromForm(args: {
  db: SupabaseClient;
  userId: string;
  formId: string;
  body: unknown;
  createDraft: (db: SupabaseClient, userId: string, input: unknown) => Promise<{ id: string }>;
}): Promise<{ id: string }> {
  const { db, userId, formId } = args;
  const body = (typeof args.body === "object" && args.body !== null ? args.body : {}) as Record<string, unknown>;
  const form = await loadReadyLessonForm(db, userId, formId);
  if (!form) throw new LessonFormServiceError("not_ready", 409);

  const content: "keep" | "blank" = body.content === "blank" ? "blank" : "keep";

  // "Sửa giáo án" bấm lần thứ hai phải mở lại đúng bài đang sửa, không đẻ thêm
  // một bản trùng mất hết chỉnh sửa trước đó. Giáo án tạo trước khi có hai nút
  // (không có sampleFormContent) cũng là bản giữ nội dung.
  if (content === "keep") {
    const { data: existing, error: existingError } = await db
      .from("lesson_plans")
      .select("id")
      .eq("owner_user_id", userId)
      .is("deleted_at", null)
      .contains("input_config", { authoringMode: "sample_form", sampleFormId: formId })
      .or("input_config->>sampleFormContent.is.null,input_config->>sampleFormContent.eq.keep")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existingError) throw existingError;
    if (existing?.id) return { id: existing.id as string };
  }

  const [{ data: grades, error: gradesError }, { data: subjects, error: subjectsError }, { data: preferences }] = await Promise.all([
    db.from("grades").select("id, education_level_code, name_vi").order("id"),
    db.from("subjects").select("id, name_vi").order("name_vi"),
    db.from("teacher_preferences").select("default_grade_id, default_subject_id, default_duration_minutes").maybeSingle(),
  ]);
  if (gradesError) throw gradesError;
  if (subjectsError) throw subjectsError;
  const gradeRows = (grades ?? []) as { id: number; education_level_code: string; name_vi: string }[];
  const subjectRows = (subjects ?? []) as { id: string; name_vi: string }[];
  const prefs = preferences as { default_grade_id: number | null; default_subject_id: string | null; default_duration_minutes: number | null } | null;
  const detected = form.detected;

  const requestedGrade = Number.isInteger(body.gradeId) ? Number(body.gradeId) : null;
  const grade = gradeRows.find((row) => row.id === (requestedGrade ?? detected?.grade ?? prefs?.default_grade_id ?? -1)) ?? null;
  const levelSubjects = grade ? filterSubjectsByLevel(subjectRows, normalizeEducationLevel(grade.education_level_code)) : [];
  const requestedSubject = typeof body.subjectId === "string" ? subjectRows.find((row) => row.id === body.subjectId) ?? null : null;
  const subject = requestedSubject
    ?? matchDetectedSubject(levelSubjects, detected?.subject)
    ?? levelSubjects.find((row) => row.id === prefs?.default_subject_id)
    ?? null;
  const title = (typeof body.title === "string" && body.title.trim() ? body.title.trim() : detected?.title?.trim() || form.name).slice(0, 300);
  const periodMinutes = grade?.education_level_code === "primary" ? 35 : 45;
  const requestedDuration = Number.isInteger(body.durationMinutes) ? Number(body.durationMinutes) : null;
  const durationMinutes = Math.min(600, Math.max(1,
    requestedDuration ?? (detected?.periods ? detected.periods * periodMinutes : prefs?.default_duration_minutes ?? periodMinutes)));

  if (!grade || !subject) {
    throw new LessonFormServiceError("needs_info", 422, {
      missing: [!grade ? "grade" : null, !subject ? "subject" : null].filter(Boolean),
      title,
      gradeId: grade?.id ?? null,
      detectedSubject: detected?.subject ?? null,
      durationMinutes,
    });
  }

  return args.createDraft(db, userId, {
    title,
    gradeId: grade.id,
    subjectId: subject.id,
    durationMinutes,
    inputConfig: {
      topicMode: "free_topic",
      topic: title,
      authoringMode: "sample_form",
      sampleFormId: formId,
      sampleFormFill: "manual",
      sampleFormContent: content,
    },
  });
}
