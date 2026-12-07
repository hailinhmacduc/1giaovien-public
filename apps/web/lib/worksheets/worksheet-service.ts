import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  adaptLessonPlanV2ToV1,
  validateWorksheetBlueprintForSettings,
  toStudentWorksheet,
  parseWorksheetCreationSettings,
  validateWorksheetDocumentForOutcomes,
  type WorksheetPlanJob,
  type WorksheetRewriteJob,
  type WorksheetBlueprintV1,
  type WorksheetCreationSettings,
  type WorksheetDocumentV1,
} from "@soanday/domain";
import {
  parseLessonPlanV1,
  parseLessonPlanV2,
  parseWorksheetSourceSnapshot,
  type WorksheetAiSource,
  type WorksheetSourceSnapshot,
} from "@soanday/ai-contracts";
import { resolveGroundingPack } from "@soanday/db";
import { createServiceSupabase } from "../supabase/service.js";

export class WorksheetServiceError extends Error {
  constructor(public readonly code: "not_found" | "source_invalid" | "blueprint_invalid" | "revision_conflict" | "export_conflict" | "export_not_ready", message: string) {
    super(message);
    this.name = "WorksheetServiceError";
  }
}

export interface ResolvedWorksheetSource {
  lessonPlanVersionId: string | null;
  lessonPlanId: string | null;
  organizationId: string;
  source: WorksheetAiSource;
  outcomeIds: string[];
  sourceSnapshot: WorksheetSourceSnapshot;
}

export async function resolveWorksheetSource(
  db: SupabaseClient,
  versionId: string,
): Promise<ResolvedWorksheetSource> {
  const versionResult = await db
    .from("lesson_plan_versions")
    .select("id, lesson_plan_id, content")
    .eq("id", versionId)
    .maybeSingle();
  if (versionResult.error) throw versionResult.error;
  if (!versionResult.data) throw new WorksheetServiceError("not_found", "Frozen lesson version not found");

  const lessonResult = await db
    .from("lesson_plans")
    .select("id, organization_id, title, grade_id, subject_id, duration_minutes")
    .eq("id", versionResult.data.lesson_plan_id as string)
    .maybeSingle();
  if (lessonResult.error) throw lessonResult.error;
  if (!lessonResult.data) throw new WorksheetServiceError("not_found", "Lesson plan not found");

  const v1 = parseLessonPlanV1(versionResult.data.content);
  const parsedPlan = v1.ok
    ? v1.value
    : (() => {
        const v2 = parseLessonPlanV2(versionResult.data.content);
        return v2.ok ? adaptLessonPlanV2ToV1(v2.value) : null;
      })();
  if (!parsedPlan || parsedPlan.objectives.length === 0) {
    throw new WorksheetServiceError("source_invalid", "Frozen lesson does not contain structured objectives");
  }

  const outcomeIds = parsedPlan.objectives.map((objective) => objective.id).filter(Boolean);
  if (outcomeIds.length === 0) throw new WorksheetServiceError("source_invalid", "Frozen lesson has no learning outcomes");
  const source: WorksheetAiSource = {
    sourceType: "LESSON_PLAN",
    lessonPlanVersionId: versionId,
    title: parsedPlan.metadata.title || String(lessonResult.data.title),
    grade: parsedPlan.metadata.grade,
    subject: parsedPlan.metadata.subject,
    durationMinutes: parsedPlan.metadata.durationMinutes,
    objectives: outcomeIds,
    activities: parsedPlan.activities.map((activity) => ({
      id: activity.id,
      title: activity.title,
      content: activity.resources,
      product: activity.expectedProducts,
    })),
  };
  return {
    lessonPlanVersionId: versionId,
    lessonPlanId: versionResult.data.lesson_plan_id as string,
    organizationId: lessonResult.data.organization_id as string,
    source,
    outcomeIds,
    sourceSnapshot: { sourceType: "LESSON_PLAN", source, outcomeIds },
  };
}

