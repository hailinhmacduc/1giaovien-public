import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  LessonTemplateContributor,
  LessonTemplateListItem,
  LessonTemplatePreview,
  LessonTemplateQuery,
} from "@soanday/domain";
import { LessonTemplateQueryError } from "@soanday/domain";
import { avatarPublicUrl } from "../settings/avatar-paths.js";

export type LessonTemplateLibraryDb = SupabaseClient;

export interface LessonTemplateTaxonomy {
  levels: Array<{ code: string; nameVi: string }>;
  grades: Array<{ id: number; educationLevel: string; nameVi: string }>;
  subjects: Array<{ id: string; nameVi: string; slug: string }>;
  gradeSubjects: Array<{ gradeId: number; subjectId: string; educationLevel: string; curriculumVersion: string }>;
}

export interface LessonTemplateLibraryResult {
  items: LessonTemplateListItem[];
  nextCursor: string | null;
  taxonomy: LessonTemplateTaxonomy;
}

export class LessonTemplateLibraryServiceError extends Error {
  constructor(readonly code: "database_error" | "invalid_cursor", options?: ErrorOptions) {
    super(code, options);
    this.name = "LessonTemplateLibraryServiceError";
  }
}

type TemplateRow = {
  id: string;
  source_type: "OFFICIAL" | "COMMUNITY";
  status: "DRAFT" | "PENDING_REVIEW" | "NEEDS_CHANGES" | "PUBLISHED" | "REJECTED" | "ARCHIVED";
  visibility: "PRIVATE" | "PUBLIC";
  education_level: "PRIMARY" | "LOWER_SECONDARY" | "UPPER_SECONDARY";
  grade_id: number;
  subject_id: string;
  title: string;
  summary: string | null;
  topic: string | null;
  curriculum_version: string | null;
  textbook_series: string | null;
  duration_minutes: number;
  has_slide: boolean;
  quality_score: number | null;
  owner_user_id: string;
  current_published_revision_id: string | null;
  latest_draft_revision_id: string | null;
  published_at: string | null;
};

type RevisionRow = {
  id: string;
  template_id: string;
  revision_no: number;
  structured_content: unknown;
  status: TemplateRow["status"];
  attachments: unknown;
};

const TEMPLATE_COLUMNS = [
  "id", "source_type", "status", "visibility", "education_level", "grade_id", "subject_id",
  "title", "summary", "topic", "curriculum_version", "textbook_series", "duration_minutes",
  "has_slide", "quality_score", "owner_user_id", "current_published_revision_id",
  "latest_draft_revision_id", "published_at",
].join(", ");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeCursor(cursor: string): { publishedAt: string; id: string } {
  const separator = cursor.lastIndexOf("|");
  if (separator < 1 || separator === cursor.length - 1) {
    throw new LessonTemplateLibraryServiceError("invalid_cursor");
  }
  const publishedAt = decodeURIComponent(cursor.slice(0, separator));
  const id = decodeURIComponent(cursor.slice(separator + 1));
  if (!publishedAt || !id || Number.isNaN(Date.parse(publishedAt))) {
    throw new LessonTemplateLibraryServiceError("invalid_cursor");
  }
  return { publishedAt, id };
}

export function encodeLessonTemplateCursor(row: Pick<TemplateRow, "published_at" | "id">): string {
  if (!row.published_at) throw new LessonTemplateLibraryServiceError("invalid_cursor");
  return `${encodeURIComponent(row.published_at)}|${encodeURIComponent(row.id)}`;
}

function isAfterCursor(row: TemplateRow, cursor: { publishedAt: string; id: string }): boolean {
  if (!row.published_at) return false;
  if (row.published_at < cursor.publishedAt) return true;
  return row.published_at === cursor.publishedAt && row.id < cursor.id;
}

function mapContributor(
  row: TemplateRow,
  profiles: Map<string, { full_name: string | null; avatar_url: string | null }>,
  stats: Map<string, { badge_level: string; contribution_score: number }>,
): LessonTemplateContributor {
  if (row.source_type === "OFFICIAL") return { displayName: "1giaovien", badge: "1giaovien" };
  const profile = profiles.get(row.owner_user_id);
  const stat = stats.get(row.owner_user_id);
  return {
    id: row.owner_user_id,
    displayName: profile?.full_name?.trim() || "Giáo viên cộng đồng",
    badge: stat?.badge_level || "Giáo viên đóng góp",
    reputation: stat?.contribution_score,
    ...(profile?.avatar_url ? { avatarUrl: profile.avatar_url } : {}),
  };
}

