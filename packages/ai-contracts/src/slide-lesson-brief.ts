import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const moduleDirectory = dirname(fileURLToPath(import.meta.url));

export const SLIDE_LESSON_BRIEF_V1_JSON_SCHEMA: Record<string, unknown> = JSON.parse(
  readFileSync(join(moduleDirectory, "../schemas/slide-lesson-brief-v1.schema.json"), "utf8"),
);

const boundedLine = (max: number) => z.string().trim().min(1).max(max);

export const slideLessonBriefActivitySchema = z.object({
  id: boundedLine(80),
  title: boundedLine(160),
  purpose: boundedLine(500),
  teacherActions: z.array(boundedLine(500)).min(1).max(8),
  studentActions: z.array(boundedLine(500)).min(1).max(8),
  minutes: z.number().int().min(1).max(600).nullable(),
}).strict();

export const slideLessonBriefV1Schema = z.object({
  schemaVersion: z.literal("slide-lesson-brief-v1"),
  title: boundedLine(160),
  gradeLabel: boundedLine(80).nullable(),
  subjectLabel: boundedLine(120).nullable(),
  durationMinutes: z.number().int().min(1).max(600).nullable(),
  objectives: z.array(boundedLine(300)).min(1).max(10),
  focusPoints: z.array(boundedLine(300)).min(1).max(10),
  activities: z.array(slideLessonBriefActivitySchema).min(2).max(15),
  uncertainties: z.array(z.object({
    field: z.enum(["title", "grade", "subject", "duration", "objectives", "activities"]),
    message: boundedLine(300),
  }).strict()).max(20),
}).strict();

export type SlideLessonBriefV1 = z.infer<typeof slideLessonBriefV1Schema>;
export type SlideLessonBriefActivity = z.infer<typeof slideLessonBriefActivitySchema>;

export function parseSlideLessonBriefV1(input: unknown):
  | { ok: true; value: SlideLessonBriefV1 }
  | { ok: false; errors: string[] } {
  const parsed = slideLessonBriefV1Schema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  return {
    ok: false,
    errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`),
  };
}