export async function resolveWorksheetSourceForSettings(
  db: SupabaseClient,
  userId: string,
  settings: WorksheetCreationSettings,
): Promise<ResolvedWorksheetSource> {
  if (settings.sourceType === "LESSON_PLAN") {
    if (!settings.lessonPlanVersionId) throw new WorksheetServiceError("source_invalid", "Lesson plan source is missing a frozen version");
    return resolveWorksheetSource(db, settings.lessonPlanVersionId);
  }

  const organizationId = await resolveUserOrganizationId(db, userId);
  if (settings.sourceType === "TEXTBOOK") return resolveTextbookWorksheetSource(settings, organizationId);
  if (settings.sourceType === "MATERIAL") {
    throw new WorksheetServiceError("source_invalid", "Kho học liệu chỉ lưu trữ và xem tài liệu gốc; không dùng làm nguồn tạo phiếu");
  }
  return resolveFreeTextWorksheetSource(settings, organizationId);
}

async function resolveUserOrganizationId(db: SupabaseClient, userId: string): Promise<string> {
  const { data, error } = await db.from("organization_members").select("organization_id").eq("user_id", userId).limit(1).maybeSingle();
  if (error) throw error;
  if (!data?.organization_id) throw new WorksheetServiceError("not_found", "Teacher organization not found");
  return data.organization_id as string;
}

async function resolveTextbookWorksheetSource(settings: WorksheetCreationSettings, organizationId: string): Promise<ResolvedWorksheetSource> {
  if (!settings.textbookScope) throw new WorksheetServiceError("source_invalid", "SGK source is missing a lesson scope");
  try {
    const serviceDb = createServiceSupabase();
    const pack = await resolveGroundingPack(serviceDb, {
      scope: settings.textbookScope,
      query: [settings.freeTitle, settings.freeText].filter(Boolean).join(" "),
      maxTextEvidence: 8,
      maxTextCharacters: 24_000,
    });
    const identity = `TEXTBOOK:${settings.textbookScope.textbookLessonId}`;
    const evidenceText = pack.evidence.map((evidence) => `[${evidence.ref}] tr. ${evidence.pageStart}–${evidence.pageEnd}: ${evidence.text}`).join("\n\n");
    const source: WorksheetAiSource = {
      sourceType: "TEXTBOOK",
      lessonPlanVersionId: identity,
      title: pack.lessonTitle,
      grade: settings.textbookScope.gradeId,
      subject: "SGK",
      durationMinutes: settings.targetMinutes,
      objectives: [identity],
      activities: [{ id: "sgk-source", title: "Nội dung SGK", content: pack.evidence.map((evidence) => evidence.text), product: [] }],
      context: {
        label: pack.textbookLabel,
        text: evidenceText,
        citations: pack.evidence.map((evidence) => ({ ref: evidence.ref, pageStart: evidence.pageStart, pageEnd: evidence.pageEnd })),
      },
    };
    return { lessonPlanVersionId: null, lessonPlanId: null, organizationId, source, outcomeIds: [identity], sourceSnapshot: { sourceType: "TEXTBOOK", source, outcomeIds: [identity] } };
  } catch (error) {
    if (error instanceof WorksheetServiceError) throw error;
    throw new WorksheetServiceError("source_invalid", "SGK chưa có nguồn đã kiểm duyệt hoặc chưa sẵn sàng để tạo phiếu");
  }
}

function resolveFreeTextWorksheetSource(settings: WorksheetCreationSettings, organizationId: string): ResolvedWorksheetSource {
  if (!settings.freeTitle || settings.freeGrade === undefined || !settings.freeSubject || !settings.freeText) {
    throw new WorksheetServiceError("source_invalid", "Mô tả tự do cần đủ tên bài, lớp, môn và nội dung");
  }
  const fingerprint = createHash("sha256").update(`${settings.freeTitle}\n${settings.freeGrade}\n${settings.freeSubject}\n${settings.freeText}`).digest("hex").slice(0, 24);
  const identity = `FREE_TEXT:${fingerprint}`;
  const source: WorksheetAiSource = {
    sourceType: "FREE_TEXT",
    lessonPlanVersionId: identity,
    title: settings.freeTitle,
    grade: settings.freeGrade,
    subject: settings.freeSubject,
    durationMinutes: settings.targetMinutes,
    objectives: [identity],
    activities: [{ id: "free-text-source", title: settings.freeTitle, content: [settings.freeText], product: [] }],
    context: { label: "Mô tả của giáo viên", text: settings.freeText },
  };
  return { lessonPlanVersionId: null, lessonPlanId: null, organizationId, source, outcomeIds: [identity], sourceSnapshot: { sourceType: "FREE_TEXT", source, outcomeIds: [identity] } };
}

