import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseLessonPlanV1 } from "@soanday/ai-contracts";
import type { LessonTemplateStatus } from "@soanday/domain";
import { ContributionInputError } from "./contribution-service.js";

export type ModerationServiceCode =
  | "not_found"
  | "forbidden"
  | "invalid_input"
  | "invalid_source"
  | "invalid_state"
  | "template_in_use"
  | "database_error";

export class ModerationServiceError extends Error {
  constructor(public readonly code: ModerationServiceCode, options?: ErrorOptions) {
    super(code, options);
    this.name = "ModerationServiceError";
  }
}

export const templateRevisionInputSchema = z.object({
  structuredContent: z.unknown(),
  sourceSnapshot: z.record(z.string(), z.unknown()).optional().default({}),
  attachments: z.array(z.unknown()).max(20).optional().default([]),
}).strict();

export type TemplateRevisionInput = z.input<typeof templateRevisionInputSchema>;

export function parseTemplateRevisionInput(input: unknown):
  | { ok: true; value: TemplateRevisionInput }
  | { ok: false; errors: string[] } {
  const parsed = templateRevisionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
  return { ok: true, value: parsed.data };
}

type Db = SupabaseClient;
type RevisionRow = Record<string, unknown>;
type TemplateRow = Record<string, unknown>;

const TEMPLATE_COLUMNS = "id, organization_id, owner_user_id, source_type, status, visibility, title, name, grade_id, subject_id, education_level, education_level_code, duration_minutes, summary, topic, curriculum_version, textbook_series, current_published_revision_id, latest_draft_revision_id, published_at, updated_at";
const REVISION_COLUMNS = "id, template_id, revision_no, structured_content, source_snapshot, source_file_path, attachments, status, ai_precheck, moderation_summary, created_by, created_at, submitted_at, published_at";