async function loadTaxonomy(db: LessonTemplateLibraryDb): Promise<LessonTemplateTaxonomy> {
  const [levels, grades, subjects, catalog] = await Promise.all([
    db.from("education_levels").select("code, name_vi").order("code"),
    db.from("grades").select("id, education_level_code, name_vi").order("id"),
    db.from("subjects").select("id, name_vi, slug").order("name_vi"),
    db.from("grade_subject_catalog").select("grade_id, subject_id, education_level, curriculum_version").eq("active", true).order("grade_id"),
  ]);
  for (const result of [levels, grades, subjects, catalog]) {
    if (result.error) throw new LessonTemplateLibraryServiceError("database_error", { cause: result.error });
  }
  return {
    levels: (levels.data ?? []).map((row) => ({ code: String(row.code).toUpperCase(), nameVi: String(row.name_vi) })),
    grades: (grades.data ?? []).map((row) => ({ id: Number(row.id), educationLevel: String(row.education_level_code).toUpperCase(), nameVi: String(row.name_vi) })),
    subjects: (subjects.data ?? []).map((row) => ({ id: String(row.id), nameVi: String(row.name_vi), slug: String(row.slug) })),
    gradeSubjects: (catalog.data ?? []).map((row) => ({
      gradeId: Number(row.grade_id),
      subjectId: String(row.subject_id),
      educationLevel: String(row.education_level),
      curriculumVersion: String(row.curriculum_version),
    })),
  };
}

async function hydrateItems(db: LessonTemplateLibraryDb, rows: TemplateRow[]): Promise<LessonTemplateListItem[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const ownerIds = [...new Set(rows.map((row) => row.owner_user_id).filter(Boolean))];
  const subjectIds = [...new Set(rows.map((row) => row.subject_id))];
  const [uses, saves, profiles, stats, subjects] = await Promise.all([
    db.from("template_use_events").select("template_id").in("template_id", ids).limit(10_000),
    db.from("template_saves").select("template_id").in("template_id", ids).limit(10_000),
    ownerIds.length > 0 ? db.from("teacher_profiles").select("user_id, full_name, avatar_path").in("user_id", ownerIds) : Promise.resolve({ data: [], error: null }),
    ownerIds.length > 0 ? db.from("contributor_stats").select("user_id, badge_level, contribution_score").in("user_id", ownerIds) : Promise.resolve({ data: [], error: null }),
    subjectIds.length > 0 ? db.from("subjects").select("id, name_vi").in("id", subjectIds) : Promise.resolve({ data: [], error: null }),
  ]);
  for (const result of [uses, saves, profiles, stats, subjects]) {
    if (result.error) throw new LessonTemplateLibraryServiceError("database_error", { cause: result.error });
  }
  const useCounts = new Map<string, number>();
  for (const row of uses.data ?? []) useCounts.set(String(row.template_id), (useCounts.get(String(row.template_id)) ?? 0) + 1);
  const saveCounts = new Map<string, number>();
  for (const row of saves.data ?? []) saveCounts.set(String(row.template_id), (saveCounts.get(String(row.template_id)) ?? 0) + 1);
  const profileById = new Map((profiles.data ?? []).map((row) => [String(row.user_id), {
    full_name: row.full_name as string | null,
    // Resolved here so a contributor's photo needs no extra round trip per card.
    avatar_url: avatarPublicUrl(db, row.avatar_path as string | null, String(row.user_id)),
  }]));
  const statsById = new Map((stats.data ?? []).map((row) => [String(row.user_id), { badge_level: String(row.badge_level), contribution_score: Number(row.contribution_score) }]));
  const subjectById = new Map((subjects.data ?? []).map((row) => [String(row.id), String(row.name_vi)]));
  return rows.map((row) => ({
    id: row.id,
    sourceType: row.source_type,
    status: row.status,
    visibility: row.visibility,
    educationLevel: row.education_level,
    grade: row.grade_id,
    subjectId: row.subject_id,
    subjectName: subjectById.get(row.subject_id),
    title: row.title,
    summary: row.summary ?? undefined,
    topic: row.topic ?? undefined,
    curriculumVersion: row.curriculum_version ?? undefined,
    textbookSeriesId: row.textbook_series ?? undefined,
    durationMinutes: row.duration_minutes,
    hasSlide: row.has_slide,
    qualityScore: row.quality_score ?? undefined,
    useCount: useCounts.get(row.id) ?? 0,
    saveCount: saveCounts.get(row.id) ?? 0,
    contributor: mapContributor(row, profileById, statsById),
    publishedAt: row.published_at ?? undefined,
  }));
}