export async function prepareWorksheetPlanJob(
  db: SupabaseClient,
  userId: string,
  settings: WorksheetCreationSettings,
): Promise<WorksheetPlanJob> {
  const source = await resolveWorksheetSourceForSettings(db, userId, settings);
  return {
    version: 1,
    kind: "worksheet_plan",
    jobId: `ai-authoring-${randomUUID()}`,
    userId,
    organizationId: source.organizationId,
    context: {
      worksheetId: randomUUID(),
      revisionId: randomUUID(),
      settings,
      sourceSnapshot: source.sourceSnapshot,
    },
  };
}

export async function getWorksheetForViewer(
  db: SupabaseClient,
  worksheetId: string,
  view: "student" | "teacher",
) {
  const worksheetResult = await db.from("worksheets")
    .select("id, organization_id, created_by_user_id, lesson_plan_version_id, title, source_type, worksheet_type, status, settings, current_revision_id, last_error_code, created_at, updated_at")
    .eq("id", worksheetId)
    .maybeSingle();
  if (worksheetResult.error) throw worksheetResult.error;
  if (!worksheetResult.data) throw new WorksheetServiceError("not_found", "Worksheet not found");

  let revision: Record<string, unknown> | null = null;
  if (worksheetResult.data.current_revision_id) {
    const revisionResult = await db.from("worksheet_revisions")
      .select("id, worksheet_id, revision_no, blueprint, document, origin, parent_revision_id, created_by_user_id, created_at, updated_at")
      .eq("id", worksheetResult.data.current_revision_id as string)
      .maybeSingle();
    if (revisionResult.error) throw revisionResult.error;
    revision = revisionResult.data as Record<string, unknown> | null;
  }

  const settings = (worksheetResult.data.settings ?? {}) as { includeTeacherAnswer?: unknown };
  if (revision?.document && (view === "student" || settings.includeTeacherAnswer !== true)) {
    const parsed = revision.document as WorksheetDocumentV1;
    revision = { ...revision, document: toStudentWorksheet(parsed) };
  }
  return { worksheet: worksheetResult.data, revision, view };
}

export async function saveWorksheetBlueprint(
  db: SupabaseClient,
  userId: string,
  worksheetId: string,
  expectedRevisionNo: number,
  blueprint: unknown,
) {
  const worksheetResult = await db.from("worksheets")
    .select("id, settings, source_type, source_snapshot, lesson_plan_version_id, current_revision_id, status, organization_id")
    .eq("id", worksheetId)
    .maybeSingle();
  if (worksheetResult.error) throw worksheetResult.error;
  if (!worksheetResult.data || !worksheetResult.data.current_revision_id) throw new WorksheetServiceError("not_found", "Worksheet not found");
  const currentResult = await db.from("worksheet_revisions")
    .select("id, revision_no, blueprint, document")
    .eq("id", worksheetResult.data.current_revision_id as string)
    .maybeSingle();
  if (currentResult.error) throw currentResult.error;
  if (!currentResult.data) throw new WorksheetServiceError("not_found", "Worksheet revision not found");
  if (Number(currentResult.data.revision_no) !== expectedRevisionNo) throw new WorksheetServiceError("revision_conflict", "Worksheet revision changed");

  const settings = parseWorksheetCreationSettings(worksheetResult.data.settings);
  if (!settings.ok) throw new WorksheetServiceError("blueprint_invalid", settings.errors.join("; "));
  const source = await resolveWorksheetSourceForWorksheet(db, worksheetResult.data);
  const validated = validateWorksheetBlueprintForSettings(blueprint, settings.value, source.outcomeIds, source.source.lessonPlanVersionId);
  if (!validated.ok) throw new WorksheetServiceError("blueprint_invalid", validated.errors.join("; "));

  const revisionInsert = await db.from("worksheet_revisions").insert({
    worksheet_id: worksheetId,
    revision_no: Number(currentResult.data.revision_no) + 1,
    blueprint: validated.value,
    document: null,
    origin: "USER",
    parent_revision_id: currentResult.data.id,
    created_by_user_id: userId,
  }).select("id, revision_no, blueprint").single();
  if (revisionInsert.error) {
    if (revisionInsert.error.code === "23505") throw new WorksheetServiceError("revision_conflict", "Worksheet revision changed");
    throw revisionInsert.error;
  }
  const update = await db.from("worksheets")
    .update({ status: "BLUEPRINT_READY", current_revision_id: revisionInsert.data.id, last_error_code: null })
    .eq("id", worksheetId)
    .select("id")
    .single();
  if (update.error) throw update.error;
  return { revisionNo: revisionInsert.data.revision_no, blueprint: validated.value };
}

