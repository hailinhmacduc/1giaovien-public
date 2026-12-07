export interface WorksheetCreationSettings {
  sourceType: "LESSON_PLAN" | "TEXTBOOK" | "MATERIAL" | "FREE_TEXT";
  lessonPlanVersionId: string | null;
  textbookScope?: { gradeId: number; subjectId: string; editionId: string; textbookLessonId: string };
  sourceDocumentId?: string;
  freeTitle?: string;
  freeGrade?: string | number;
  freeSubject?: string;
  freeText?: string;
  worksheetType: string;
  targetMinutes: number;
  questionRange: { min: number; max: number };
  difficulty: string;
  variantMode: "SINGLE";
  includeTeacherAnswer: boolean;
  [key: string]: unknown;
}

export interface WorksheetBlueprintV1 {
  schemaVersion: "worksheet-blueprint-v1";
  sourceLessonPlanVersionId: string;
  worksheetType: string;
  sections: Array<{
    id: string;
    title: string;
    purpose: string;
    questionCount: number;
    difficultyMix: Record<string, number>;
    estimatedMinutes: number;
    learningOutcomeIds: string[];
  }>;
  totalQuestionCount: number;
  estimatedMinutes: number;
  learningOutcomeIds: string[];
  difficultyBalance: Record<string, number>;
}

export interface WorksheetDocumentV1 {
  version: "1.0";
  metadata: { title: string; subject: string; grade: string | number; worksheet_type: string; target_minutes: number; variant: string | null };
  sections: Array<{ id: string; title: string; purpose: string; questions: Array<Record<string, unknown>> }>;
  layout: Record<string, unknown>;
}

export interface WorksheetAiSource {
  sourceType: "LESSON_PLAN" | "TEXTBOOK" | "MATERIAL" | "FREE_TEXT";
  lessonPlanVersionId: string;
  title: string;
  grade: string | number;
  subject: string;
  durationMinutes: number;
  objectives: string[];
  activities: Array<{ id: string; title: string; content?: string[]; product?: string[] }>;
  context?: { label: string; text: string; citations?: Array<{ ref: string; pageStart?: number; pageEnd?: number }> };
}

export interface WorksheetSourceSnapshot {
  sourceType: WorksheetAiSource["sourceType"];
  source: WorksheetAiSource;
  outcomeIds: string[];
}

export function parseWorksheetSourceSnapshot(input: unknown): WorksheetSourceSnapshot | null {
  if (!input || typeof input !== "object") return null;
  const candidate = input as Partial<WorksheetSourceSnapshot>;
  if (!candidate.source || typeof candidate.source !== "object" || !Array.isArray(candidate.outcomeIds)) return null;
  const source = candidate.source as WorksheetAiSource;
  if (!(["LESSON_PLAN", "TEXTBOOK", "MATERIAL", "FREE_TEXT"] as const).includes(source.sourceType) || !source.lessonPlanVersionId || !source.title || candidate.sourceType !== source.sourceType) return null;
  const outcomeIds = candidate.outcomeIds.filter((id): id is string => typeof id === "string" && id.length > 0);
  if (outcomeIds.length === 0) return null;
  return { sourceType: source.sourceType, source, outcomeIds };
}

export interface WorksheetPlanInput {
  task: "worksheet_plan";
  source: WorksheetAiSource;
  settings: WorksheetCreationSettings;
}

export interface WorksheetGenerateInput {
  task: "worksheet_generate";
  source: WorksheetAiSource;
  settings: WorksheetCreationSettings;
  blueprint: WorksheetBlueprintV1 | Record<string, unknown>;
}

export interface WorksheetRewriteInput {
  task: "worksheet_rewrite_question";
  document: WorksheetDocumentV1;
  questionId: string;
  instruction?: string;
}

export function buildWorksheetPlanInput(args: { source: WorksheetAiSource; settings: WorksheetCreationSettings }): WorksheetPlanInput {
  return {
    task: "worksheet_plan",
    source: sanitizeSource(args.source),
    settings: sanitizeSettings(args.settings),
  };
}