/** Browse only rows whose pointer is the currently published public revision. */
export async function listPublicLessonTemplates(
  db: LessonTemplateLibraryDb,
  query: LessonTemplateQuery,
  _userId: string,
): Promise<LessonTemplateLibraryResult> {
  const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;
  let builder = db.from("lesson_templates")
    .select(TEMPLATE_COLUMNS)
    .eq("status", "PUBLISHED")
    .eq("visibility", "PUBLIC")
    .not("current_published_revision_id", "is", null);
  if (query.educationLevel) builder = builder.eq("education_level", query.educationLevel);
  if (query.grade !== undefined) builder = builder.eq("grade_id", query.grade);
  if (query.subjectId) builder = builder.eq("subject_id", query.subjectId);
  if (query.sourceType) builder = builder.eq("source_type", query.sourceType);
  if (query.hasSlide !== undefined) builder = builder.eq("has_slide", query.hasSlide);
  if (query.curriculumVersion) builder = builder.eq("curriculum_version", query.curriculumVersion);
  if (query.textbookSeriesId) builder = builder.eq("textbook_series", query.textbookSeriesId);
  if (query.durationMin !== undefined) builder = builder.gte("duration_minutes", query.durationMin);
  if (query.durationMax !== undefined) builder = builder.lte("duration_minutes", query.durationMax);
  if (query.q) {
    builder = builder.textSearch("search_vector", query.q, { type: "websearch", config: "simple" });
  }
  builder = builder.order("published_at", { ascending: false }).order("id", { ascending: false }).limit(500);
  const { data, error } = await builder;
  if (error) throw new LessonTemplateLibraryServiceError("database_error", { cause: error });

  let rows = (data ?? []) as unknown as TemplateRow[];
  if (cursor) rows = rows.filter((row) => isAfterCursor(row, cursor));
  const hydrated = await hydrateItems(db, rows);
  const byId = new Map(hydrated.map((item) => [item.id, item]));
  if (query.sort === "MOST_USED" || query.sort === "POPULAR") {
    rows = rows.sort((left, right) => {
      const leftItem = byId.get(left.id);
      const rightItem = byId.get(right.id);
      const leftScore = (leftItem?.useCount ?? 0) * (query.sort === "POPULAR" ? 2 : 1) + (leftItem?.saveCount ?? 0);
      const rightScore = (rightItem?.useCount ?? 0) * (query.sort === "POPULAR" ? 2 : 1) + (rightItem?.saveCount ?? 0);
      if (rightScore !== leftScore) return rightScore - leftScore;
      return (right.published_at ?? "").localeCompare(left.published_at ?? "") || right.id.localeCompare(left.id);
    });
  }
  const pageRows = rows.slice(0, query.limit);
  const items = pageRows.map((row) => byId.get(row.id)).filter((item): item is LessonTemplateListItem => item !== undefined);
  const last = pageRows[pageRows.length - 1];
  const nextCursor = rows.length > query.limit && last ? encodeLessonTemplateCursor(last) : null;
  return { items, nextCursor, taxonomy: await loadTaxonomy(db) };
}

/** Return the current published revision, or an owner's own draft revision. */
export async function getLessonTemplatePreview(
  db: LessonTemplateLibraryDb,
  templateId: string,
  userId: string,
): Promise<LessonTemplatePreview | null> {
  if (!templateId.trim()) return null;
  const { data, error } = await db.from("lesson_templates").select(TEMPLATE_COLUMNS).eq("id", templateId).maybeSingle();
  if (error) throw new LessonTemplateLibraryServiceError("database_error", { cause: error });
  const row = data as unknown as TemplateRow | null;
  if (!row) return null;
  const isPublic = row.status === "PUBLISHED" && row.visibility === "PUBLIC" && row.current_published_revision_id !== null;
  const isOwner = row.owner_user_id === userId;
  if (!isPublic && !isOwner) return null;
  const revisionId = isPublic ? row.current_published_revision_id : (row.current_published_revision_id ?? row.latest_draft_revision_id);
  if (!revisionId) return null;
  const revision = await db.from("lesson_template_revisions")
    .select("id, template_id, revision_no, structured_content, status, attachments")
    .eq("id", revisionId)
    .eq("template_id", templateId)
    .maybeSingle();
  if (revision.error) throw new LessonTemplateLibraryServiceError("database_error", { cause: revision.error });
  const revisionRow = revision.data as unknown as RevisionRow | null;
  if (!revisionRow || (isPublic && revisionRow.status !== "PUBLISHED") || !isRecord(revisionRow.structured_content)) return null;
  const [item] = await hydrateItems(db, [row]);
  if (!item) return null;
  const attachments = Array.isArray(revisionRow.attachments)
    ? revisionRow.attachments.filter(isRecord)
    : undefined;
  return {
    ...item,
    revisionId: revisionRow.id,
    revisionNo: revisionRow.revision_no,
    structuredContent: revisionRow.structured_content,
    attachments,
  };
}

// Re-export the parser error from one web module for route tests/consumers.
export { LessonTemplateQueryError };
