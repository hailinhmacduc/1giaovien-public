import type { SupabaseClient } from "@supabase/supabase-js";
import { adaptLessonPlanV2ToV1, educationLevelForGrade } from "@soanday/domain";
import { parseLessonPlanV1, parseLessonPlanV2, type LessonPlanV1 } from "@soanday/ai-contracts";
import {
  CONTRIBUTION_STORAGE_BUCKET,
  contributionStoragePath,
  contributionDeclarationsSchema,
  contributionMetadataSchema,
  parseContributionFile,
  type ContributionDeclarations,
  type ContributionFileMeta,
  type ContributionMetadata,
} from "./contribution-input.js";

export type ContributionServiceCode =
  | "not_found"
  | "no_organization"
  | "invalid_input"
  | "invalid_source"
  | "invalid_state"
  | "storage_not_private"
  | "storage_upload_failed"
  | "share_quota_exceeded"
  | "template_in_use"
  | "database_error";

export class ContributionInputError extends Error {
  constructor(public readonly issues: string[]) {
    super("Invalid lesson template contribution input");
    this.name = "ContributionInputError";
  }
}

export class ContributionServiceError extends Error {
  constructor(public readonly code: ContributionServiceCode, options?: ErrorOptions) {
    super(code, options);
    this.name = "ContributionServiceError";
  }
}

export interface ContributionListItem {
  id: string;
  title: string;
  sourceType: "COMMUNITY";
  status: string;
  visibility: string;
  educationLevel: string;
  grade: number;
  subjectId: string;
  durationMinutes: number;
  revisionId: string | null;
  revisionNo: number | null;
  revisionStatus: string | null;
  sourceFileName?: string;
  aiPrecheck?: unknown;
  moderationSummary?: unknown;
  submittedAt?: string | null;
  publishedAt?: string | null;
  currentPublishedRevisionId?: string | null;
  updatedAt?: string;
}

export interface ContributionShareQuota {
  used: number;
  limit: number;
  periodStart: string;
}

export interface ContributionDetail extends ContributionListItem {
  summary?: string;
  topic?: string;
  curriculumVersion?: string;
  textbookSeries?: string;
  structuredContent: unknown;
  sourceSnapshot: unknown;
}

export interface ContributionUploadOptions {
  /** Attach to an existing owner draft. Omit to create a new draft. */
  templateId?: string;
  metadata?: ContributionMetadata;
}

type Db = SupabaseClient;
type MetadataLike = ContributionMetadata | Record<string, unknown>;

export type NormalizedContributionLesson = {
  content: LessonPlanV1;
  sourceSchemaVersion: "lesson-plan-v1" | "lesson-plan-v2";
};

/**
 * Normalize an in-app lesson into the canonical template payload.
 *
 * Older lesson plans are already LessonPlanV1. Current generated lessons use
 * the KHBD/LessonPlanV2 contract, so adapt that shape before taking the
 * immutable template snapshot. Unsupported or malformed content stays
 * fail-closed and is rejected by the contribution route.
 */
export function normalizeLessonPlanForContribution(rawContent: unknown): NormalizedContributionLesson | null {
  const v1 = parseLessonPlanV1(rawContent);
  if (v1.ok) return { content: v1.value, sourceSchemaVersion: "lesson-plan-v1" };

  const v2 = parseLessonPlanV2(rawContent);
  if (!v2.ok) return null;
  const adapted = adaptLessonPlanV2ToV1(v2.value);
  const validated = parseLessonPlanV1(adapted);
  return validated.ok ? { content: validated.value, sourceSchemaVersion: "lesson-plan-v2" } : null;
}

const LESSON_TEMPLATE_COLUMNS = [
  "id", "organization_id", "owner_user_id", "name", "title", "summary", "topic",
  "grade_id", "subject_id", "education_level", "education_level_code", "duration_minutes",
  "curriculum_version", "textbook_series", "source_type", "status", "visibility",
  "latest_draft_revision_id", "current_published_revision_id", "published_at", "updated_at",
].join(", ");

