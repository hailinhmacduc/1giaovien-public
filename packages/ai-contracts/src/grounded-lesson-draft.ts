import { z } from "zod";
import {
  LESSON_PLAN_V2_SCHEMA,
  activityV2Schema,
  lessonPlanV2Schema,
} from "./lesson-plan-v2.js";

export const groundedCitationRefSchema = z.string().regex(/^[TV][1-9]\d*$/u);

const groundedLessonActivityV2DraftSchema = activityV2Schema.extend({
  sourceRefs: z.array(groundedCitationRefSchema),
});

const groundedCitationDraftSchema = z.object({
  ref: groundedCitationRefSchema,
}).strict();

export const groundedLessonPlanV2DraftSchema = lessonPlanV2Schema.extend({
  activities: z.array(groundedLessonActivityV2DraftSchema).min(1),
  citations: z.array(groundedCitationDraftSchema),
}).superRefine((draft, context) => {
  const refs = new Set<string>();
  for (const [index, citation] of draft.citations.entries()) {
    if (refs.has(citation.ref)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["citations", index, "ref"],
        message: "grounded_citation_ref_duplicate",
      });
    }
    refs.add(citation.ref);
  }
});

export type GroundedLessonPlanV2Draft = z.infer<typeof groundedLessonPlanV2DraftSchema>;

export function parseGroundedLessonPlanV2Draft(
  input: unknown,
): { ok: true; value: GroundedLessonPlanV2Draft } | { ok: false; errors: string[] } {
  const parsed = groundedLessonPlanV2DraftSchema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  return {
    ok: false,
    errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`),
  };
}

type JsonSchemaObject = Record<string, unknown> & {
  properties: Record<string, unknown>;
};

const groundedJsonSchema = JSON.parse(JSON.stringify(LESSON_PLAN_V2_SCHEMA)) as JsonSchemaObject;
groundedJsonSchema.$id = "https://soanday.example/schemas/grounded-lesson-plan-v2-draft.json";
groundedJsonSchema.title = "GroundedLessonPlanV2Draft";

const activities = groundedJsonSchema.properties.activities as JsonSchemaObject;
const activityItem = activities.items as JsonSchemaObject;
const activityProperties = activityItem.properties as Record<string, unknown>;
activityProperties.sourceRefs = {
  type: "array",
  items: { type: "string", pattern: "^[TV][1-9]\\d*$" },
};

groundedJsonSchema.properties.citations = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    required: ["ref"],
    properties: {
      ref: { type: "string", pattern: "^[TV][1-9]\\d*$" },
    },
  },
};

/** Exact JSON schema for model output: only backend-issued citation refs are allowed. */
export const GROUNDED_LESSON_PLAN_V2_DRAFT_JSON_SCHEMA = groundedJsonSchema;
