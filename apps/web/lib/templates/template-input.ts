import { z } from "zod";
import { educationLevelForGrade, type EducationLevelCode } from "@soanday/domain";
import { parseLessonPlanV1, type LessonPlanV1 } from "@soanday/ai-contracts";

const rawTemplateSchema = z
  .object({
    name: z.string().transform((value) => value.trim()).pipe(z.string().min(1).max(120)),
    description: z.string().optional().default("").transform((value) => value.trim()).pipe(z.string().max(500)),
    gradeId: z.number().int().min(1).max(12),
    subjectId: z.string().uuid(),
    educationLevelCode: z.enum(["primary", "lower_secondary", "upper_secondary"]),
    durationMinutes: z.number().int().min(1).max(600),
    inputConfig: z.record(z.string(), z.unknown()).default({}),
    content: z.unknown().optional().nullable(),
  })
  .strict();

export interface TemplateInput {
  name: string;
  description: string;
  gradeId: number;
  subjectId: string;
  educationLevelCode: EducationLevelCode;
  durationMinutes: number;
  inputConfig: Record<string, unknown>;
  content: LessonPlanV1 | null;
}

export type ParseTemplateInputResult =
  | { ok: true; value: TemplateInput }
  | { ok: false; errors: string[] };

export function parseTemplateInput(input: unknown): ParseTemplateInputResult {
  const parsed = rawTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
  }

  const expectedLevel = educationLevelForGrade(parsed.data.gradeId);
  if (parsed.data.educationLevelCode !== expectedLevel) {
    return { ok: false, errors: [`educationLevelCode: expected ${expectedLevel} for grade ${parsed.data.gradeId}`] };
  }

  let content: LessonPlanV1 | null = null;
  if (parsed.data.content !== null && parsed.data.content !== undefined) {
    const parsedContent = parseLessonPlanV1(parsed.data.content);
    if (!parsedContent.ok) return { ok: false, errors: [`content: ${parsedContent.errors.join("; ")}`] };
    if (parsedContent.value.metadata.grade !== parsed.data.gradeId) {
      return { ok: false, errors: ["content: metadata.grade must match gradeId"] };
    }
    if (parsedContent.value.metadata.durationMinutes !== parsed.data.durationMinutes) {
      return { ok: false, errors: ["content: metadata.durationMinutes must match durationMinutes"] };
    }
    if (parsedContent.value.metadata.educationLevel && parsedContent.value.metadata.educationLevel !== parsed.data.educationLevelCode) {
      return { ok: false, errors: ["content: metadata.educationLevel must match educationLevelCode"] };
    }
    content = parsedContent.value;
  }

  return {
    ok: true,
    value: {
      name: parsed.data.name,
      description: parsed.data.description,
      gradeId: parsed.data.gradeId,
      subjectId: parsed.data.subjectId,
      educationLevelCode: parsed.data.educationLevelCode,
      durationMinutes: parsed.data.durationMinutes,
      inputConfig: parsed.data.inputConfig,
      content,
    },
  };
}
