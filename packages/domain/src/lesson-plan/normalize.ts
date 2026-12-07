import {
  parseLessonPlanCustomV1,
  parseLessonPlanV1,
  parseLessonPlanV2,
  type LessonPlanCustomV1,
  type LessonPlanV1,
  type LessonPlanV2,
} from "@soanday/ai-contracts";

export type AnyLessonPlan = LessonPlanV1 | LessonPlanV2 | LessonPlanCustomV1;

/**
 * Re-parses/normalizes a lesson plan before persisting it as working
 * content (e.g. autosave) or freezing it into an immutable version (export).
 * Dispatches on `plan.schemaVersion` — `"lesson-plan-v2"` validates via
 * `parseLessonPlanV2`, anything else (including a missing/malformed
 * `schemaVersion`) falls back to `parseLessonPlanV1`, same dispatch as
 * `toDocumentModelForVersion`. Applies the same defaults and strict-shape
 * rules as the matching parser (unknown keys are rejected, not silently
 * stripped, since every object in both schemas is `.strict()`).
 *
 * @throws Error listing the validation errors when `plan` doesn't match
 * `LessonPlanV1`, `LessonPlanV2` or `LessonPlanCustomV1` (the teacher's own sample form).
 */
export function normalizeLessonPlan(plan: unknown): AnyLessonPlan {
  const schemaVersion =
    typeof plan === "object" && plan !== null ? (plan as { schemaVersion?: unknown }).schemaVersion : undefined;

  const result: { ok: true; value: AnyLessonPlan } | { ok: false; errors: string[] } =
    schemaVersion === "lesson-plan-v2"
      ? parseLessonPlanV2(plan)
      : schemaVersion === "lesson-plan-custom-v1"
        ? parseLessonPlanCustomV1(plan)
        : parseLessonPlanV1(plan);
  if (!result.ok) {
    throw new Error(`Invalid lesson plan: ${result.errors.join("; ")}`);
  }
  return result.value;
}
