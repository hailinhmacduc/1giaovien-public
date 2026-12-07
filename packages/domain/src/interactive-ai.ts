import { z } from "zod";

export const INTERACTIVE_AI_MAX_PAYLOAD_BYTES = 256 * 1024;

/**
 * Dependency-safe mirror of the homeroom task keys. The domain package owns
 * queue payload validation and deliberately does not import AI gateway code.
 */
export type HomeroomAiTask =
  | "weekly_summary"
  | "student_monthly_comment"
  | "parent_message_draft"
  | "intervention_recommendation"
  | "class_meeting_agenda"
  | "gradebook_insight";

export interface FastInteractiveAiJob {
  version: 1;
  kind: "homeroom_draft";
  jobId: string;
  userId: string;
  organizationId: string;
  task: HomeroomAiTask;
  context: Record<string, unknown>;
}

export interface WorksheetPlanJob {
  version: 1;
  kind: "worksheet_plan";
  jobId: string;
  userId: string;
  organizationId: string;
  context: Record<string, unknown>;
}

export interface WorksheetRewriteJob {
  version: 1;
  kind: "worksheet_rewrite";
  jobId: string;
  userId: string;
  organizationId: string;
  context: Record<string, unknown>;
}

/** "Soạn theo form giáo án mẫu": analyze one uploaded sample into a lesson_forms row. */
export interface LessonFormAnalyzeJob {
  version: 1;
  kind: "lesson_form_analyze";
  jobId: string;
  userId: string;
  organizationId: string;
  context: Record<string, unknown>;
}

/** Custom-form editor assistant: suggest one slot, or review the whole plan. Result only, no DB writes. */
export interface LessonFormAssistJob {
  version: 1;
  kind: "lesson_form_assist";
  jobId: string;
  userId: string;
  organizationId: string;
  context: Record<string, unknown>;
}

export type AuthoringInteractiveAiJob = WorksheetPlanJob | WorksheetRewriteJob | LessonFormAnalyzeJob | LessonFormAssistJob;
export type InteractiveAiJob = FastInteractiveAiJob | AuthoringInteractiveAiJob;

export class InteractiveAiJobContractError extends Error {
  constructor(options?: ErrorOptions) {
    super("invalid_interactive_ai_job", options);
    this.name = "InteractiveAiJobContractError";
  }

  readonly code = "invalid_interactive_ai_job" as const;
}

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() => z.union([
  z.null(),
  z.boolean(),
  z.number().finite(),
  z.string(),
  z.array(jsonValueSchema),
  z.record(jsonValueSchema),
]));

const contextSchema = z.record(jsonValueSchema);
const uuidPattern = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}";
const fastJobIdSchema = z.string().regex(new RegExp(`^ai-fast-${uuidPattern}$`, "u"));
const authoringJobIdSchema = z.string().regex(new RegExp(`^ai-authoring-${uuidPattern}$`, "u"));

const fastInteractiveAiJobSchema = z.object({
  version: z.literal(1),
  kind: z.literal("homeroom_draft"),
  jobId: fastJobIdSchema,
  userId: z.string().uuid(),
  organizationId: z.string().uuid(),
  task: z.enum([
    "weekly_summary",
    "student_monthly_comment",
    "parent_message_draft",
    "intervention_recommendation",
    "class_meeting_agenda",
    "gradebook_insight",
  ]),
  context: contextSchema,
}).strict();

const worksheetPlanJobSchema = z.object({
  version: z.literal(1),
  kind: z.literal("worksheet_plan"),
  jobId: authoringJobIdSchema,
  userId: z.string().uuid(),
  organizationId: z.string().uuid(),
  context: contextSchema,
}).strict();

const worksheetRewriteJobSchema = z.object({
  version: z.literal(1),
  kind: z.literal("worksheet_rewrite"),
  jobId: authoringJobIdSchema,
  userId: z.string().uuid(),
  organizationId: z.string().uuid(),
  context: contextSchema,
}).strict();

const lessonFormAnalyzeJobSchema = z.object({
  version: z.literal(1),
  kind: z.literal("lesson_form_analyze"),
  jobId: authoringJobIdSchema,
  userId: z.string().uuid(),
  organizationId: z.string().uuid(),
  context: contextSchema,
}).strict();

const lessonFormAssistJobSchema = z.object({
  version: z.literal(1),
  kind: z.literal("lesson_form_assist"),
  jobId: authoringJobIdSchema,
  userId: z.string().uuid(),
  organizationId: z.string().uuid(),
  context: contextSchema,
}).strict();

const authoringInteractiveAiJobSchema = z.discriminatedUnion("kind", [
  worksheetPlanJobSchema,
  worksheetRewriteJobSchema,
  lessonFormAnalyzeJobSchema,
  lessonFormAssistJobSchema,
]);

export function parseFastInteractiveAiJob(input: unknown): FastInteractiveAiJob {
  return parseInteractiveAiJob(fastInteractiveAiJobSchema, input) as FastInteractiveAiJob;
}

export function parseAuthoringInteractiveAiJob(input: unknown): AuthoringInteractiveAiJob {
  return parseInteractiveAiJob(authoringInteractiveAiJobSchema, input) as AuthoringInteractiveAiJob;
}

/** Shared 256 KiB bound for interactive queue payloads and terminal results. */
export function isInteractiveAiSerializedValueWithinLimit(value: unknown): boolean {
  try {
    const serialized = JSON.stringify(value);
    return typeof serialized === "string"
      && new TextEncoder().encode(serialized).byteLength <= INTERACTIVE_AI_MAX_PAYLOAD_BYTES;
  } catch {
    return false;
  }
}

function parseInteractiveAiJob<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success || !isInteractiveAiSerializedValueWithinLimit(parsed.data)) {
    throw new InteractiveAiJobContractError({ cause: parsed.success ? undefined : parsed.error });
  }
  return parsed.data;
}
