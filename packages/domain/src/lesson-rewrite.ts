import { z } from "zod";

export const LESSON_REWRITE_MAX_PAYLOAD_BYTES = 4096;

export interface LessonRewriteJobV1 {
  version: 1;
  jobId: string;
  runId: string;
  lessonPlanId: string;
  organizationId: string;
  userId: string;
}

export class LessonRewriteJobContractError extends Error {
  constructor(options?: ErrorOptions) {
    super("invalid_lesson_rewrite_job", options);
    this.name = "LessonRewriteJobContractError";
  }

  readonly code = "invalid_lesson_rewrite_job" as const;
}

const lessonRewriteJobSchema = z.object({
  version: z.literal(1),
  jobId: z.string().uuid(),
  runId: z.string().uuid(),
  lessonPlanId: z.string().uuid(),
  organizationId: z.string().uuid(),
  userId: z.string().uuid(),
}).strict();

function withinLimit(value: unknown): boolean {
  try {
    const serialized = JSON.stringify(value);
    return typeof serialized === "string"
      && new TextEncoder().encode(serialized).byteLength <= LESSON_REWRITE_MAX_PAYLOAD_BYTES;
  } catch {
    return false;
  }
}

export function parseLessonRewriteJob(input: unknown): LessonRewriteJobV1 {
  const parsed = lessonRewriteJobSchema.safeParse(input);
  const serializedPayloadWithinLimit = withinLimit(input);
  if (!parsed.success || parsed.data.jobId !== parsed.data.runId || !serializedPayloadWithinLimit) {
    throw new LessonRewriteJobContractError({ cause: parsed.success ? undefined : parsed.error });
  }
  return parsed.data;
}
