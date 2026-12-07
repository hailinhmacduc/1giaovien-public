import type { EducationLevelCode } from "@soanday/db";

export interface EducationLevelOption {
  code: EducationLevelCode;
  name_vi: string;
}

export interface GradeOption {
  id: number;
  education_level_code: EducationLevelCode;
  name_vi: string;
}

export interface SubjectOption {
  id: string;
  name_vi: string;
}

export interface CurriculumOutcomeOption {
  id: string;
  grade_id: number;
  subject_id: string;
  code: string | null;
  text_vi: string;
  tags: string[];
}

export type OutcomeSource = "curriculum" | "ai" | "manual";

/**
 * One "yêu cầu cần đạt" the teacher has selected in the wizard, tagged with
 * where it came from. `refId` is the curriculum_outcomes id (curriculum) or the
 * teacher_outcomes id (a saved manual/ai one), or null for a fresh AI-suggested
 * / manually typed outcome not yet saved for reuse.
 */
export interface OutcomeSelectionItem {
  key: string;
  text_vi: string;
  code: string | null;
  source: OutcomeSource;
  refId: string | null;
  saved: boolean;
  /** Transient, backend-verified refs shown beside an AI suggestion. */
  sourceRefs?: string[];
}

/** A teacher's own reusable outcome (from /api/teacher-outcomes). */
export interface TeacherOutcomeOption {
  id: string;
  code: string | null;
  text_vi: string;
  source: "manual" | "ai";
  grade_id: number;
  subject_id: string;
}

/** An SGK edition with a searchable lesson catalog. */
export interface TextbookEditionOption {
  id: string;
  textbookId: string;
  textbookTitle: string;
  editionLabel: string;
}

/** A teacher-visible lesson from the exact-current, server-filtered SGK catalog. */
export interface TextbookLessonOption {
  id: string;
  edition_id: string;
  chapter_title: string | null;
  lesson_code: string | null;
  lesson_title: string;
  page_start: number;
  page_end: number;
  sort_order: number;
  /** Server eligibility marker; false means the source package is not ready for AI. */
  grounding_ready?: boolean;
}

/** Exact SGK identity persisted in input_config; labels are browser-only. */
export interface TextbookScopeSelection {
  gradeId: number;
  subjectId: string;
  editionId: string;
  textbookLessonId: string;
  textbookLabel?: string;
  lessonTitle?: string;
  /** Canonical catalog range for browser display; the server re-resolves it from the exact IDs. */
  pageStart?: number;
  pageEnd?: number;
}

/** Vietnamese pedagogical difficulty levels — stored in inputConfig, not a strict enum on the create-input schema. */
export const DIFFICULTY_LEVEL_OPTIONS = ["Nhận biết", "Thông hiểu", "Vận dụng", "Vận dụng cao"] as const;
export type DifficultyLevel = (typeof DIFFICULTY_LEVEL_OPTIONS)[number];

/**
 * Class-proficiency segmented-control options (SCREEN-SPECS §2 "foundation /
 * mixed / advanced"). Stored in the same free-string `difficultyLevel` field
 * on `inputConfig` — no schema change, no new state key.
 */
export const CLASS_LEVEL_OPTIONS = ["Cơ bản", "Trung bình", "Nâng cao"] as const;

/** Max length for the "Mục tiêu / yêu cầu thêm" textarea (drives the char counter). */
export const ADDITIONAL_REQUIREMENTS_MAX = 500;
export const DESCRIPTION_MAX = 2000;

export interface AdvancedSettingsState {
  projector: boolean;
  group: boolean;
  warmup: boolean;
  differentiation: boolean;
  digital: boolean;
}

export const DEFAULT_ADVANCED_SETTINGS: AdvancedSettingsState = {
  projector: true,
  group: true,
  warmup: true,
  // Differentiation is a paid AI capability. Keep it opt-in so Standard/demo
  // users can still generate ordinary lessons without an unexpected upgrade
  // error, while an explicit request is enforced server-side.
  differentiation: false,
  digital: true,
};

/** Full editable wizard state, shared across the three steps. */
export interface WizardFormState {
  educationLevelCode: string;
  gradeId: string;
  subjectId: string;
  title: string;
  durationMinutes: number;
  difficultyLevel: string;
  additionalRequirements: string;
  freeTopicText: string;
  selectedOutcomes: OutcomeSelectionItem[];
  selectedSourceDocumentIds: string[];
  textbookScope: TextbookScopeSelection | null;
  /**
   * Freeform mode: the teacher has no SGK source for this lesson and authors it
   * from a custom title + description (no grounding). When true, the wizard no
   * longer requires `textbookScope` to proceed/submit.
   */
  freeformMode: boolean;
  /** Freeform mode only: free-text description of the lesson for the AI. */
  description: string;
  /** Optional for backwards-compatible test/template hydration; new drafts always set it. */
  advancedSettings?: AdvancedSettingsState;
}

export const DURATION_MINUTES_OPTIONS = [35, 40, 45, 50, 90, 120];

/**
 * A tiết is 35 phút ở tiểu học and 45 phút ở trung học. The wizard used to
 * default every level to 45, so primary teachers had to correct it on every
 * single lesson — and if they forgot, the AI planned 45 phút of activities for
 * a 35-phút tiết.
 */
export function defaultDurationForLevel(educationLevelCode: string): number {
  return educationLevelCode === "primary" ? 35 : 45;
}

/**
 * The duration after the teacher picks a different level. It follows the new
 * level's tiết length only while it still holds the previous level's default —
 * a duration the teacher chose (in Cài đặt or by hand) is theirs to keep.
 */
export function durationOnLevelChange(currentDuration: number, currentLevel: string, nextLevel: string): number {
  return currentDuration === defaultDurationForLevel(currentLevel) ? defaultDurationForLevel(nextLevel) : currentDuration;
}
