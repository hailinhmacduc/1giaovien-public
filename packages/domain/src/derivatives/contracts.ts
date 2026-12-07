import { z } from "zod";

/**
 * Kinds the derivative pipeline still builds. `derivative_outputs.kind` in the
 * database also holds "slide" rows from the retired slide system (removed
 * 2026-09-25 — slides are AI Slide Canvas now), which nothing here creates.
 */
export const derivativeKindSchema = z.enum(["quiz", "worksheet"]);
export type DerivativeKind = z.infer<typeof derivativeKindSchema>;

export const MAX_DERIVATIVE_SOURCE_DOCUMENTS = 12;
const sourceDocumentIdsSchema = z.array(z.string().uuid()).max(MAX_DERIVATIVE_SOURCE_DOCUMENTS).default([])
  .transform((ids) => [...new Set(ids)].sort());
const boundedInteger = (fallback: number, maximum: number) => z.number().finite().int().min(1).max(maximum).default(fallback);

export const quizQuestionKindSchema = z.enum(["multiple_choice", "short_answer", "true_false"]);
const difficultyWeightsSchema = z.object({
  remember: z.number().int().min(0).max(100),
  understand: z.number().int().min(0).max(100),
  apply: z.number().int().min(0).max(100),
  advanced: z.number().int().min(0).max(100),
}).strict().refine((value) => value.remember + value.understand + value.apply + value.advanced > 0, {
  message: "Difficulty distribution must have a positive total",
});

const DIFFICULTY_KEYS = ["remember", "understand", "apply", "advanced"] as const;

export const derivativeDifficultyDistributionSchema = difficultyWeightsSchema.transform(normalizeDifficultyDistribution);
export type DerivativeDifficultyDistribution = z.infer<typeof derivativeDifficultyDistributionSchema>;

const DEFAULT_DIFFICULTY_DISTRIBUTION: DerivativeDifficultyDistribution = {
  remember: 25,
  understand: 35,
  apply: 30,
  advanced: 10,
};
const QUESTION_KIND_ORDER = quizQuestionKindSchema.options;

export const quizDerivativeConfigSchema = z.object({
  sourceDocumentIds: sourceDocumentIdsSchema,
  questionCount: boundedInteger(10, 50),
  questionTypes: z.array(quizQuestionKindSchema).min(1).max(3)
    .default([...QUESTION_KIND_ORDER])
    .transform((types) => QUESTION_KIND_ORDER.filter((type) => types.includes(type))),
  difficultyDistribution: derivativeDifficultyDistributionSchema.default(DEFAULT_DIFFICULTY_DISTRIBUTION),
  includeAnswerKey: z.boolean().default(true),
}).strict();
export type QuizDerivativeConfig = z.output<typeof quizDerivativeConfigSchema>;

export const worksheetDerivativeConfigSchema = z.object({
  sourceDocumentIds: sourceDocumentIdsSchema,
  sectionCount: boundedInteger(4, 12),
  grouping: z.enum(["by_activity", "by_objective", "single_section"]).default("by_activity"),
  taskCount: boundedInteger(12, 60),
  difficulty: z.enum(["basic", "standard", "advanced", "mixed"]).default("standard"),
  includeAnswerKey: z.boolean().default(true),
}).strict();
export type WorksheetDerivativeConfig = z.output<typeof worksheetDerivativeConfigSchema>;

export type DerivativeConfig = QuizDerivativeConfig | WorksheetDerivativeConfig;

export function parseDerivativeConfig(kind: "quiz", input: unknown): ParseResult<QuizDerivativeConfig>;
export function parseDerivativeConfig(kind: "worksheet", input: unknown): ParseResult<WorksheetDerivativeConfig>;
export function parseDerivativeConfig(kind: DerivativeKind, input: unknown): ParseResult<DerivativeConfig>;
export function parseDerivativeConfig(kind: DerivativeKind, input: unknown): ParseResult<DerivativeConfig> {
  const schema = kind === "quiz" ? quizDerivativeConfigSchema : worksheetDerivativeConfigSchema;
  return parseWith(schema, input ?? {});
}

