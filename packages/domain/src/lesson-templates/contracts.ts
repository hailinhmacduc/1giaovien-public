/**
 * Pure contracts for the lesson-template library.
 *
 * This module intentionally has no persistence, framework, or provider
 * dependencies.  URL parsing and lifecycle rules live here so the web BFF,
 * workers, and tests all agree on the same vocabulary.
 */

export const TEMPLATE_EDUCATION_LEVELS = [
  "PRIMARY",
  "LOWER_SECONDARY",
  "UPPER_SECONDARY",
] as const;

export const TEMPLATE_SOURCE_TYPES = ["OFFICIAL", "COMMUNITY"] as const;

export const TEMPLATE_STATUSES = [
  "DRAFT",
  "PENDING_REVIEW",
  "NEEDS_CHANGES",
  "PUBLISHED",
  "REJECTED",
  "ARCHIVED",
] as const;

export const TEMPLATE_VISIBILITIES = ["PRIVATE", "PUBLIC"] as const;

export const TEMPLATE_TABS = ["POPULAR", "BY_LEVEL", "BY_SUBJECT", "COMMUNITY"] as const;

export const TEMPLATE_SORTS = ["NEWEST", "POPULAR", "MOST_USED"] as const;

export type LessonTemplateEducationLevel = typeof TEMPLATE_EDUCATION_LEVELS[number];
export type LessonTemplateSource = typeof TEMPLATE_SOURCE_TYPES[number];
export type LessonTemplateStatus = typeof TEMPLATE_STATUSES[number];
export type LessonTemplateVisibility = typeof TEMPLATE_VISIBILITIES[number];
export type LessonTemplateTab = typeof TEMPLATE_TABS[number];
export type LessonTemplateSort = typeof TEMPLATE_SORTS[number];

export interface LessonTemplateQuery {
  tab: LessonTemplateTab;
  sort: LessonTemplateSort;
  limit: number;
  q?: string;
  educationLevel?: LessonTemplateEducationLevel;
  grade?: number;
  subjectId?: string;
  sourceType?: LessonTemplateSource;
  hasSlide?: boolean;
  curriculumVersion?: string;
  textbookSeriesId?: string;
  durationMin?: number;
  durationMax?: number;
  cursor?: string;
}

export interface LessonTemplateContributor {
  id?: string;
  displayName: string;
  badge?: string;
  reputation?: number;
  /** Public URL of the contributor's profile photo, when they uploaded one. */
  avatarUrl?: string;
}

export interface LessonTemplateListItem {
  id: string;
  sourceType: LessonTemplateSource;
  status: LessonTemplateStatus;
  visibility: LessonTemplateVisibility;
  educationLevel: LessonTemplateEducationLevel;
  grade: number;
  subjectId: string;
  subjectName?: string;
  title: string;
  summary?: string;
  topic?: string;
  curriculumVersion?: string;
  textbookSeriesId?: string;
  durationMinutes?: number;
  hasSlide: boolean;
  qualityScore?: number;
  useCount: number;
  saveCount: number;
  contributor?: LessonTemplateContributor;
  thumbnailUrl?: string;
  publishedAt?: string;
}

export interface LessonTemplatePreview extends LessonTemplateListItem {
  revisionId: string;
  revisionNo: number;
  structuredContent: Record<string, unknown>;
  sourceSnapshot?: Record<string, unknown>;
  attachments?: readonly Record<string, unknown>[];
}

export interface LessonTemplateProvenance {
  origin_type: "LESSON_TEMPLATE";
  origin_template_id: string;
  origin_template_revision_id: string;
  /** Compatibility alias used by the initial package example. */
  origin_revision_id?: string;
}

export interface LessonTemplateUseResult {
  clonedLessonPlanId: string;
  templateId: string;
  revisionId: string;
  replayed: boolean;
  provenance: LessonTemplateProvenance;
}

export type LessonTemplateQueryInput =
  | URLSearchParams
  | Record<string, unknown>
  | null
  | undefined;

export class LessonTemplateQueryError extends Error {
  constructor(readonly field: string, options?: ErrorOptions) {
    super("invalid_lesson_template_query", options);
    this.name = "LessonTemplateQueryError";
  }
}

const TEMPLATE_TRANSITIONS: Readonly<Record<LessonTemplateStatus, readonly LessonTemplateStatus[]>> = {
  DRAFT: ["PENDING_REVIEW", "ARCHIVED"],
  PENDING_REVIEW: ["NEEDS_CHANGES", "PUBLISHED", "REJECTED", "DRAFT"],
  NEEDS_CHANGES: ["DRAFT", "PENDING_REVIEW", "ARCHIVED"],
  PUBLISHED: ["ARCHIVED"],
  REJECTED: ["DRAFT", "ARCHIVED"],
  ARCHIVED: [],
};

export function isAllowedTemplateTransition(
  from: LessonTemplateStatus,
  to: LessonTemplateStatus,
): boolean {
  return TEMPLATE_TRANSITIONS[from]?.includes(to) ?? false;
}

