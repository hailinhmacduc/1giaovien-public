import { z } from "zod";

export type OutcomeSource = "curriculum" | "ai" | "manual";

/**
 * One "yêu cầu cần đạt" (learning outcome) attached to a lesson plan in the
 * wizard's reference-source step.
 *
 * The legacy shape stored only `outcomeIds` — references to `curriculum_outcomes`
 * rows. The combined design lets an outcome also come from the AI suggester or
 * be typed by the teacher, neither of which is a `curriculum_outcomes` row, so
 * the human-readable text is stored inline and tagged with its `source`:
 *
 * - `curriculum` — a global reference outcome; `refId` = its `curriculum_outcomes.id`.
 * - `manual`     — typed by the teacher; `refId` = a saved `teacher_outcomes.id` or null.
 * - `ai`         — model-suggested; `refId` = a saved `teacher_outcomes.id` or null.
 *
 * Persisted per-lesson inside `lesson_plans.input_config.outcomes` (jsonb).
 */
export const lessonOutcomeSelectionSchema = z
  .object({
    text_vi: z.string().trim().min(1).max(1000),
    code: z.string().trim().min(1).max(40).nullish(),
    source: z.enum(["curriculum", "ai", "manual"]),
    refId: z.string().uuid().nullish(),
  })
  .strict();

export type LessonOutcomeSelection = z.infer<typeof lessonOutcomeSelectionSchema>;

/**
 * Defensively parse the wizard's outcomes array out of a stored `input_config`.
 * Unknown / malformed items are dropped rather than throwing, so a partially
 * corrupt config never breaks generation. Returns `[]` for any non-array input.
 */
export function parseLessonOutcomeSelections(input: unknown): LessonOutcomeSelection[] {
  if (!Array.isArray(input)) return [];
  const out: LessonOutcomeSelection[] = [];
  for (const item of input) {
    const result = lessonOutcomeSelectionSchema.safeParse(item);
    if (result.success) out.push(result.data);
  }
  return out;
}