function asError(error: unknown, code: ModerationServiceCode = "database_error"): ModerationServiceError {
  return error instanceof ModerationServiceError ? error : new ModerationServiceError(code, { cause: error });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function loadOwnedTemplate(db: Db, userId: string, templateId: string): Promise<TemplateRow> {
  const { data, error } = await db.from("lesson_templates").select(TEMPLATE_COLUMNS).eq("id", templateId).eq("owner_user_id", userId).eq("source_type", "COMMUNITY").maybeSingle();
  if (error) throw asError(error);
  if (!data) throw new ModerationServiceError("not_found");
  return data as unknown as TemplateRow;
}

async function loadRevision(db: Db, revisionId: string): Promise<RevisionRow> {
  const { data, error } = await db.from("lesson_template_revisions").select(REVISION_COLUMNS).eq("id", revisionId).maybeSingle();
  if (error) throw asError(error);
  if (!data) throw new ModerationServiceError("not_found");
  return data as unknown as RevisionRow;
}

/** Platform RBAC source of truth; user metadata and organization roles are ignored. */
export async function assertTemplateModerator(db: Db, userId: string): Promise<void> {
  const { data, error } = await db.from("platform_user_roles").select("role").eq("user_id", userId).in("role", ["content_admin", "content_reviewer"]).limit(1).maybeSingle();
  if (error) throw asError(error);
  if (!data) throw new ModerationServiceError("forbidden");
}

async function nextRevisionNumber(db: Db, templateId: string): Promise<number> {
  const { data, error } = await db.from("lesson_template_revisions").select("revision_no").eq("template_id", templateId).order("revision_no", { ascending: false }).limit(1).maybeSingle();
  if (error) throw asError(error);
  return data ? Number((data as { revision_no: number }).revision_no) + 1 : 1;
}

/** Create a new immutable draft revision. Published rows are never updated in place. */
export async function createTemplateRevision(
  db: Db,
  userId: string,
  templateId: string,
  input: TemplateRevisionInput,
): Promise<{ revisionId: string; revisionNo: number }> {
  const parsed = templateRevisionInputSchema.safeParse(input);
  if (!parsed.success) throw new ModerationServiceError("invalid_input");
  const template = await loadOwnedTemplate(db, userId, templateId);
  if (["ARCHIVED", "PENDING_REVIEW"].includes(String(template.status))) throw new ModerationServiceError("invalid_state");
  const content = parseLessonPlanV1(parsed.data.structuredContent);
  if (!content.ok) throw new ModerationServiceError("invalid_source");

  const revisionNo = await nextRevisionNumber(db, templateId);
  const sourceSnapshot = {
    ...(parsed.data.sourceSnapshot ?? {}),
    sourceType: "LESSON_PLAN",
    capturedAt: new Date().toISOString(),
  };
  const { data, error } = await db.from("lesson_template_revisions").insert({
    template_id: templateId,
    revision_no: revisionNo,
    structured_content: content.value,
    source_snapshot: sourceSnapshot,
    attachments: parsed.data.attachments ?? [],
    status: "DRAFT",
    created_by: userId,
  }).select("id, revision_no").single();
  if (error || !data?.id) throw asError(error ?? new Error("revision_insert_missing"));
  return { revisionId: String(data.id), revisionNo: Number(data.revision_no) };
}

function statusForAction(action: "APPROVE" | "NEEDS_CHANGES" | "REJECT"): LessonTemplateStatus {
  if (action === "APPROVE") return "PUBLISHED";
  if (action === "NEEDS_CHANGES") return "NEEDS_CHANGES";
  return "REJECTED";
}

function normalizedNote(note: string | undefined): string {
  return (note ?? "").trim().normalize("NFC").slice(0, 4000);
}

/**
 * Apply a fixed moderation action and append an audit event. Approving a new
 * revision atomically moves the template pointer; a pending revision on an
 * already-published template leaves the old public pointer untouched.
 */
export async function moderateTemplateRevision(
  db: Db,
  moderatorId: string,
  revisionId: string,
  action: "APPROVE" | "NEEDS_CHANGES" | "REJECT",
  note = "",
  reasonCode?: string,
): Promise<{ status: LessonTemplateStatus; eventId: string }> {
  await assertTemplateModerator(db, moderatorId);
  const revision = await loadRevision(db, revisionId);
  const templateId = String(revision.template_id);
  const { data: templateData, error: templateError } = await db.from("lesson_templates").select(TEMPLATE_COLUMNS).eq("id", templateId).maybeSingle();
  if (templateError) throw asError(templateError);
  if (!templateData) throw new ModerationServiceError("not_found");
  const template = templateData as unknown as TemplateRow;
  const fromStatus = String(revision.status) as LessonTemplateStatus;
  if (fromStatus !== "PENDING_REVIEW") throw new ModerationServiceError("invalid_state");
  if (action === "APPROVE" && !parseLessonPlanV1(revision.structured_content).ok) {
    throw new ModerationServiceError("invalid_source");
  }
  const toStatus = statusForAction(action);
  const moderationSummary = {
    action,
    note: normalizedNote(note),
    ...(reasonCode ? { reasonCode: reasonCode.trim().slice(0, 80) } : {}),
    reviewedAt: new Date().toISOString(),
    reviewedBy: moderatorId,
  };
  const revisionUpdate: Record<string, unknown> = {
    status: toStatus,
    moderation_summary: moderationSummary,
    ...(action === "APPROVE" ? { published_at: new Date().toISOString() } : {}),
  };
  const { data: updatedRevision, error: revisionError } = await db.from("lesson_template_revisions").update(revisionUpdate).eq("id", revisionId).eq("status", "PENDING_REVIEW").select("id").maybeSingle();
  if (revisionError) throw asError(revisionError);
  if (!updatedRevision) throw new ModerationServiceError("invalid_state");

  let templateStatus = String(template.status) as LessonTemplateStatus;
  if (action === "APPROVE") {
    templateStatus = "PUBLISHED";
    const { error } = await db.from("lesson_templates").update({
      status: "PUBLISHED",
      visibility: "PUBLIC",
      current_published_revision_id: revisionId,
      published_at: new Date().toISOString(),
    }).eq("id", templateId);
    if (error) throw asError(error);
  } else if (!template.current_published_revision_id) {
    templateStatus = toStatus;
    const { error } = await db.from("lesson_templates").update({ status: toStatus, visibility: "PRIVATE" }).eq("id", templateId);
    if (error) throw asError(error);
  }

  const { data: event, error: eventError } = await db.from("template_moderation_events").insert({
    template_id: templateId,
    revision_id: revisionId,
    moderator_id: moderatorId,
    action,
    reason_code: reasonCode?.trim().slice(0, 80) || null,
    note: normalizedNote(note),
    from_status: fromStatus,
    to_status: toStatus,
  }).select("id").single();
  if (eventError || !event?.id) throw asError(eventError ?? new Error("moderation_event_missing"));
  return { status: templateStatus, eventId: String(event.id) };
}

export async function listTemplateRevisions(db: Db, userId: string, templateId: string): Promise<{ items: Array<Record<string, unknown>> }> {
  await loadOwnedTemplate(db, userId, templateId);
  const { data, error } = await db.from("lesson_template_revisions").select("id, template_id, revision_no, source_snapshot, attachments, status, ai_precheck, moderation_summary, created_by, created_at, submitted_at, published_at").eq("template_id", templateId).order("revision_no", { ascending: false });
  if (error) throw asError(error);
  return {
    items: ((data ?? []) as unknown as RevisionRow[]).map((row) => ({
      revisionId: String(row.id),
      templateId: String(row.template_id),
      revisionNo: Number(row.revision_no),
      status: row.status,
      sourceSnapshot: row.source_snapshot,
      attachments: row.attachments,
      aiPrecheck: row.ai_precheck,
      moderationSummary: row.moderation_summary,
      createdAt: row.created_at,
      submittedAt: row.submitted_at,
      publishedAt: row.published_at,
    })),
  };
}

/**
 * Moderator worklist. This projection deliberately omits private source file
 * paths; a moderator can open the detail endpoint when a review needs the
 * protected source reference. The service-role client is used only after the
 * platform role check in the route.
 */
export async function listModerationQueue(
  db: Db,
  options: { status?: "PENDING_REVIEW" | "NEEDS_CHANGES" | "REJECTED" | "PUBLISHED"; limit?: number } = {},
): Promise<{ items: Array<Record<string, unknown>> }> {
  const status = options.status ?? "PENDING_REVIEW";
  const limit = Math.min(100, Math.max(1, options.limit ?? 50));
  const { data: revisions, error: revisionError } = await db
    .from("lesson_template_revisions")
    .select("id, template_id, revision_no, source_snapshot, status, ai_precheck, moderation_summary, created_by, submitted_at, published_at")
    .eq("status", status)
    .order("submitted_at", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true })
    .limit(limit);
  if (revisionError) throw asError(revisionError);
  const rows = (revisions ?? []) as unknown as RevisionRow[];
  if (rows.length === 0) return { items: [] };

  const templateIds = [...new Set(rows.map((row) => String(row.template_id)))];
  const { data: templates, error: templateError } = await db
    .from("lesson_templates")
    .select("id, owner_user_id, title, name, education_level, grade_id, subject_id, duration_minutes, status, visibility, current_published_revision_id")
    .in("id", templateIds);
  if (templateError) throw asError(templateError);
  const templateById = new Map(((templates ?? []) as unknown as TemplateRow[]).map((row) => [String(row.id), row]));
  const contributorIds = [...new Set(((templates ?? []) as unknown as TemplateRow[]).map((row) => String(row.owner_user_id)).filter(Boolean))];
  const profiles = contributorIds.length > 0
    ? await db.from("teacher_profiles").select("user_id, full_name").in("user_id", contributorIds)
    : { data: [], error: null };
  if (profiles.error) throw asError(profiles.error);
  const profileById = new Map((profiles.data ?? []).map((row) => [String(row.user_id), String(row.full_name ?? "")]));

  return {
    items: rows.map((revision) => {
      const template = templateById.get(String(revision.template_id));
      const sourceSnapshot = isRecord(revision.source_snapshot) ? revision.source_snapshot : {};
      const contributorId = template ? String(template.owner_user_id) : "";
      return {
        revisionId: String(revision.id),
        templateId: String(revision.template_id),
        revisionNo: Number(revision.revision_no),
        title: String(template?.title || template?.name || "Giáo án chưa đặt tên"),
        educationLevel: template?.education_level ?? null,
        grade: template?.grade_id == null ? null : Number(template.grade_id),
        subjectId: template?.subject_id ?? null,
        durationMinutes: template?.duration_minutes == null ? null : Number(template.duration_minutes),
        status: revision.status,
        templateStatus: template?.status ?? null,
        visibility: template?.visibility ?? null,
        contributorId,
        contributorName: profileById.get(contributorId)?.trim() || "Giáo viên cộng đồng",
        sourceType: sourceSnapshot.sourceType === "UPLOAD" ? "UPLOAD" : "LESSON_PLAN",
        sourceFileName: sourceSnapshot.sourceType === "UPLOAD" && typeof sourceSnapshot.filename === "string" ? sourceSnapshot.filename : null,
        aiPrecheck: revision.ai_precheck ?? null,
        moderationSummary: revision.moderation_summary ?? null,
        submittedAt: revision.submitted_at ?? null,
        publishedAt: revision.published_at ?? null,
        hasPublishedPointer: Boolean(template?.current_published_revision_id),
      };
    }),
  };
}