export function buildWorksheetGenerateInput(args: {
  source: WorksheetAiSource;
  settings: WorksheetCreationSettings;
  blueprint: WorksheetBlueprintV1 | Record<string, unknown>;
}): WorksheetGenerateInput {
  return {
    task: "worksheet_generate",
    source: sanitizeSource(args.source),
    settings: sanitizeSettings(args.settings),
    blueprint: JSON.parse(JSON.stringify(args.blueprint)) as WorksheetBlueprintV1,
  };
}

export function buildWorksheetRewriteInput(args: {
  document: WorksheetDocumentV1;
  questionId: string;
  instruction?: string;
}): WorksheetRewriteInput {
  return {
    task: "worksheet_rewrite_question",
    document: JSON.parse(JSON.stringify(args.document)) as WorksheetDocumentV1,
    questionId: args.questionId,
    ...(args.instruction?.trim() ? { instruction: args.instruction.trim().slice(0, 500) } : {}),
  };
}

/** Exact output schema supplied to the planner model. */
export const WORKSHEET_BLUEPRINT_JSON_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://soanday.example/schemas/worksheet-blueprint-v1.json",
  title: "WorksheetBlueprintV1",
  type: "object",
  additionalProperties: false,
  required: [
    "schemaVersion", "sourceLessonPlanVersionId", "worksheetType", "sections",
    "totalQuestionCount", "estimatedMinutes", "learningOutcomeIds", "difficultyBalance",
  ],
  properties: {
    schemaVersion: { const: "worksheet-blueprint-v1" },
    sourceLessonPlanVersionId: { type: "string", minLength: 1 },
    worksheetType: { enum: ["WARM_UP", "DISCOVERY", "PRACTICE", "GROUP_ACTIVITY", "EXIT_TICKET", "HOMEWORK"] },
    sections: { type: "array", minItems: 1, maxItems: 20, items: { $ref: "#/$defs/section" } },
    totalQuestionCount: { type: "integer", minimum: 1, maximum: 60 },
    estimatedMinutes: { type: "integer", minimum: 1, maximum: 180 },
    learningOutcomeIds: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
    difficultyBalance: { $ref: "#/$defs/difficultyMix" },
  },
  $defs: {
    difficultyMix: {
      type: "object", additionalProperties: false,
      required: ["REMEMBER", "UNDERSTAND", "APPLY", "ADVANCED"],
      properties: {
        REMEMBER: { type: "integer", minimum: 0, maximum: 60 },
        UNDERSTAND: { type: "integer", minimum: 0, maximum: 60 },
        APPLY: { type: "integer", minimum: 0, maximum: 60 },
        ADVANCED: { type: "integer", minimum: 0, maximum: 60 },
      },
    },
    section: {
      type: "object", additionalProperties: false,
      required: ["id", "title", "purpose", "questionCount", "difficultyMix", "estimatedMinutes", "learningOutcomeIds"],
      properties: {
        id: { type: "string", minLength: 1 }, title: { type: "string", minLength: 1 },
        purpose: { type: "string", minLength: 1 }, questionCount: { type: "integer", minimum: 1, maximum: 60 },
        difficultyMix: { $ref: "#/$defs/difficultyMix" }, estimatedMinutes: { type: "integer", minimum: 1, maximum: 180 },
        learningOutcomeIds: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
      },
    },
  },
} as const;