export async function saveWorksheetDocument(
  db: SupabaseClient,
  userId: string,
  worksheetId: string,
  expectedRevisionNo: number,
  document: unknown,
) {
  const context = await currentWorksheetContext(db, worksheetId, expectedRevisionNo);
  const source = await resolveWorksheetSourceForWorksheet(db, context.worksheet);
  const validated = validateWorksheetDocumentForOutcomes(document, source.outcomeIds);
  if (!validated.ok) throw new WorksheetServiceError("blueprint_invalid", validated.errors.join("; "));
  const revisionInsert = await db.from("worksheet_revisions").insert({
    worksheet_id: worksheetId,
    revision_no: Number(context.revision.revision_no) + 1,
    blueprint: null,
    document: validated.value,
    origin: "USER",
    parent_revision_id: context.revision.id,
    created_by_user_id: userId,
  }).select("id, revision_no, document").single();
  if (revisionInsert.error) {
    if (revisionInsert.error.code === "23505") throw new WorksheetServiceError("revision_conflict", "Worksheet revision changed");
    throw revisionInsert.error;
  }
  const update = await db.from("worksheets")
    .update({ status: "EDITING", current_revision_id: revisionInsert.data.id, last_error_code: null })
    .eq("id", worksheetId)
    .select("id")
    .single();
  if (update.error) throw update.error;
  return { revisionNo: revisionInsert.data.revision_no, document: validated.value };
}

export async function prepareWorksheetRewriteJob(
  db: SupabaseClient,
  userId: string,
  worksheetId: string,
  expectedRevisionNo: number,
  questionId: string,
  instruction?: string,
  mode: "suggest" | "direct" = "direct",
): Promise<WorksheetRewriteJob> {
  const context = await currentWorksheetContext(db, worksheetId, expectedRevisionNo);
  const source = await resolveWorksheetSourceForWorksheet(db, context.worksheet);
  const current = validateWorksheetDocumentForOutcomes(context.revision.document, source.outcomeIds);
  if (!current.ok) throw new WorksheetServiceError("blueprint_invalid", "Current revision is not an editable document");
  if (!findWorksheetQuestion(current.value, questionId)) throw new WorksheetServiceError("blueprint_invalid", "Question not found");
  return {
    version: 1,
    kind: "worksheet_rewrite",
    jobId: `ai-authoring-${randomUUID()}`,
    userId,
    organizationId: source.organizationId,
    context: {
      worksheetId,
      sourceRevisionId: String(context.revision.id),
      targetRevisionId: randomUUID(),
      revisionNo: Number(context.revision.revision_no),
      questionId,
      mode,
      ...(instruction?.trim() ? { instruction: instruction.trim().slice(0, 500) } : {}),
      sourceSnapshot: source.sourceSnapshot,
      document: current.value,
    },
  };
}

