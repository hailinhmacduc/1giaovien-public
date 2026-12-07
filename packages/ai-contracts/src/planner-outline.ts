import { z } from "zod";
import { activityPhase } from "./lesson-plan-v2.js";

/**
 * The `planner` alias's structured output: a lightweight lesson outline
 * (objectives + activity skeleton) produced before the `writer` alias fills
 * in the full `LessonPlanV1` content.
 *
 * Each activity carries a 5512 `phase` so the planner is forced to lay out
 * the four canonical phases (khởi động / hình thành kiến thức / luyện tập /
 * vận dụng) that `LessonPlanV2`'s `activityPhase` also uses, before the
 * writer expands each activity into full content.
 */
export const plannerOutlineSchema = z
  .object({
    objectives: z
      .array(
        z
          .object({
            id: z.string().min(1),
            text: z.string().min(1),
          })
          .strict()
      )
      .min(1),
    activities: z
      .array(
        z
          .object({
            id: z.string().min(1),
            title: z.string().min(1),
            phase: activityPhase,
            durationMinutes: z.number().int().min(1),
            intendedProduct: z.string().min(1),
            assessmentMethod: z.string().min(1),
          })
          .strict()
      )
      .min(1),
  })
  .strict();

export type PlannerOutline = z.infer<typeof plannerOutlineSchema>;

/**
 * JSON Schema for the planner outline, handed to the live model so it returns
 * the exact shape (top-level `objectives` + `activities`) instead of inventing
 * a wrapper. Kept in sync with `plannerOutlineSchema` above.
 */
export const PLANNER_OUTLINE_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["objectives", "activities"],
  properties: {
    objectives: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "text"],
        properties: { id: { type: "string" }, text: { type: "string" } },
      },
    },
    activities: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "title",
          "phase",
          "durationMinutes",
          "intendedProduct",
          "assessmentMethod",
        ],
        properties: {
          id: { type: "string" },
          title: { type: "string" },
          phase: { type: "string", enum: ["khoi_dong", "hinh_thanh", "luyen_tap", "van_dung"] },
          durationMinutes: { type: "integer", minimum: 1 },
          intendedProduct: { type: "string" },
          assessmentMethod: { type: "string" },
        },
      },
    },
  },
} as const;

export function parsePlannerOutline(
  input: unknown
): { ok: true; value: PlannerOutline } | { ok: false; errors: string[] } {
  const r = plannerOutlineSchema.safeParse(input);
  if (r.success) return { ok: true, value: r.data };
  return {
    ok: false,
    errors: r.error.issues.map((i) => `${i.path.join("/")}: ${i.message}`),
  };
}