const sourceVersionId = z.string().min(1);
const objectiveIds = z.array(z.string().min(1)).min(1);
const sourceDocumentIds = z.array(z.string().uuid()).min(1).optional();

const questionKindSchema = z.enum(["multiple_choice", "short_answer", "true_false"]);
const difficultySchema = z.enum(["Nhận biết", "Thông hiểu", "Vận dụng", "Vận dụng cao"]);
const nonEmptyText = z.string().trim().min(1);

const quizQuestionSchema = z
  .object({
    id: nonEmptyText,
    kind: questionKindSchema,
    prompt: nonEmptyText,
    choices: z.array(nonEmptyText).optional(),
    correctAnswer: nonEmptyText,
    explanation: nonEmptyText,
    difficulty: difficultySchema,
    objectiveIds: objectiveIds.min(1).transform((ids) => [...new Set(ids)]),
  })
  .strict()
  .superRefine((question, ctx) => {
    if (question.kind === "multiple_choice" && (!question.choices || question.choices.length < 2)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["choices"], message: "Multiple-choice questions need at least two choices" });
    }
    if (question.kind === "multiple_choice" && question.choices) {
      const normalizedChoices = question.choices.map(normalizeComparableText);
      if (new Set(normalizedChoices).size !== normalizedChoices.length) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["choices"], message: "Multiple-choice choices must be unique" });
      }
      if (!normalizedChoices.includes(normalizeComparableText(question.correctAnswer))) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["correctAnswer"], message: "Multiple-choice answer must match one choice" });
      }
    }
    if (question.kind !== "multiple_choice" && question.choices !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["choices"], message: "Only multiple-choice questions may have choices" });
    }
    if (question.kind === "true_false" && question.correctAnswer !== "Đúng" && question.correctAnswer !== "Sai") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["correctAnswer"], message: "True-false answer must be Đúng or Sai" });
    }
    if (question.explanation.length < question.correctAnswer.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["explanation"], message: "Explanation must not be shorter than the answer" });
    }
  });

export const quizV1Schema = z
  .object({
    schemaVersion: z.literal("quiz-v1"),
    sourceLessonPlanVersionId: sourceVersionId,
    sourceDocumentIds,
    title: z.string().min(1),
    questions: z.array(quizQuestionSchema).min(1),
  })
  .strict()
  .superRefine((quiz, ctx) => {
    const ids = new Set<string>();
    const prompts = new Set<string>();
    quiz.questions.forEach((question, index) => {
      if (ids.has(question.id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["questions", index, "id"], message: "Question ids must be unique" });
      }
      ids.add(question.id);
      const prompt = normalizeComparableText(question.prompt);
      if (prompts.has(prompt)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["questions", index, "prompt"], message: "Question prompts must be unique" });
      }
      prompts.add(prompt);
    });
  });
export type QuizV1 = z.infer<typeof quizV1Schema>;

export const quizAnswerKeySchema = z.array(z.object({
  id: nonEmptyText,
  answer: nonEmptyText,
  explanation: nonEmptyText,
}).strict()).min(1);
export type QuizAnswerKey = z.infer<typeof quizAnswerKeySchema>;

const worksheetTaskSchema = z
  .object({
    id: z.string().min(1),
    prompt: z.string().min(1),
    objectiveIds,
  })
  .strict();

const worksheetSectionSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    tasks: z.array(worksheetTaskSchema).min(1),
  })
  .strict();

const answerKeyEntrySchema = z
  .object({
    taskId: z.string().min(1),
    answer: z.string().min(1),
  })
  .strict();

