import { z } from "zod";

const educationLevelSchema = z.enum(["PRIMARY", "LOWER_SECONDARY", "UPPER_SECONDARY"]);

/** Structured metadata suggested by the parser/AI before a teacher confirms it. */
export const templateMetadataSuggestionSchema = z.object({
  educationLevel: educationLevelSchema,
  grade: z.number().int().min(1).max(12),
  subjectId: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(240),
  topic: z.string().trim().min(1).max(240),
  durationMinutes: z.number().int().min(1).max(600),
  curriculumVersion: z.string().trim().min(1).max(120).nullable(),
  textbookSeries: z.string().trim().min(1).max(240).nullable(),
  summary: z.string().trim().min(1).max(1000).optional(),
  lessonType: z.string().trim().min(1).max(120).optional(),
  tags: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  learningOutcomes: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
  confidence: z.number().min(0).max(1).optional(),
}).strict();

export type TemplateMetadataSuggestion = z.infer<typeof templateMetadataSuggestionSchema>;

export const TEMPLATE_METADATA_JSON_SCHEMA: Record<string, unknown> = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://soanday.example/schemas/lesson-template-metadata-v1.json",
  type: "object",
  additionalProperties: false,
  required: [
    "educationLevel",
    "grade",
    "subjectId",
    "title",
    "topic",
    "durationMinutes",
    "curriculumVersion",
    "textbookSeries",
  ],
  properties: {
    educationLevel: {
      type: "string",
      enum: ["PRIMARY", "LOWER_SECONDARY", "UPPER_SECONDARY"],
    },
    grade: { type: "integer", minimum: 1, maximum: 12 },
    subjectId: { type: "string", minLength: 1, maxLength: 160 },
    title: { type: "string", minLength: 1, maxLength: 240 },
    topic: { type: "string", minLength: 1, maxLength: 240 },
    durationMinutes: { type: "integer", minimum: 1, maximum: 600 },
    curriculumVersion: { type: ["string", "null"], maxLength: 120 },
    textbookSeries: { type: ["string", "null"], maxLength: 240 },
    summary: { type: "string", minLength: 1, maxLength: 1000 },
    lessonType: { type: "string", minLength: 1, maxLength: 120 },
    tags: {
      type: "array",
      maxItems: 20,
      items: { type: "string", minLength: 1, maxLength: 80 },
    },
    learningOutcomes: {
      type: "array",
      maxItems: 20,
      items: { type: "string", minLength: 1, maxLength: 500 },
    },
    confidence: { type: "number", minimum: 0, maximum: 1 },
  },
};