/** Moderator-only projection; source path is intentionally absent from public/owner BFFs. */
export async function getModerationRevision(db: Db, revisionId: string): Promise<Record<string, unknown>> {
  const revision = await loadRevision(db, revisionId);
  const { data: template, error: templateError } = await db.from("lesson_templates").select(TEMPLATE_COLUMNS).eq("id", revision.template_id).maybeSingle();
  if (templateError) throw asError(templateError);
  if (!template) throw new ModerationServiceError("not_found");
  const { data: events, error: eventError } = await db.from("template_moderation_events").select("id, action, reason_code, note, from_status, to_status, moderator_id, created_at").eq("revision_id", revisionId).order("created_at", { ascending: false });
  if (eventError) throw asError(eventError);
  const row = template as unknown as TemplateRow;
  return {
    revisionId,
    templateId: String(row.id),
    contributorId: String(row.owner_user_id),
    title: String(row.title || row.name),
    educationLevel: row.education_level,
    grade: Number(row.grade_id),
    subjectId: String(row.subject_id),
    durationMinutes: Number(row.duration_minutes),
    status: revision.status,
    templateStatus: row.status,
    visibility: row.visibility,
    revisionNo: Number(revision.revision_no),
    structuredContent: revision.structured_content,
    sourceSnapshot: revision.source_snapshot,
    sourceFilePath: revision.source_file_path ?? null,
    attachments: revision.attachments,
    aiPrecheck: revision.ai_precheck,
    moderationSummary: revision.moderation_summary,
    moderationEvents: events ?? [],
  };
}