function asError(error: unknown, code: ContributionServiceCode = "database_error"): ContributionServiceError {
  return error instanceof ContributionServiceError ? error : new ContributionServiceError(code, { cause: error });
}

function parseMetadataOrThrow(metadata: MetadataLike): ContributionMetadata {
  const parsed = contributionMetadataSchema.safeParse(metadata);
  if (!parsed.success) throw new ContributionInputError(parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`));
  const expected = educationLevelForGrade(parsed.data.grade).toUpperCase();
  if (expected !== parsed.data.educationLevel) throw new ContributionInputError([`metadata.educationLevel: không khớp lớp ${parsed.data.grade}`]);
  return parsed.data;
}

function parseDeclarationsOrThrow(declarations: unknown): ContributionDeclarations {
  const parsed = contributionDeclarationsSchema.safeParse(declarations);
  if (!parsed.success) throw new ContributionInputError(parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`));
  return parsed.data;
}

async function resolveOrganization(db: Db, userId: string): Promise<string> {
  const { data, error } = await db
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw asError(error);
  if (!data?.organization_id) throw new ContributionServiceError("no_organization");
  return String(data.organization_id);
}

function lowerEducationLevel(level: ContributionMetadata["educationLevel"]): "primary" | "lower_secondary" | "upper_secondary" {
  return level.toLocaleLowerCase("en-US") as "primary" | "lower_secondary" | "upper_secondary";
}

function snapshotMetadata(metadata: ContributionMetadata) {
  return {
    grade: metadata.grade,
    subjectId: metadata.subjectId,
    durationMinutes: metadata.durationMinutes,
    educationLevel: metadata.educationLevel,
    curriculumVersion: metadata.curriculumVersion,
    textbookSeries: metadata.textbookSeries,
  };
}

function sourceSnapshotForLesson(input: {
  lessonPlanId: string;
  versionId: string | null;
  versionNumber: number | null;
  metadata: ContributionMetadata;
  sourceSchemaVersion: NormalizedContributionLesson["sourceSchemaVersion"];
}) {
  return {
    sourceType: "LESSON_PLAN",
    lessonPlanId: input.lessonPlanId,
    lessonPlanVersionId: input.versionId,
    versionNumber: input.versionNumber,
    capturedAt: new Date().toISOString(),
    sourceSchemaVersion: input.sourceSchemaVersion,
    normalizedSchemaVersion: "lesson-plan-v1",
    metadata: snapshotMetadata(input.metadata),
  };
}

function sourceSnapshotForUpload(meta: ContributionFileMeta, metadata: ContributionMetadata) {
  return {
    sourceType: "UPLOAD",
    filename: meta.filename,
    mimeType: meta.mimeType,
    sizeBytes: meta.sizeBytes,
    capturedAt: new Date().toISOString(),
    metadata: snapshotMetadata(metadata),
  };
}

function metadataFromTemplate(row: Record<string, unknown>): ContributionMetadata {
  return parseMetadataOrThrow({
    educationLevel: row.education_level,
    grade: Number(row.grade_id),
    subjectId: row.subject_id,
    title: row.title || row.name,
    topic: row.topic || row.title || row.name,
    durationMinutes: Number(row.duration_minutes),
    curriculumVersion: row.curriculum_version ?? null,
    textbookSeries: row.textbook_series ?? null,
    ...(row.summary ? { summary: row.summary } : {}),
  });
}

