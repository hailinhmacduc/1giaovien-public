import { z } from "zod";
import { examBlueprintSchema } from "@soanday/domain";

/**
 * Bản nháp ma trận mà màn hình gửi lên.
 *
 * Hai đường vào, cố ý cùng một endpoint: giáo viên chọn "Mẫu chuẩn" thì chỉ gửi
 * danh sách chủ đề và để máy dựng; đã sửa bảng thì gửi cả ma trận. Tách thành
 * hai endpoint sẽ nhân đôi phần kiểm quyền và phần ghi DB mà không thêm gì.
 */

const nonEmpty = z.string().trim().min(1);

export const blueprintDraftSchema = z
  .object({
    title: nonEmpty.max(200),
    gradeId: z.number().int().positive(),
    subjectId: z.string().uuid(),
    educationLevel: z.enum(["primary", "lower_secondary", "upper_secondary"]),
    assessmentType: z.enum(["regular", "midterm", "final"]),
    periodsPerYear: z.number().int().positive().max(400).default(140),
    topics: z
      .array(z.object({
        id: nonEmpty.max(60),
        name: nonEmpty.max(200),
        lessonPlanVersionIds: z.array(z.string().uuid()).max(40).default([]),
      }).strict())
      .min(1)
      .max(20),
    examPaperIds: z.array(z.string().uuid()).max(20).default([]),
    /** Vắng mặt = dựng mẫu chuẩn từ `topics`. */
    blueprint: examBlueprintSchema.optional(),
  })
  .strict();

export type BlueprintDraft = z.infer<typeof blueprintDraftSchema>;

export function parseBlueprintDraft(
  input: unknown,
): { ok: true; value: BlueprintDraft } | { ok: false; errors: string[] } {
  const parsed = blueprintDraftSchema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(gốc)"}: ${issue.message}`) };
}

/**
 * Yêu cầu sinh đề từ một ma trận đã lưu.
 *
 * `seed` KHÔNG nhận từ client mà do máy chủ đặt: nó quyết định lượt bốc, và để
 * client đặt thì hai giáo viên dùng chung một seed sẽ ra trùng đề.
 */
export const examOutputRequestSchema = z
  .object({
    blueprintId: z.string().uuid(),
    generationMode: z.enum(["bank_random", "ai_rewrite", "whole_paper", "ai_authored"]).default("bank_random"),
    variantCount: z.number().int().min(1).max(8).default(1),
    shuffleQuestions: z.boolean().default(true),
    shuffleChoices: z.boolean().default(true),
  })
  .strict();

export type ExamOutputRequest = z.infer<typeof examOutputRequestSchema>;

export function parseExamOutputRequest(
  input: unknown,
): { ok: true; value: ExamOutputRequest } | { ok: false; errors: string[] } {
  const parsed = examOutputRequestSchema.safeParse(input ?? {});
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(gốc)"}: ${issue.message}`) };
}

/** Job id cho hàng đợi sinh đề. Gạch ngang, vì BullMQ cấm ":" trong custom id. */
export function examGenerateJobId(examOutputId: string): string {
  return `exam-generate-${examOutputId}`;
}
