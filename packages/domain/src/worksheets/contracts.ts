import { z } from "zod";
import { textbookScopeV1Schema } from "../textbooks/grounding.js";

export const worksheetTypeSchema = z.enum([
  "WARM_UP",
  "DISCOVERY",
  "PRACTICE",
  "GROUP_ACTIVITY",
  "EXIT_TICKET",
  "HOMEWORK",
]);
export type WorksheetType = z.infer<typeof worksheetTypeSchema>;

export const worksheetDifficultySchema = z.enum(["BASIC", "BASIC_TO_APPLY", "STANDARD", "ADVANCED", "CUSTOM"]);
export type WorksheetDifficulty = z.infer<typeof worksheetDifficultySchema>;

export const worksheetDifficultyLevelSchema = z.enum(["REMEMBER", "UNDERSTAND", "APPLY", "ADVANCED"]);
export type WorksheetDifficultyLevel = z.infer<typeof worksheetDifficultyLevelSchema>;

export const worksheetQuestionTypeSchema = z.enum([
  "multiple_choice",
  "true_false",
  "fill_blank",
  "short_answer",
  "long_answer",
  "matching",
  "ordering",
  "calculation",
  "table_completion",
  "diagram_label",
  "reading_passage",
  "observation_task",
  "group_task",
  "experiment_task",
  "open_response",
  "image_question",
]);
export type WorksheetQuestionType = z.infer<typeof worksheetQuestionTypeSchema>;

const CANONICAL_QUESTION_TYPES = new Set<string>(worksheetQuestionTypeSchema.options);

/**
 * The writer model frequently emits a descriptive synonym for a question
 * `type` ("fill_in_the_blank", "reading_comprehension_short_answer", …) rather
 * than our canonical enum, which used to fail the ENTIRE worksheet
 * ("Chưa sinh được phiếu"). We coerce known synonyms to the canonical value
 * before the strict enum runs. Only the type *label* is normalised — the
 * grounded content (prompt/answer/explanation/outcome ids) is never touched.
 */
const QUESTION_TYPE_SYNONYMS: Record<string, WorksheetQuestionType> = {
  fill_in_the_blank: "fill_blank",
  fill_in_the_blanks: "fill_blank",
  fill_in_blank: "fill_blank",
  fill_in_blanks: "fill_blank",
  fill_blanks: "fill_blank",
  fillin: "fill_blank",
  gap_fill: "fill_blank",
  gap_filling: "fill_blank",
  cloze: "fill_blank",
  mcq: "multiple_choice",
  multiple_choice_question: "multiple_choice",
  single_choice: "multiple_choice",
  single_select: "multiple_choice",
  choice: "multiple_choice",
  select_one: "multiple_choice",
  truefalse: "true_false",
  true_or_false: "true_false",
  yes_no: "true_false",
  short_answer_question: "short_answer",
  short_response: "short_answer",
  brief_answer: "short_answer",
  reading_comprehension_short_answer: "short_answer",
  long_answer_question: "long_answer",
  extended_response: "long_answer",
  essay: "long_answer",
  paragraph: "long_answer",
  match: "matching",
  match_the_following: "matching",
  matching_pairs: "matching",
  order: "ordering",
  sequencing: "ordering",
  arrange: "ordering",
  computation: "calculation",
  compute: "calculation",
  problem_solving: "calculation",
  numeric: "calculation",
  complete_the_table: "table_completion",
  fill_table: "table_completion",
  label_diagram: "diagram_label",
  labeling: "diagram_label",
  labelling: "diagram_label",
  reading_comprehension: "reading_passage",
  reading: "reading_passage",
  passage: "reading_passage",
  observation: "observation_task",
  observe: "observation_task",
  group_work: "group_task",
  group_activity: "group_task",
  teamwork: "group_task",
  experiment: "experiment_task",
  lab: "experiment_task",
  practical: "experiment_task",
  open_ended: "open_response",
  open_question: "open_response",
  free_response: "open_response",
  discussion: "open_response",
  image: "image_question",
  picture: "image_question",
  image_based: "image_question",
};

function normalizeQuestionTypeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
}

/** Best-effort map of an arbitrary model-emitted type label onto the enum. */
export function coerceWorksheetQuestionType(input: unknown): unknown {
  if (typeof input !== "string") return input;
  const key = normalizeQuestionTypeKey(input);
  if (CANONICAL_QUESTION_TYPES.has(key)) return key;
  if (key in QUESTION_TYPE_SYNONYMS) return QUESTION_TYPE_SYNONYMS[key];
  // Substring heuristics for compound labels the synonym map did not list.
  if (key.includes("fill") && key.includes("blank")) return "fill_blank";
  if (key.includes("multiple") && key.includes("choice")) return "multiple_choice";
  if (key.includes("true") && key.includes("false")) return "true_false";
  if (key.includes("match")) return "matching";
  if (key.includes("order") || key.includes("sequenc")) return "ordering";
  if (key.includes("calcul") || key.includes("comput")) return "calculation";
  if (key.includes("table")) return "table_completion";
  if (key.includes("diagram") || key.includes("label")) return "diagram_label";
  if (key.includes("reading") || key.includes("passage")) return "reading_passage";
  if (key.includes("observ")) return "observation_task";
  if (key.includes("group") || key.includes("team")) return "group_task";
  if (key.includes("experiment") || key.includes("lab")) return "experiment_task";
  if (key.includes("image") || key.includes("picture") || key.includes("photo")) return "image_question";
  if (key.includes("essay") || key.includes("long")) return "long_answer";
  if (key.includes("short")) return "short_answer";
  if (key.includes("open") || key.includes("free")) return "open_response";
  // Last resort: a generic answerable type keeps an otherwise-valid worksheet
  // from being discarded over a single unrecognised label.
  return "short_answer";
}

export const worksheetSourceTypeSchema = z.enum(["LESSON_PLAN", "TEXTBOOK", "MATERIAL", "FREE_TEXT"]);
export type WorksheetSourceType = z.infer<typeof worksheetSourceTypeSchema>;

const percentageSchema = z.number().int().min(0).max(100);
const difficultyDistributionSchema = z.object({
  REMEMBER: percentageSchema.default(0),
  UNDERSTAND: percentageSchema.default(0),
  APPLY: percentageSchema.default(0),
  ADVANCED: percentageSchema.default(0),
}).strict().superRefine((distribution, context) => {
  const total = Object.values(distribution).reduce((sum, value) => sum + value, 0);
  if (total <= 0) context.addIssue({ code: z.ZodIssueCode.custom, message: "Difficulty distribution must have a positive total" });
});
export type WorksheetDifficultyDistribution = z.output<typeof difficultyDistributionSchema>;

const advancedSettingsSchema = z.object({
  targetPages: z.number().int().min(1).max(10).nullable().optional(),
  allowedQuestionTypes: z.array(worksheetQuestionTypeSchema).max(16).optional(),
  multipleChoicePercent: percentageSchema.optional(),
  illustration: z.boolean().optional(),
  writingLines: z.number().int().min(0).max(30).optional(),
  fontSize: z.enum(["standard", "large"]).optional(),
}).strict();