async function loadLessonPlanSource(db: Db, userId: string, lessonPlanId: string, metadata: ContributionMetadata): Promise<{
  organizationId: string;
  content: LessonPlanV1;
  versionId: string | null;
  versionNumber: number | null;
  sourceSnapshot: Record<string, unknown>;
}> {
  const organizationId = await resolveOrganization(db, userId);
  const { data: lesson, error: lessonError } = await db
    .from("lesson_plans")
    .select("id, organization_id, owner_user_id, grade_id, subject_id, duration_minutes, current_version_id, working_content, working_schema_version, deleted_at")
    .eq("id", lessonPlanId)
    .eq("owner_user_id", userId)
    .maybeSingle();
  if (lessonError) throw asError(lessonError);
  if (!lesson || lesson.organization_id !== organizationId || lesson.deleted_at) throw new ContributionServiceError("not_found");

  let rawContent: unknown = null;
  let versionId: string | null = null;
  let versionNumber: number | null = null;
  if (lesson.current_version_id) {
    const { data: version, error: versionError } = await db
      .from("lesson_plan_versions")
      .select("id, version_number, content")
      .eq("id", lesson.current_version_id)
      .eq("lesson_plan_id", lessonPlanId)
      .maybeSingle();
    if (versionError) throw asError(versionError);
    if (!version) throw new ContributionServiceError("invalid_source");
    rawContent = version.content;
    versionId = String(version.id);
    versionNumber = Number(version.version_number);
  } else {
    rawContent = lesson.working_content;
  }

  const normalized = normalizeLessonPlanForContribution(rawContent);
  if (!normalized) throw new ContributionServiceError("invalid_source");
  const { content } = normalized;
  if (content.metadata.grade !== metadata.grade || content.metadata.durationMinutes !== metadata.durationMinutes || String(lesson.subject_id) !== metadata.subjectId) {
    throw new ContributionServiceError("invalid_source");
  }
  const { data: subject, error: subjectError } = await db.from("subjects").select("name_vi").eq("id", metadata.subjectId).maybeSingle();
  if (subjectError) throw asError(subjectError);
  if (!subject || subject.name_vi !== content.metadata.subject) throw new ContributionServiceError("invalid_source");
  if (content.metadata.educationLevel && content.metadata.educationLevel.toUpperCase() !== metadata.educationLevel) throw new ContributionServiceError("invalid_source");

  return {
    organizationId,
    content,
    versionId,
    versionNumber,
    sourceSnapshot: sourceSnapshotForLesson({ lessonPlanId, versionId, versionNumber, metadata, sourceSchemaVersion: normalized.sourceSchemaVersion }),
  };
}

/**
 * Most teachers leave the description empty, which made every library card show the
 * same generic sentence. Fall back to the plan's own objectives so cards differ.
 */
export function deriveContributionSummary(content: unknown): string | null {
  if (typeof content !== "object" || content === null || Array.isArray(content)) return null;
  const objectives = (content as { objectives?: unknown }).objectives;
  if (!Array.isArray(objectives)) return null;
  const texts = objectives.flatMap((entry) => {
    if (typeof entry === "string") return entry.trim() ? [entry.trim()] : [];
    if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
      const text = (entry as { text?: unknown }).text;
      if (typeof text === "string" && text.trim()) return [text.trim()];
    }
    return [];
  });
  if (texts.length === 0) return null;
  const joined = texts.slice(0, 2).join(" ");
  return joined.length > 300 ? `${joined.slice(0, 297).trimEnd()}…` : joined;
}

async function insertTemplate(db: Db, userId: string, organizationId: string, metadata: ContributionMetadata, content: unknown, inputConfig: Record<string, unknown>) {
  const summary = metadata.summary ?? deriveContributionSummary(content);
  const { data, error } = await db.from("lesson_templates").insert({
    organization_id: organizationId,
    owner_user_id: userId,
    name: metadata.title,
    title: metadata.title,
    description: (summary ?? "").slice(0, 500),
    summary,
    topic: metadata.topic,
    grade_id: metadata.grade,
    subject_id: metadata.subjectId,
    education_level: metadata.educationLevel,
    education_level_code: lowerEducationLevel(metadata.educationLevel),
    duration_minutes: metadata.durationMinutes,
    curriculum_version: metadata.curriculumVersion,
    textbook_series: metadata.textbookSeries,
    source_type: "COMMUNITY",
    status: "DRAFT",
    visibility: "PRIVATE",
    input_config: inputConfig,
    content,
  }).select("id").single();
  if (error || !data?.id) throw asError(error ?? new Error("template_insert_missing"));
  return String(data.id);
}