async function currentWorksheetContext(db: SupabaseClient, worksheetId: string, expectedRevisionNo: number) {
  const worksheetResult = await db.from("worksheets").select("id, lesson_plan_version_id, source_type, source_snapshot, organization_id, current_revision_id, settings").eq("id", worksheetId).maybeSingle();
  if (worksheetResult.error) throw worksheetResult.error;
  if (!worksheetResult.data?.current_revision_id) throw new WorksheetServiceError("not_found", "Worksheet not found");
  const revisionResult = await db.from("worksheet_revisions").select("id, revision_no, blueprint, document").eq("id", worksheetResult.data.current_revision_id as string).maybeSingle();
  if (revisionResult.error) throw revisionResult.error;
  if (!revisionResult.data) throw new WorksheetServiceError("not_found", "Worksheet revision not found");
  if (Number(revisionResult.data.revision_no) !== expectedRevisionNo) throw new WorksheetServiceError("revision_conflict", "Worksheet revision changed");
  return { worksheet: worksheetResult.data, revision: revisionResult.data };
}

async function resolveWorksheetSourceForWorksheet(
  db: SupabaseClient,
  worksheet: { lesson_plan_version_id?: unknown; source_type?: unknown; source_snapshot?: unknown; organization_id?: unknown },
): Promise<ResolvedWorksheetSource> {
  const snapshot = parseWorksheetSourceSnapshot(worksheet.source_snapshot);
  if (snapshot) {
    if (typeof worksheet.source_type === "string" && worksheet.source_type !== snapshot.sourceType) {
      throw new WorksheetServiceError("source_invalid", "Worksheet source type does not match its frozen snapshot");
    }
    return {
      lessonPlanVersionId: worksheet.lesson_plan_version_id ? String(worksheet.lesson_plan_version_id) : null,
      lessonPlanId: null,
      organizationId: String(worksheet.organization_id ?? ""),
      source: snapshot.source,
      outcomeIds: snapshot.outcomeIds,
      sourceSnapshot: snapshot,
    };
  }
  if (typeof worksheet.lesson_plan_version_id !== "string" || !worksheet.lesson_plan_version_id) {
    throw new WorksheetServiceError("source_invalid", "Worksheet source snapshot is missing");
  }
  return resolveWorksheetSource(db, worksheet.lesson_plan_version_id);
}

function findWorksheetQuestion(document: WorksheetDocumentV1, questionId: string): unknown {
  return document.sections.flatMap((section) => section.questions).find((question) => question.id === questionId);
}

export async function createWorksheetExport(
  db: SupabaseClient,
  worksheetId: string,
  view: "STUDENT" | "TEACHER",
) {
  const worksheetResult = await db.from("worksheets").select("id, current_revision_id").eq("id", worksheetId).maybeSingle();
  if (worksheetResult.error) throw worksheetResult.error;
  if (!worksheetResult.data?.current_revision_id) throw new WorksheetServiceError("not_found", "Worksheet not found");
  const revisionResult = await db.from("worksheet_revisions").select("id, document").eq("id", worksheetResult.data.current_revision_id as string).maybeSingle();
  if (revisionResult.error) throw revisionResult.error;
  if (!revisionResult.data?.document) throw new WorksheetServiceError("export_not_ready", "Worksheet document is not ready");
  const inserted = await db.from("worksheet_exports").insert({
    worksheet_id: worksheetId,
    revision_id: revisionResult.data.id,
    view,
    status: "QUEUED",
  }).select("id, worksheet_id, revision_id, view, status").single();
  if (inserted.error) {
    if (inserted.error.code === "23505") throw new WorksheetServiceError("export_conflict", "An export is already queued");
    throw inserted.error;
  }
  return inserted.data;
}

export async function getWorksheetExportDownload(db: SupabaseClient, exportId: string, storageDb: SupabaseClient = db) {
  const exportResult = await db.from("worksheet_exports").select("id, status, storage_path").eq("id", exportId).maybeSingle();
  if (exportResult.error) throw exportResult.error;
  if (!exportResult.data) throw new WorksheetServiceError("not_found", "Export not found");
  if (exportResult.data.status !== "READY" || !exportResult.data.storage_path) throw new WorksheetServiceError("export_not_ready", "Export is not ready");
  const signed = await storageDb.storage.from("worksheets").createSignedUrl(exportResult.data.storage_path as string, 300, { download: "phieu-hoc-tap.docx" });
  if (signed.error || !signed.data?.signedUrl) throw signed.error ?? new Error("signed_url_missing");
  return { url: signed.data.signedUrl, expiresIn: 300 };
}