function readInputValue(input: LessonTemplateQueryInput, ...keys: string[]): unknown {
  if (input instanceof URLSearchParams) {
    for (const key of keys) {
      const value = input.get(key);
      if (value !== null) return value;
    }
    return undefined;
  }

  if (!input || typeof input !== "object") return undefined;
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(input, key)) {
      return input[key];
    }
  }
  return undefined;
}

function optionalString(input: LessonTemplateQueryInput, ...keys: string[]): string | undefined {
  const value = readInputValue(input, ...keys);
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new LessonTemplateQueryError(keys[0] ?? "value");
  }
  const normalized = value.normalize("NFC").trim();
  return normalized.length > 0 ? normalized : undefined;
}

function enumValue<T extends string>(
  input: LessonTemplateQueryInput,
  field: string,
  values: readonly T[],
  ...keys: string[]
): T | undefined {
  const raw = optionalString(input, ...keys);
  if (raw === undefined) return undefined;
  const candidate = raw.toUpperCase() as T;
  if (!values.includes(candidate)) {
    throw new LessonTemplateQueryError(field);
  }
  return candidate;
}

function optionalInteger(
  input: LessonTemplateQueryInput,
  field: string,
  options: { min: number; max: number },
  ...keys: string[]
): number | undefined {
  const raw = readInputValue(input, ...keys);
  if (raw === undefined || raw === null || raw === "") return undefined;
  const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : Number.NaN;
  if (!Number.isInteger(value) || value < options.min || value > options.max) {
    throw new LessonTemplateQueryError(field);
  }
  return value;
}

function optionalBoolean(input: LessonTemplateQueryInput, field: string, ...keys: string[]): boolean | undefined {
  const raw = readInputValue(input, ...keys);
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (raw === true || raw === false) return raw;
  if (typeof raw === "string") {
    const normalized = raw.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  throw new LessonTemplateQueryError(field);
}

function pageLimit(input: LessonTemplateQueryInput): number {
  const raw = readInputValue(input, "limit");
  if (raw === undefined || raw === null || raw === "") return 24;
  const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : Number.NaN;
  if (!Number.isInteger(value)) throw new LessonTemplateQueryError("limit");
  return Math.min(50, Math.max(1, value));
}

/**
 * Normalize URL/query-string values into the stable server-side query shape.
 * Unknown query keys are intentionally ignored; authorization and ownership
 * are never represented by this public browsing contract.
 */
export function normalizeLessonTemplateQuery(input: LessonTemplateQueryInput): LessonTemplateQuery {
  const tab = enumValue(input, "tab", TEMPLATE_TABS, "tab") ?? "POPULAR";
  const sort = enumValue(input, "sort", TEMPLATE_SORTS, "sort") ?? "POPULAR";
  const grade = optionalInteger(input, "grade", { min: 1, max: 12 }, "grade");
  const durationMin = optionalInteger(input, "durationMin", { min: 0, max: 600 }, "duration_min", "durationMin");
  const durationMax = optionalInteger(input, "durationMax", { min: 0, max: 600 }, "duration_max", "durationMax");
  if (durationMin !== undefined && durationMax !== undefined && durationMin > durationMax) {
    throw new LessonTemplateQueryError("duration");
  }

  const query: LessonTemplateQuery = {
    tab,
    sort,
    limit: pageLimit(input),
  };

  const q = optionalString(input, "q", "query");
  const educationLevel = enumValue(
    input,
    "educationLevel",
    TEMPLATE_EDUCATION_LEVELS,
    "education_level",
    "educationLevel",
  );
  const subjectId = optionalString(input, "subject_id", "subjectId");
  const sourceType = enumValue(input, "sourceType", TEMPLATE_SOURCE_TYPES, "source_type", "sourceType");
  const hasSlide = optionalBoolean(input, "hasSlide", "has_slide", "hasSlide");
  const curriculumVersion = optionalString(input, "curriculum_version", "curriculumVersion");
  const textbookSeriesId = optionalString(input, "textbook_series", "textbook_series_id", "textbookSeriesId");
  const cursor = optionalString(input, "cursor");

  if (q !== undefined) query.q = q;
  if (educationLevel !== undefined) query.educationLevel = educationLevel;
  if (grade !== undefined) query.grade = grade;
  if (subjectId !== undefined) query.subjectId = subjectId;
  if (sourceType !== undefined) query.sourceType = sourceType;
  if (hasSlide !== undefined) query.hasSlide = hasSlide;
  if (curriculumVersion !== undefined) query.curriculumVersion = curriculumVersion;
  if (textbookSeriesId !== undefined) query.textbookSeriesId = textbookSeriesId;
  if (durationMin !== undefined) query.durationMin = durationMin;
  if (durationMax !== undefined) query.durationMax = durationMax;
  if (cursor !== undefined) query.cursor = cursor;

  return query;
}