async function insertRevision(db: Db, templateId: string, userId: string, content: unknown, sourceSnapshot: Record<string, unknown>, revisionNo = 1) {
  const { data, error } = await db.from("lesson_template_revisions").insert({
    template_id: templateId,
    revision_no: revisionNo,
    structured_content: content,
    source_snapshot: sourceSnapshot,
    status: "DRAFT",
    created_by: userId,
  }).select("id, revision_no").single();
  if (error || !data?.id) throw asError(error ?? new Error("revision_insert_missing"));
  return { id: String(data.id), revisionNo: Number(data.revision_no) };
}

/** Create a community template by freezing the teacher's current lesson version. */
export async function createContributionFromLesson(
  db: Db,
  userId: string,
  lessonPlanId: string,
  metadata: MetadataLike,
): Promise<{ templateId: string; revisionId: string }> {
  const parsedMetadata = parseMetadataOrThrow(metadata);
  const source = await loadLessonPlanSource(db, userId, lessonPlanId, parsedMetadata);
  const templateId = await insertTemplate(db, userId, source.organizationId, parsedMetadata, source.content, {
    sourceType: "LESSON_PLAN",
    sourceLessonPlanId: lessonPlanId,
    sourceLessonPlanVersionId: source.versionId,
  });
  try {
    const revision = await insertRevision(db, templateId, userId, source.content, source.sourceSnapshot);
    return { templateId, revisionId: revision.id };
  } catch (error) {
    await db.from("lesson_templates").delete().eq("id", templateId);
    throw error;
  }
}

async function ensurePrivateStorage(db: Db): Promise<void> {
  const existing = await db.storage.getBucket(CONTRIBUTION_STORAGE_BUCKET);
  if (existing.data) {
    if (existing.data.public !== false) throw new ContributionServiceError("storage_not_private");
    return;
  }
  if (existing.error && !/not found|does not exist/i.test(existing.error.message)) throw asError(existing.error);
  const created = await db.storage.createBucket(CONTRIBUTION_STORAGE_BUCKET, { public: false });
  if (created.error && !/already exists/i.test(created.error.message)) throw asError(created.error);
  if (created.error) {
    const raced = await db.storage.getBucket(CONTRIBUTION_STORAGE_BUCKET);
    if (raced.error || !raced.data || raced.data.public !== false) throw new ContributionServiceError("storage_not_private");
  }
}

async function nextRevisionNumber(db: Db, templateId: string): Promise<number> {
  const { data, error } = await db.from("lesson_template_revisions").select("revision_no").eq("template_id", templateId).order("revision_no", { ascending: false }).limit(1).maybeSingle();
  if (error) throw asError(error);
  return data ? Number(data.revision_no) + 1 : 1;
}

