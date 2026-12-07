import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { z } from "zod";

/**
 * Zod mirror of the canonical JSON Schema at
 * `packages/ai-contracts/schemas/lesson-plan-v1.schema.json`.
 *
 * The JSON Schema is the source of truth. Every object below is `.strict()`
 * to mirror the JSON Schema's `"additionalProperties": false`, and every
 * `minLength: 1` / `minItems: 1` constraint in the JSON Schema has a
 * matching `.min(1)` here.
 */

// Read via fs + JSON.parse (not `import ... with { type: "json" }`) so this
// works uniformly across the toolchain (tsx/vitest/tsc) without relying on
// import-attribute support.
const __dirname = dirname(fileURLToPath(import.meta.url));
export const LESSON_PLAN_V1_SCHEMA: Record<string, unknown> = JSON.parse(
  readFileSync(join(__dirname, "../schemas/lesson-plan-v1.schema.json"), "utf8")
);

export const objectiveCategory = z.enum([
  "knowledge_skill",
  "competency",
  "quality",
  "digital_competency",
  "other",
]);

export const activitySchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    durationMinutes: z.number().int().min(1),
    objectiveIds: z.array(z.string()),
    teacherActions: z.array(z.string()).min(1),
    studentActions: z.array(z.string()).min(1),
    expectedProducts: z.array(z.string()).min(1),
    assessment: z
      .object({
        method: z.array(z.string()),
        evidence: z.array(z.string()),
      })
      .strict(),
    resources: z.array(z.string()).default([]),
    differentiation: z
      .object({
        support: z.array(z.string()).optional(),
        extension: z.array(z.string()).optional(),
      })
      .strict()
      .optional(),
    sourceRefs: z.array(z.string()).default([]),
    locked: z.boolean().default(false),
  })
  .strict();

export const lessonPlanV1Schema = z
  .object({
    schemaVersion: z.literal("lesson-plan-v1"),
    metadata: z
      .object({
        title: z.string().min(1),
        grade: z.number().int().min(1).max(12),
        subject: z.string().min(1),
        durationMinutes: z.number().int().min(1).max(600),
        educationLevel: z
          .enum(["primary", "lower_secondary", "upper_secondary"])
          .optional(),
        textbookLabel: z.string().nullable().optional(),
      })
      .strict(),
    objectives: z
      .array(
        z
          .object({
            id: z.string().min(1),
            category: objectiveCategory,
            text: z.string().min(1),
            sourceRefs: z.array(z.string()).default([]),
          })
          .strict()
      )
      .min(1),
    preparation: z
      .object({
        teacher: z.array(z.string()),
        students: z.array(z.string()),
      })
      .strict(),
    activities: z.array(activitySchema).min(1),
    assessment: z
      .object({
        duringLesson: z.array(z.string()),
        afterLesson: z.array(z.string()),
      })
      .strict(),
    citations: z.array(
      z
        .object({
          ref: z.string(),
          sourceId: z.string(),
          chunkId: z.string().nullable().optional(),
          pageStart: z.number().int().nullable().optional(),
          pageEnd: z.number().int().nullable().optional(),
        })
        .strict()
    ),
    assumptions: z.array(z.string()).default([]),
  })
  .strict();

export type LessonPlanV1 = z.infer<typeof lessonPlanV1Schema>;

export function parseLessonPlanV1(
  input: unknown
): { ok: true; value: LessonPlanV1 } | { ok: false; errors: string[] } {
  const r = lessonPlanV1Schema.safeParse(input);
  if (r.success) return { ok: true, value: r.data };
  return {
    ok: false,
    errors: r.error.issues.map((i) => `${i.path.join("/")}: ${i.message}`),
  };
}