export const worksheetCreationSettingsSchema = z.object({
  sourceType: worksheetSourceTypeSchema,
  lessonPlanVersionId: z.string().uuid().nullable(),
  textbookScope: textbookScopeV1Schema.optional(),
  sourceDocumentId: z.string().uuid().optional(),
  freeTitle: z.string().trim().min(1).max(200).optional(),
  freeGrade: z.union([z.number().int().min(1).max(12), z.string().trim().min(1).max(80)]).optional(),
  freeSubject: z.string().trim().min(1).max(120).optional(),
  freeText: z.string().trim().min(20).max(20_000).optional(),
  worksheetType: worksheetTypeSchema,
  targetMinutes: z.number().int().min(1).max(180),
  questionRange: z.object({
    min: z.number().int().min(1).max(60),
    max: z.number().int().min(1).max(60),
  }).strict(),
  difficulty: worksheetDifficultySchema,
  difficultyDistribution: difficultyDistributionSchema.optional(),
  variantMode: z.literal("SINGLE"),
  includeTeacherAnswer: z.boolean(),
  advanced: advancedSettingsSchema.optional(),
}).strict().superRefine((settings, context) => {
  if (settings.sourceType === "LESSON_PLAN" && !settings.lessonPlanVersionId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["lessonPlanVersionId"], message: "Lesson plan source requires a frozen lesson version" });
  }
  if (settings.sourceType !== "LESSON_PLAN" && settings.lessonPlanVersionId !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["lessonPlanVersionId"], message: "Non-lesson sources must not include a lesson version" });
  }
  if (settings.sourceType === "TEXTBOOK" && !settings.textbookScope) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["textbookScope"], message: "Textbook source requires an approved SGK lesson scope" });
  }
  if (settings.sourceType !== "TEXTBOOK" && settings.textbookScope) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["textbookScope"], message: "Textbook scope is only valid for textbook sources" });
  }
  if (settings.sourceType === "MATERIAL" && !settings.sourceDocumentId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["sourceDocumentId"], message: "Uploaded material source requires a document" });
  }
  if (settings.sourceType !== "MATERIAL" && settings.sourceDocumentId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["sourceDocumentId"], message: "Source document is only valid for uploaded material sources" });
  }
  const freeFields = [settings.freeTitle, settings.freeGrade, settings.freeSubject, settings.freeText];
  if (settings.sourceType === "FREE_TEXT" && freeFields.some((value) => value === undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["freeText"], message: "Free description source requires title, grade, subject, and description" });
  }
  if (settings.sourceType !== "FREE_TEXT" && freeFields.some((value) => value !== undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["freeText"], message: "Free description fields are only valid for free description sources" });
  }
  if (settings.questionRange.min > settings.questionRange.max) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["questionRange"], message: "Question range minimum must not exceed maximum" });
  }
  if (settings.difficulty === "CUSTOM" && !settings.difficultyDistribution) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["difficultyDistribution"], message: "Custom difficulty requires a distribution" });
  }
});
export type WorksheetCreationSettings = z.output<typeof worksheetCreationSettingsSchema>;

const difficultyMixSchema = z.object({
  REMEMBER: z.number().int().min(0).max(60).default(0),
  UNDERSTAND: z.number().int().min(0).max(60).default(0),
  APPLY: z.number().int().min(0).max(60).default(0),
  ADVANCED: z.number().int().min(0).max(60).default(0),
}).strict();

const blueprintSectionSchema = z.object({
  id: z.string().trim().min(1),
  title: z.string().trim().min(1),
  purpose: z.string().trim().min(1),
  questionCount: z.number().int().min(1).max(60),
  difficultyMix: difficultyMixSchema,
  estimatedMinutes: z.number().int().min(1).max(180),
  learningOutcomeIds: z.array(z.string().trim().min(1)).min(1).transform((ids) => [...new Set(ids)]),
}).strict();