/** Store only the original private DOCX/PDF; parsing remains a later bounded step. */
export async function createContributionUpload(
  db: Db,
  userId: string,
  file: { name?: unknown; type?: unknown; size?: unknown; arrayBuffer?: () => Promise<ArrayBuffer> },
  options: ContributionUploadOptions = {},
): Promise<{ templateId: string; revisionId: string; storagePath: string }> {
  const parsedFile = parseContributionFile(file);
  if (!parsedFile.ok) throw new ContributionInputError([parsedFile.error]);
  const fileMeta = parsedFile.value;
  const organizationId = await resolveOrganization(db, userId);
  let templateId = options.templateId;
  let metadata: ContributionMetadata;
  let createdTemplate = false;
  let revisionId: string | null = null;

  if (templateId) {
    const { data: template, error } = await db.from("lesson_templates").select(LESSON_TEMPLATE_COLUMNS).eq("id", templateId).eq("owner_user_id", userId).eq("source_type", "COMMUNITY").maybeSingle();
    if (error) throw asError(error);
    const templateRecord = template as unknown as Record<string, unknown> | null;
    if (!templateRecord || templateRecord.organization_id !== organizationId) throw new ContributionServiceError("not_found");
    if (["PUBLISHED", "PENDING_REVIEW"].includes(String(templateRecord.status))) throw new ContributionServiceError("invalid_state");
    metadata = options.metadata ? parseMetadataOrThrow(options.metadata) : metadataFromTemplate(templateRecord);
    const { data: draft, error: draftError } = await db.from("lesson_template_revisions").select("id, revision_no, status").eq("template_id", templateId).in("status", ["DRAFT", "NEEDS_CHANGES"]).order("revision_no", { ascending: false }).limit(1).maybeSingle();
    if (draftError) throw asError(draftError);
    revisionId = draft?.id ? String(draft.id) : null;
    if (!revisionId) {
      const nextNo = await nextRevisionNumber(db, templateId);
      const revision = await insertRevision(db, templateId, userId, { schemaVersion: "lesson-template-source-v1", sourceType: "UPLOAD", status: "pending_parse" }, { sourceType: "UPLOAD", metadata: snapshotMetadata(metadata) }, nextNo);
      revisionId = revision.id;
    }
  } else {
    if (!options.metadata) throw new ContributionInputError(["metadata: bắt buộc khi tạo đóng góp từ upload"]);
    metadata = parseMetadataOrThrow(options.metadata);
    templateId = await insertTemplate(db, userId, organizationId, { ...metadata }, { schemaVersion: "lesson-template-source-v1", sourceType: "UPLOAD", status: "pending_parse" }, { sourceType: "UPLOAD" });
    createdTemplate = true;
    try {
      const revision = await insertRevision(db, templateId, userId, { schemaVersion: "lesson-template-source-v1", sourceType: "UPLOAD", status: "pending_parse" }, { sourceType: "UPLOAD", metadata: snapshotMetadata(metadata) });
      revisionId = revision.id;
    } catch (error) {
      await db.from("lesson_templates").delete().eq("id", templateId);
      throw error;
    }
  }

  if (!revisionId || !templateId) throw new ContributionServiceError("database_error");
  const storagePath = contributionStoragePath(organizationId, revisionId, fileMeta.extension);
  try {
    await ensurePrivateStorage(db);
    if (!file.arrayBuffer) throw new ContributionServiceError("storage_upload_failed");
    const bytes = Buffer.from(await file.arrayBuffer());
    const { error: uploadError } = await db.storage.from(CONTRIBUTION_STORAGE_BUCKET).upload(storagePath, bytes, { contentType: fileMeta.mimeType, upsert: false });
    if (uploadError) throw asError(uploadError, "storage_upload_failed");
    const { error: updateError } = await db.from("lesson_template_revisions").update({
      source_file_path: storagePath,
      source_snapshot: sourceSnapshotForUpload(fileMeta, metadata),
    }).eq("id", revisionId).select("id").single();
    if (updateError) throw asError(updateError);
    return { templateId, revisionId, storagePath };
  } catch (error) {
    await db.storage.from(CONTRIBUTION_STORAGE_BUCKET).remove([storagePath]).catch(() => undefined);
    if (createdTemplate) {
      await db.from("lesson_templates").delete().eq("id", templateId);
    }
    if (error instanceof ContributionServiceError) throw error;
    throw asError(error, "storage_upload_failed");
  }
}

function sourceFileNameFromSnapshot(snapshot: unknown): string | undefined {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return undefined;
  const value = (snapshot as Record<string, unknown>).filename;
  return typeof value === "string" ? value.normalize("NFC") : undefined;
}

function mapContribution(template: Record<string, unknown>, revision?: Record<string, unknown> | null): ContributionDetail {
  const revisionSnapshot = revision?.source_snapshot;
  return {
    id: String(template.id),
    title: String(template.title || template.name),
    sourceType: "COMMUNITY",
    status: String(template.status),
    visibility: String(template.visibility),
    educationLevel: String(template.education_level),
    grade: Number(template.grade_id),
    subjectId: String(template.subject_id),
    durationMinutes: Number(template.duration_minutes),
    revisionId: revision?.id ? String(revision.id) : null,
    revisionNo: revision?.revision_no == null ? null : Number(revision.revision_no),
    revisionStatus: revision?.status ? String(revision.status) : null,
    sourceFileName: sourceFileNameFromSnapshot(revisionSnapshot),
    aiPrecheck: revision?.ai_precheck,
    moderationSummary: revision?.moderation_summary,
    submittedAt: revision?.submitted_at as string | null | undefined,
    publishedAt: (revision?.published_at ?? template.published_at) as string | null | undefined,
    currentPublishedRevisionId: template.current_published_revision_id as string | null | undefined,
    updatedAt: template.updated_at as string | undefined,
    summary: template.summary as string | undefined,
    topic: template.topic as string | undefined,
    curriculumVersion: template.curriculum_version as string | undefined,
    textbookSeries: template.textbook_series as string | undefined,
    structuredContent: revision?.structured_content ?? null,
    sourceSnapshot: revisionSnapshot ?? {},
  };
}

