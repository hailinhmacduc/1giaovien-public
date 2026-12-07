import { z } from "zod";

const groundedSuggestionRefSchema = z.string().regex(/^[TV][1-9]\d*$/u);

/**
 * Structured output for the "AI đề xuất yêu cầu cần đạt" helper: a short list of
 * Vietnamese learning-outcome sentences suggested from the teacher's lesson
 * description. Reuses the lesson-generation model (the `planner` alias); the
 * result is a DRAFT the teacher reviews, never an authoritative curriculum row.
 *
 * Wrapped in a top-level `outcomes` object because the live gateway parses a
 * single JSON object, never a bare array.
 */
export const outcomeSuggestionsSchema = z
  .object({
    outcomes: z
      .array(
        z
          .object({
            code: z.string().min(1).max(40).nullable(),
            text_vi: z.string().min(1).max(1000),
            /** Backend-issued SGK refs; server validates them before returning. */
            sourceRefs: z.array(groundedSuggestionRefSchema).min(1).max(4),
          })
          .strict()
      )
      .min(1)
      .max(12),
  })
  .strict();

export type OutcomeSuggestions = z.infer<typeof outcomeSuggestionsSchema>;

/**
 * JSON Schema handed to the live model so it returns the exact shape
 * (top-level `outcomes` array of `{ code, text_vi, sourceRefs }`). Kept in sync with
 * `outcomeSuggestionsSchema` above.
 */
export const OUTCOME_SUGGESTIONS_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["outcomes"],
  properties: {
    outcomes: {
      type: "array",
      minItems: 1,
      maxItems: 12,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["code", "text_vi", "sourceRefs"],
        properties: {
          code: { type: ["string", "null"] },
          text_vi: { type: "string" },
          sourceRefs: {
            type: "array",
            minItems: 1,
            maxItems: 4,
            items: { type: "string", pattern: "^[TV][1-9]\\d*$" },
          },
        },
      },
    },
  },
} as const;

export function parseOutcomeSuggestions(
  input: unknown
): { ok: true; value: OutcomeSuggestions } | { ok: false; errors: string[] } {
  const r = outcomeSuggestionsSchema.safeParse(input);
  if (r.success) return { ok: true, value: r.data };
  return {
    ok: false,
    errors: r.error.issues.map((i) => `${i.path.join("/")}: ${i.message}`),
  };
}