/** Exact output schema supplied to the document writer model. */
export const WORKSHEET_DOCUMENT_JSON_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://soanday.example/schemas/worksheet-document-v1.json",
  title: "WorksheetDocumentV1",
  type: "object",
  additionalProperties: false,
  required: ["version", "metadata", "sections", "layout"],
  properties: {
    version: { const: "1.0" },
    metadata: {
      type: "object", additionalProperties: false,
      required: ["title", "subject", "grade", "worksheet_type", "target_minutes", "variant"],
      properties: {
        title: { type: "string", minLength: 1 }, subject: { type: "string", minLength: 1 },
        grade: { anyOf: [{ type: "string", minLength: 1 }, { type: "integer", minimum: 1, maximum: 12 }] },
        worksheet_type: { enum: ["WARM_UP", "DISCOVERY", "PRACTICE", "GROUP_ACTIVITY", "EXIT_TICKET", "HOMEWORK"] },
        target_minutes: { type: "integer", minimum: 1, maximum: 180 }, variant: { type: ["string", "null"] },
      },
    },
    sections: { type: "array", minItems: 1, maxItems: 20, items: { $ref: "#/$defs/section" } },
    layout: {
      type: "object", additionalProperties: false,
      required: ["paper", "target_pages", "student_name_field", "class_field", "show_vietnamese_ornament"],
      properties: {
        paper: { const: "A4" }, target_pages: { type: ["integer", "null"], minimum: 1, maximum: 10 },
        student_name_field: { type: "boolean" }, class_field: { type: "boolean" }, show_vietnamese_ornament: { type: "boolean" },
      },
    },
  },
  $defs: {
    question: {
      type: "object", additionalProperties: false,
      required: ["id", "type", "prompt", "answer", "explanation", "difficulty", "estimated_seconds", "learning_outcome_ids", "source_refs"],
      properties: {
        id: { type: "string", minLength: 1 },
        // Constrain `type` to the canonical enum (kept in sync with
        // worksheetQuestionTypeSchema in @soanday/domain). Previously this was a
        // free "string", so the writer model invented labels like
        // "fill_in_the_blank" that failed document validation. The domain layer
        // still coerces stray synonyms as a safety net.
        type: { enum: ["multiple_choice", "true_false", "fill_blank", "short_answer", "long_answer", "matching", "ordering", "calculation", "table_completion", "diagram_label", "reading_passage", "observation_task", "group_task", "experiment_task", "open_response", "image_question"] },
        prompt: { anyOf: [{ type: "string", minLength: 1 }, { type: "object", minProperties: 1 }] },
        answer: {}, explanation: { type: "string", minLength: 1 },
        difficulty: { enum: ["REMEMBER", "UNDERSTAND", "APPLY", "ADVANCED"] },
        estimated_seconds: { type: "integer", minimum: 10 }, learning_outcome_ids: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
        points: { anyOf: [{ type: "number", minimum: 0 }, { type: "null" }] }, source_refs: { type: "array" },
      },
    },
    section: {
      type: "object", additionalProperties: false, required: ["id", "title", "purpose", "questions"],
      properties: {
        id: { type: "string", minLength: 1 }, title: { type: "string", minLength: 1 }, purpose: { type: "string", minLength: 1 },
        questions: { type: "array", minItems: 1, items: { $ref: "#/$defs/question" } },
      },
    },
  },
} as const;

function sanitizeSource(source: WorksheetAiSource): WorksheetAiSource {
  return {
    sourceType: source.sourceType,
    lessonPlanVersionId: source.lessonPlanVersionId,
    title: source.title,
    grade: source.grade,
    subject: source.subject,
    durationMinutes: source.durationMinutes,
    objectives: source.objectives.filter((value): value is string => typeof value === "string").slice(0, 30),
    activities: source.activities.slice(0, 20).map((activity) => ({
      id: activity.id,
      title: activity.title,
      content: activity.content?.filter((value): value is string => typeof value === "string").slice(0, 20),
      product: activity.product?.filter((value): value is string => typeof value === "string").slice(0, 20),
    })),
    ...(source.context ? {
      context: {
        label: source.context.label.slice(0, 200),
        text: source.context.text.slice(0, 32_000),
        citations: source.context.citations?.slice(0, 32).map((citation) => ({ ...citation })),
      },
    } : {}),
  };
}

function sanitizeSettings(settings: WorksheetCreationSettings): WorksheetCreationSettings {
  return JSON.parse(JSON.stringify(settings)) as WorksheetCreationSettings;
}