async function loadLatestRevision(db: Db, templateId: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await db.from("lesson_template_revisions").select("id, revision_no, structured_content, source_snapshot, source_file_path, status, ai_precheck, moderation_summary, submitted_at, published_at").eq("template_id", templateId).order("revision_no", { ascending: false }).limit(1).maybeSingle();
  if (error) throw asError(error);
  return (data as Record<string, unknown> | null) ?? null;
}

type ShareQuotaRow = {
  used?: unknown;
  quota_limit?: unknown;
  period_start?: unknown;
};

function firstRpcRow<T>(data: T | T[] | null): T | null {
  return Array.isArray(data) ? (data[0] ?? null) : data;
}

function quotaFromRow(row: ShareQuotaRow | null): ContributionShareQuota {
  if (!row || typeof row.period_start !== "string") throw new ContributionServiceError("database_error");
  const used = Number(row.used);
  const limit = Number(row.quota_limit);
  if (!Number.isInteger(used) || used < 0 || !Number.isInteger(limit) || limit < 1) throw new ContributionServiceError("database_error");
  return { used, limit, periodStart: row.period_start };
}

/** Return the authoritative Vietnam-calendar quota from the database ledger. */
export async function getContributionShareQuota(db: Db, userId: string): Promise<ContributionShareQuota> {
  const { data, error } = await db.rpc("get_lesson_template_share_quota", { p_owner_user_id: userId });
  if (error) throw asError(error);
  return quotaFromRow(firstRpcRow(data as ShareQuotaRow | ShareQuotaRow[] | null));
}

export async function listContributions(db: Db, userId: string): Promise<{ items: ContributionListItem[]; quota: ContributionShareQuota }> {
  const { data, error } = await db.from("lesson_templates").select(LESSON_TEMPLATE_COLUMNS).eq("owner_user_id", userId).eq("source_type", "COMMUNITY").order("updated_at", { ascending: false });
  if (error) throw asError(error);
  const templates = (data ?? []) as unknown as Record<string, unknown>[];
  const items: ContributionListItem[] = [];
  for (const template of templates) {
    const revision = await loadLatestRevision(db, String(template.id));
    items.push(mapContribution(template, revision));
  }
  const quota = await getContributionShareQuota(db, userId);
  return { items, quota };
}

export async function getContribution(db: Db, userId: string, templateId: string): Promise<ContributionDetail | null> {
  const { data, error } = await db.from("lesson_templates").select(LESSON_TEMPLATE_COLUMNS).eq("id", templateId).eq("owner_user_id", userId).eq("source_type", "COMMUNITY").maybeSingle();
  if (error) throw asError(error);
  if (!data) return null;
  return mapContribution(data as unknown as Record<string, unknown>, await loadLatestRevision(db, templateId));
}

export async function updateContributionMetadata(db: Db, userId: string, templateId: string, metadataInput: MetadataLike): Promise<ContributionDetail | null> {
  const metadata = parseMetadataOrThrow(metadataInput);
  const { data: existing, error: readError } = await db.from("lesson_templates").select("id, owner_user_id, status").eq("id", templateId).eq("owner_user_id", userId).eq("source_type", "COMMUNITY").maybeSingle();
  if (readError) throw asError(readError);
  if (!existing) return null;
  if (["PUBLISHED", "PENDING_REVIEW"].includes(String(existing.status))) throw new ContributionServiceError("invalid_state");
  const { error } = await db.from("lesson_templates").update({
    title: metadata.title,
    name: metadata.title,
    description: (metadata.summary ?? "").slice(0, 500),
    summary: metadata.summary ?? null,
    topic: metadata.topic,
    grade_id: metadata.grade,
    subject_id: metadata.subjectId,
    education_level: metadata.educationLevel,
    education_level_code: lowerEducationLevel(metadata.educationLevel),
    duration_minutes: metadata.durationMinutes,
    curriculum_version: metadata.curriculumVersion,
    textbook_series: metadata.textbookSeries,
  }).eq("id", templateId).eq("owner_user_id", userId);
  if (error) throw asError(error);
  return getContribution(db, userId, templateId);
}