export const worksheetBlueprintV1Schema = z.object({
  schemaVersion: z.literal("worksheet-blueprint-v1"),
  sourceLessonPlanVersionId: z.string().trim().min(1),
  worksheetType: worksheetTypeSchema,
  sections: z.array(blueprintSectionSchema).min(1).max(20),
  totalQuestionCount: z.number().int().min(1).max(60),
  estimatedMinutes: z.number().int().min(1).max(180),
  learningOutcomeIds: z.array(z.string().trim().min(1)).min(1).transform((ids) => [...new Set(ids)]),
  difficultyBalance: difficultyMixSchema,
}).strict().superRefine((blueprint, context) => {
  const ids = new Set<string>();
  blueprint.sections.forEach((section, index) => {
    if (ids.has(section.id)) context.addIssue({ code: z.ZodIssueCode.custom, path: ["sections", index, "id"], message: `Duplicate section id ${section.id}` });
    ids.add(section.id);
  });
  const sectionTotal = blueprint.sections.reduce((sum, section) => sum + section.questionCount, 0);
  if (sectionTotal !== blueprint.totalQuestionCount) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["totalQuestionCount"], message: "Total question count must match section counts" });
  }
});
export type WorksheetBlueprintV1 = z.infer<typeof worksheetBlueprintV1Schema>;

const promptSchema = z.union([
  z.string().trim().min(1),
  z.record(z.string(), z.unknown()).refine((value) => Object.keys(value).length > 0, "Prompt object must not be empty"),
]);

const worksheetQuestionSchema = z.object({
  id: z.string().trim().min(1),
  type: z.preprocess(coerceWorksheetQuestionType, worksheetQuestionTypeSchema),
  prompt: promptSchema,
  answer: z.union([z.string(), z.number(), z.boolean(), z.array(z.unknown()), z.record(z.string(), z.unknown())]),
  explanation: z.string().trim().min(1),
  difficulty: worksheetDifficultyLevelSchema,
  estimated_seconds: z.number().int().min(10),
  learning_outcome_ids: z.array(z.string().trim().min(1)).min(1).transform((ids) => [...new Set(ids)]),
  points: z.number().finite().min(0).nullable().optional(),
  source_refs: z.array(z.unknown()).default([]),
}).strict();
export type WorksheetQuestionV1 = z.infer<typeof worksheetQuestionSchema>;

const worksheetSectionSchema = z.object({
  id: z.string().trim().min(1),
  title: z.string().trim().min(1),
  purpose: z.string().trim().min(1),
  questions: z.array(worksheetQuestionSchema).min(1),
}).strict();

const worksheetMetadataSchema = z.object({
  title: z.string().trim().min(1),
  subject: z.string().trim().min(1),
  grade: z.union([z.string().trim().min(1), z.number().int().min(1).max(12)]),
  worksheet_type: worksheetTypeSchema,
  target_minutes: z.number().int().min(1).max(180),
  variant: z.string().trim().min(1).nullable(),
}).strict();

const worksheetLayoutSchema = z.object({
  paper: z.literal("A4"),
  target_pages: z.number().int().min(1).max(10).nullable(),
  student_name_field: z.boolean(),
  class_field: z.boolean(),
  show_vietnamese_ornament: z.boolean(),
}).strict();

export const worksheetDocumentV1Schema = z.object({
  version: z.literal("1.0"),
  metadata: worksheetMetadataSchema,
  sections: z.array(worksheetSectionSchema).min(1).max(20),
  layout: worksheetLayoutSchema,
}).strict().superRefine((document, context) => {
  const questionIds = new Set<string>();
  const prompts = new Set<string>();
  document.sections.forEach((section, sectionIndex) => {
    document.sections.forEach((other, otherIndex) => {
      if (sectionIndex >= otherIndex || section.id !== other.id) return;
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["sections", sectionIndex, "id"], message: `Duplicate section id ${section.id}` });
    });
    section.questions.forEach((question, questionIndex) => {
      if (questionIds.has(question.id)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ["sections", sectionIndex, "questions", questionIndex, "id"], message: `Duplicate question id ${question.id}` });
      }
      questionIds.add(question.id);
      if (typeof question.prompt === "string") {
        const normalized = normalizeComparableText(question.prompt);
        if (prompts.has(normalized)) {
          context.addIssue({ code: z.ZodIssueCode.custom, path: ["sections", sectionIndex, "questions", questionIndex, "prompt"], message: "Question prompts must be unique" });
        }
        prompts.add(normalized);
      }
    });
  });
});
export type WorksheetDocumentV1 = z.infer<typeof worksheetDocumentV1Schema>;

