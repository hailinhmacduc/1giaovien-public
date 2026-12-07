import { z } from "zod";
import { isKnownRule } from "./rules.js";

/**
 * Bộ tiêu chuẩn chấm giáo án.
 *
 * Không trường nào theo Công văn 5512 cả — nhiều trường dùng form riêng, có
 * mã checklist riêng, có cột "Tg thực" riêng. Nên bộ tiêu chí phải là **dữ
 * liệu**, giáo viên tự sửa được, chứ không phải mấy câu if nằm trong mã nguồn.
 */

export const LESSON_RUBRIC_SCHEMA_VERSION = "lesson-rubric-v1" as const;

export const LESSON_RUBRIC_LIMITS = Object.freeze({
  maxGroups: 8,
  maxChecksPerGroup: 12,
  maxPoints: 100,
  /** Tổng điểm mỗi nhóm nên bằng 100; lệch thì cảnh báo chứ không chặn lưu. */
  targetGroupPoints: 100,
});

const ruleCheckSchema = z.object({
  kind: z.literal("rule"),
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(200),
  points: z.number().int().min(0).max(LESSON_RUBRIC_LIMITS.maxPoints),
  rule: z.string().min(1).max(64).refine(isKnownRule, { message: "phép kiểm không có trong kho" }),
  args: z
    .object({
      slot: z.string().max(64).optional(),
      words: z.array(z.string().min(1).max(80)).max(12).optional(),
      number: z.number().finite().optional(),
      column: z.string().max(80).optional(),
    })
    .strict()
    .default({}),
});

const aiCheckSchema = z.object({
  kind: z.literal("ai"),
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(300),
  points: z.number().int().min(0).max(LESSON_RUBRIC_LIMITS.maxPoints),
});

export const lessonRubricCheckSchema = z.discriminatedUnion("kind", [ruleCheckSchema, aiCheckSchema]);

export const lessonRubricGroupSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(120),
  checks: z.array(lessonRubricCheckSchema).min(1).max(LESSON_RUBRIC_LIMITS.maxChecksPerGroup),
});

export const lessonRubricV1Schema = z.object({
  schemaVersion: z.literal(LESSON_RUBRIC_SCHEMA_VERSION),
  groups: z.array(lessonRubricGroupSchema).min(1).max(LESSON_RUBRIC_LIMITS.maxGroups),
});

export type LessonRubricCheck = z.infer<typeof lessonRubricCheckSchema>;
export type LessonRubricRuleCheck = z.infer<typeof ruleCheckSchema>;
export type LessonRubricAiCheck = z.infer<typeof aiCheckSchema>;
export type LessonRubricGroup = z.infer<typeof lessonRubricGroupSchema>;
export type LessonRubricV1 = z.infer<typeof lessonRubricV1Schema>;

export type ParseRubricResult =
  | { ok: true; value: LessonRubricV1 }
  | { ok: false; errors: string[] };

export function parseLessonRubric(input: unknown): ParseRubricResult {
  const parsed = lessonRubricV1Schema.safeParse(input);
  if (parsed.success) {
    const ids = new Set<string>();
    for (const group of parsed.data.groups) {
      for (const check of group.checks) {
        // Id trùng thì kết quả AI trả về không biết gắn vào mục kiểm nào.
        if (ids.has(check.id)) return { ok: false, errors: [`mục kiểm trùng id: ${check.id}`] };
        ids.add(check.id);
      }
    }
    return { ok: true, value: parsed.data };
  }
  return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) };
}

/** Tổng điểm một nhóm — dùng cả lúc chấm lẫn lúc cảnh báo trong màn cài đặt. */
export function groupPoints(group: LessonRubricGroup): { rule: number; ai: number; total: number } {
  let rule = 0;
  let ai = 0;
  for (const check of group.checks) {
    if (check.kind === "rule") rule += check.points;
    else ai += check.points;
  }
  return { rule, ai, total: rule + ai };
}