/**
 * Permanently remove an owner's own contribution.
 *
 * Cloned lesson plans are safe: lesson_plans has no foreign key back to
 * lesson_templates, so a teacher who pressed "Dùng mẫu" keeps their copy untouched.
 * Revisions, saves, reports and moderation events cascade away with the template.
 *
 * Templates that other teachers already used are refused instead: template_use_events
 * references both the template and its revision with NO ACTION, a deliberate choice to
 * keep that provenance. Those owners archive rather than delete.
 */
export async function deleteContribution(
  db: Db,
  userId: string,
  templateId: string,
): Promise<{ templateId: string; deleted: true }> {
  const contribution = await getContribution(db, userId, templateId);
  if (!contribution) throw new ContributionServiceError("not_found");

  const { count, error: countError } = await db
    .from("template_use_events")
    .select("id", { count: "exact", head: true })
    .eq("template_id", templateId);
  if (countError) throw asError(countError);
  if ((count ?? 0) > 0) throw new ContributionServiceError("template_in_use");

  const { data, error } = await db
    .from("lesson_templates")
    .delete()
    .eq("id", templateId)
    .eq("owner_user_id", userId)
    .eq("source_type", "COMMUNITY")
    .select("id")
    .maybeSingle();
  if (error) throw asError(error);
  if (!data) throw new ContributionServiceError("not_found");
  return { templateId, deleted: true };
}

/** Archive an owner contribution without deleting its immutable history. */
export async function archiveContribution(
  db: Db,
  userId: string,
  templateId: string,
): Promise<{ templateId: string; status: "ARCHIVED" }> {
  const contribution = await getContribution(db, userId, templateId);
  if (!contribution) throw new ContributionServiceError("not_found");
  const templateStatus = contribution.status;
  if (templateStatus === "ARCHIVED") return { templateId, status: "ARCHIVED" };
  if (!["DRAFT", "NEEDS_CHANGES", "REJECTED", "PUBLISHED"].includes(templateStatus)) {
    throw new ContributionServiceError("invalid_state");
  }
  if (contribution.revisionStatus === "PENDING_REVIEW") throw new ContributionServiceError("invalid_state");

  const archivedAt = new Date().toISOString();
  if (contribution.revisionId && contribution.revisionStatus && contribution.revisionStatus !== "PUBLISHED") {
    const { error } = await db.from("lesson_template_revisions").update({
      status: "ARCHIVED",
      moderation_summary: { action: "ARCHIVE", note: "Chủ sở hữu đã lưu trữ đóng góp.", archivedAt },
    }).eq("id", contribution.revisionId).in("status", ["DRAFT", "NEEDS_CHANGES", "REJECTED"]);
    if (error) throw asError(error);
  }

  const { data: archived, error: archiveError } = await db.from("lesson_templates").update({
    status: "ARCHIVED",
    visibility: "PRIVATE",
    current_published_revision_id: null,
    latest_draft_revision_id: null,
    published_at: null,
  }).eq("id", templateId).eq("owner_user_id", userId).eq("source_type", "COMMUNITY").select("id").maybeSingle();
  if (archiveError) throw asError(archiveError);
  if (!archived) throw new ContributionServiceError("not_found");

  if (contribution.revisionId) {
    const { error: eventError } = await db.from("template_moderation_events").insert({
      template_id: templateId,
      revision_id: contribution.revisionId,
      moderator_id: userId,
      action: "ARCHIVE",
      reason_code: "owner_archive",
      note: "Chủ sở hữu đã lưu trữ đóng góp.",
      from_status: templateStatus,
      to_status: "ARCHIVED",
    });
    if (eventError) throw asError(eventError);
  }
  return { templateId, status: "ARCHIVED" };
}