export const worksheetV1Schema = z
  .object({
    schemaVersion: z.literal("worksheet-v1"),
    sourceLessonPlanVersionId: sourceVersionId,
    sourceDocumentIds,
    title: z.string().min(1),
    instructions: z.array(z.string().min(1)).min(1),
    sections: z.array(worksheetSectionSchema).min(1),
    answerKey: z.array(answerKeyEntrySchema).min(1),
  })
  .strict()
  .superRefine((worksheet, ctx) => {
    const taskIds = worksheet.sections.flatMap((section) => section.tasks.map((task) => task.id));
    const taskIdSet = new Set<string>();
    taskIds.forEach((taskId, index) => {
      if (taskIdSet.has(taskId)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["sections", index, "tasks"], message: `Duplicate task id ${taskId}` });
      }
      taskIdSet.add(taskId);
    });
    const answerCounts = new Map<string, number>();
    worksheet.answerKey.forEach((entry, index) => {
      answerCounts.set(entry.taskId, (answerCounts.get(entry.taskId) ?? 0) + 1);
      if (!taskIdSet.has(entry.taskId)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["answerKey", index, "taskId"], message: `Unknown answer task ${entry.taskId}` });
      }
    });
    for (const taskId of taskIds) {
      const answerCount = answerCounts.get(taskId) ?? 0;
      if (answerCount !== 1) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["answerKey"], message: answerCount === 0 ? `Missing answer for task ${taskId}` : `Duplicate answer for task ${taskId}` });
      }
    }
  });
export type WorksheetV1 = z.infer<typeof worksheetV1Schema>;
export type WorksheetAnswerKey = WorksheetV1["answerKey"];

type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export function parseQuizV1(input: unknown): ParseResult<QuizV1> {
  return parseWith(quizV1Schema, input);
}

export function parseQuizAnswerKey(quiz: QuizV1, input: unknown): ParseResult<QuizAnswerKey> {
  const parsed = parseWith(quizAnswerKeySchema, input);
  if (!parsed.ok) return parsed;
  const entries = new Map<string, QuizAnswerKey[number]>();
  for (const entry of parsed.value) {
    if (entries.has(entry.id)) return { ok: false, errors: [`answerKey: Duplicate answer for question ${entry.id}`] };
    entries.set(entry.id, entry);
  }
  const questions = new Map(quiz.questions.map((question) => [question.id, question]));
  for (const question of quiz.questions) {
    const entry = entries.get(question.id);
    if (!entry) return { ok: false, errors: [`answerKey: Missing answer for question ${question.id}`] };
    if (entry.answer !== question.correctAnswer || entry.explanation !== question.explanation) {
      return { ok: false, errors: [`answerKey: Answer does not match question ${question.id}`] };
    }
  }
  for (const entry of parsed.value) {
    if (!questions.has(entry.id)) return { ok: false, errors: [`answerKey: Unknown question ${entry.id}`] };
  }
  return parsed;
}

export function parseWorksheetV1(input: unknown): ParseResult<WorksheetV1> {
  return parseWith(worksheetV1Schema, input);
}

export function parseWorksheetAnswerKey(worksheet: WorksheetV1, input: unknown): ParseResult<WorksheetAnswerKey> {
  const parsed = parseWith(z.array(answerKeyEntrySchema).min(1), input);
  if (!parsed.ok) return parsed;
  const canonical = parseWorksheetV1({ ...worksheet, answerKey: parsed.value });
  return canonical.ok ? { ok: true, value: canonical.value.answerKey } : { ok: false, errors: canonical.errors };
}

function parseWith<T extends z.ZodTypeAny>(schema: T, input: unknown): ParseResult<z.output<T>> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
}

function normalizeDifficultyDistribution(value: z.infer<typeof difficultyWeightsSchema>): Record<(typeof DIFFICULTY_KEYS)[number], number> {
  const total = DIFFICULTY_KEYS.reduce((sum, key) => sum + value[key], 0);
  const exact = DIFFICULTY_KEYS.map((key, index) => ({ key, index, exact: value[key] * 100 / total }));
  const normalized = Object.fromEntries(exact.map(({ key, exact: amount }) => [key, Math.floor(amount)])) as Record<(typeof DIFFICULTY_KEYS)[number], number>;
  const remaining = 100 - DIFFICULTY_KEYS.reduce((sum, key) => sum + normalized[key], 0);
  const remainderOrder = exact
    .map((entry) => ({ ...entry, remainder: entry.exact - Math.floor(entry.exact) }))
    .sort((left, right) => right.remainder - left.remainder || left.index - right.index);
  for (let index = 0; index < remaining; index += 1) normalized[remainderOrder[index]!.key] += 1;
  return normalized;
}

function normalizeComparableText(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("vi-VN");
}