/**
 * Post-publication moderation. Sharing publishes straight to the library, so the
 * safety net is a moderator removing what is wrong or redundant afterwards.
 *
 * TAKEDOWN pulls the template out of the library but keeps every row, so the
 * moderation event stays auditable. DELETE removes the row for good; it is refused
 * when other teachers already used the template, because template_use_events
 * references both the template and its revision with NO ACTION to preserve that
 * provenance. Their cloned lesson plans are never affected either way — lesson_plans
 * has no foreign key back to lesson_templates.
 */
export async function removeTemplateAsModerator(
  db: Db,
  moderatorId: string,
  templateId: string,
  mode: "TAKEDOWN" | "DELETE",
  note = "",
): Promise<{ templateId: string; mode: "TAKEDOWN" | "DELETE" }> {
  await assertTemplateModerator(db, moderatorId);

  const { data: templateData, error: templateError } = await db
    .from("lesson_templates")
    .select("id, title, name, status, visibility, owner_user_id, current_published_revision_id, latest_draft_revision_id")
    .eq("id", templateId)
    .maybeSingle();
  if (templateError) throw asError(templateError);
  if (!templateData) throw new ModerationServiceError("not_found");
  const template = templateData as unknown as Record<string, unknown>;
  const fromStatus = String(template.status);

  if (mode === "DELETE") {
    const { count, error: countError } = await db
      .from("template_use_events")
      .select("id", { count: "exact", head: true })
      .eq("template_id", templateId);
    if (countError) throw asError(countError);
    if ((count ?? 0) > 0) throw new ModerationServiceError("template_in_use");

    // The moderation event cascades away with the row, so leave a server-side trace.
    console.warn("moderator deleted lesson template", { moderatorId, templateId, title: String(template.title || template.name) });
    const { data, error } = await db.from("lesson_templates").delete().eq("id", templateId).select("id").maybeSingle();
    if (error) throw asError(error);
    if (!data) throw new ModerationServiceError("not_found");
    return { templateId, mode };
  }

  if (fromStatus === "ARCHIVED") return { templateId, mode };

  const revisionId = (template.current_published_revision_id ?? template.latest_draft_revision_id) as string | null;
  if (revisionId) {
    const { error: eventError } = await db.from("template_moderation_events").insert({
      template_id: templateId,
      revision_id: revisionId,
      moderator_id: moderatorId,
      action: "ARCHIVE",
      reason_code: "moderator_takedown",
      note: normalizedNote(note) || "Kiểm duyệt viên gỡ mẫu khỏi thư viện.",
      from_status: fromStatus,
      to_status: "ARCHIVED",
    });
    if (eventError) throw asError(eventError);
  }

  const { data, error } = await db.from("lesson_templates").update({
    status: "ARCHIVED",
    visibility: "PRIVATE",
    current_published_revision_id: null,
    latest_draft_revision_id: null,
    published_at: null,
  }).eq("id", templateId).select("id").maybeSingle();
  if (error) throw asError(error);
  if (!data) throw new ModerationServiceError("not_found");
  return { templateId, mode };
}