type ShareRpcRow = {
  template_id?: unknown;
  revision_id?: unknown;
  status?: unknown;
  visibility?: unknown;
  quota_used?: unknown;
  quota_limit?: unknown;
  period_start?: unknown;
  replayed?: unknown;
};

function mapShareRpcError(error: unknown): ContributionServiceError {
  const message = error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? error);
  if (message.includes("lesson_template_share_quota_exceeded")) return new ContributionServiceError("share_quota_exceeded", { cause: error });
  if (message.includes("lesson_template_not_found")) return new ContributionServiceError("not_found", { cause: error });
  if (message.includes("lesson_template_revision_not_ready")) return new ContributionServiceError("invalid_source", { cause: error });
  if (message.includes("lesson_template_invalid_transition") || message.includes("lesson_template_invalid_share_request")) return new ContributionServiceError("invalid_state", { cause: error });
  return asError(error);
}

function shareResultFromRow(row: ShareRpcRow | null, fallback: { templateId: string; revisionId: string }): {
  templateId: string;
  revisionId: string;
  status: "PUBLISHED";
  visibility: "PUBLIC";
  quota: ContributionShareQuota;
  replayed?: boolean;
} {
  if (!row || row.status !== "PUBLISHED" || row.visibility !== "PUBLIC" || typeof row.period_start !== "string") throw new ContributionServiceError("database_error");
  const quotaUsed = Number(row.quota_used);
  const quotaLimit = Number(row.quota_limit);
  if (!Number.isInteger(quotaUsed) || !Number.isInteger(quotaLimit) || quotaUsed < 0 || quotaLimit < 1) throw new ContributionServiceError("database_error");
  return {
    templateId: typeof row.template_id === "string" ? row.template_id : fallback.templateId,
    revisionId: typeof row.revision_id === "string" ? row.revision_id : fallback.revisionId,
    status: "PUBLISHED",
    visibility: "PUBLIC",
    quota: { used: quotaUsed, limit: quotaLimit, periodStart: row.period_start },
    ...(row.replayed === true ? { replayed: true } : {}),
  };
}

/** Validate, publish and count a teacher contribution in one database transaction. */
export async function submitContribution(
  db: Db,
  userId: string,
  templateId: string,
  declarations: unknown,
): Promise<{
  templateId: string;
  revisionId: string;
  status: "PUBLISHED";
  visibility: "PUBLIC";
  quota: ContributionShareQuota;
  replayed?: boolean;
}> {
  parseDeclarationsOrThrow(declarations);
  const contribution = await getContribution(db, userId, templateId);
  if (!contribution || !contribution.revisionId) throw new ContributionServiceError("not_found");

  if (contribution.status === "PUBLISHED"
      && contribution.visibility === "PUBLIC"
      && contribution.revisionStatus === "PUBLISHED"
      && contribution.currentPublishedRevisionId === contribution.revisionId) {
    const quota = await getContributionShareQuota(db, userId);
    return { templateId, revisionId: contribution.revisionId, status: "PUBLISHED", visibility: "PUBLIC", quota, replayed: true };
  }

  if (!contribution.revisionStatus || !["DRAFT", "NEEDS_CHANGES"].includes(contribution.revisionStatus)) throw new ContributionServiceError("invalid_state");
  if (!parseLessonPlanV1(contribution.structuredContent).ok) throw new ContributionServiceError("invalid_source");

  const { data, error } = await db.rpc("share_lesson_template", {
    p_owner_user_id: userId,
    p_template_id: templateId,
    p_revision_id: contribution.revisionId,
  });
  if (error) throw mapShareRpcError(error);
  return shareResultFromRow(firstRpcRow(data as ShareRpcRow | ShareRpcRow[] | null), { templateId, revisionId: contribution.revisionId });
}