export type StudentWorksheetQuestion = Omit<WorksheetQuestionV1, "answer" | "explanation" | "points" | "difficulty" | "source_refs">;
export type StudentWorksheetDocument = Omit<WorksheetDocumentV1, "sections"> & {
  sections: Array<Omit<WorksheetDocumentV1["sections"][number], "questions"> & { questions: StudentWorksheetQuestion[] }>;
};

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export function parseWorksheetCreationSettings(input: unknown): ParseResult<WorksheetCreationSettings> {
  return parseWith(worksheetCreationSettingsSchema, input);
}

export function parseWorksheetBlueprintV1(input: unknown): ParseResult<WorksheetBlueprintV1> {
  return parseWith(worksheetBlueprintV1Schema, input);
}

export function parseWorksheetDocumentV1(input: unknown): ParseResult<WorksheetDocumentV1> {
  return parseWith(worksheetDocumentV1Schema, input);
}

export function validateWorksheetBlueprintForSettings(
  blueprint: unknown,
  settings: WorksheetCreationSettings | undefined,
  sourceOutcomeIds: readonly string[],
  sourceIdentity?: string,
): ParseResult<WorksheetBlueprintV1> {
  if (!settings) return { ok: false, errors: ["settings: missing or invalid"] };
  const parsed = parseWorksheetBlueprintV1(blueprint);
  if (!parsed.ok) return parsed;
  const value = parsed.value;
  const errors: string[] = [];
  const expectedSourceIdentity = sourceIdentity ?? settings.lessonPlanVersionId;
  if (!expectedSourceIdentity || value.sourceLessonPlanVersionId !== expectedSourceIdentity) errors.push("sourceLessonPlanVersionId: does not match source");
  if (value.worksheetType !== settings.worksheetType) errors.push("worksheetType: does not match settings");
  if (value.totalQuestionCount < settings.questionRange.min || value.totalQuestionCount > settings.questionRange.max) errors.push("totalQuestionCount: outside requested range");
  if (value.estimatedMinutes < Math.max(1, settings.targetMinutes - 10) || value.estimatedMinutes > settings.targetMinutes + 10) errors.push("estimatedMinutes: outside target tolerance");
  const knownOutcomes = new Set(sourceOutcomeIds);
  const outcomeIds = [
    ...value.learningOutcomeIds,
    ...value.sections.flatMap((section) => section.learningOutcomeIds),
  ];
  if (outcomeIds.some((id) => !knownOutcomes.has(id))) errors.push("learningOutcomeIds: contains an unknown source outcome");
  return errors.length > 0 ? { ok: false, errors } : parsed;
}

export function validateWorksheetDocumentForOutcomes(document: unknown, sourceOutcomeIds: readonly string[]): ParseResult<WorksheetDocumentV1> {
  const parsed = parseWorksheetDocumentV1(document);
  if (!parsed.ok) return parsed;
  const knownOutcomes = new Set(sourceOutcomeIds);
  const errors = parsed.value.sections.flatMap((section) => section.questions.flatMap((question) => question.learning_outcome_ids.filter((id) => !knownOutcomes.has(id)).map((id) => `unknown learning outcome ${id}`)));
  return errors.length > 0 ? { ok: false, errors } : parsed;
}

export function toStudentWorksheet(document: WorksheetDocumentV1): StudentWorksheetDocument {
  return {
    ...document,
    sections: document.sections.map((section) => ({
      ...section,
      questions: section.questions.map(({ answer: _answer, explanation: _explanation, points: _points, difficulty: _difficulty, source_refs: _sourceRefs, ...question }) => question),
    })),
  };
}

function parseWith<T extends z.ZodTypeAny>(schema: T, input: unknown): ParseResult<z.output<T>> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
}

function normalizeComparableText(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("vi-VN");
}
