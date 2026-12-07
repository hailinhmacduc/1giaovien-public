import { z } from "zod";

/**
 * Một câu hỏi trong ngân hàng đề kiểm tra.
 *
 * Bốn dạng, tách bằng discriminated union theo `format` thay vì một đống trường
 * optional, để mỗi dạng tự mang đúng ràng buộc của nó và không có tổ hợp vô
 * nghĩa (ví dụ câu tự luận mà lại có `correctChoiceIndex`).
 *
 * `true_false_group` là dạng "trắc nghiệm Đúng/Sai" của Quyết định
 * 764/QĐ-BGDĐT: một ngữ cảnh chung kèm ĐÚNG 4 ý a-b-c-d, mỗi ý học sinh chọn
 * đúng hoặc sai. Schema quiz cũ (`derivatives/contracts.ts`) không biểu diễn
 * được dạng này — đó là một lý do phải có hợp đồng riêng ở đây.
 *
 * Phương án trắc nghiệm lưu theo CHỈ SỐ, không lưu nhãn A/B/C/D. Nhãn là việc
 * của lúc in ra; sinh mã đề phải đảo được thứ tự phương án mà không làm lệch
 * đáp án, nên chỉ số là thứ duy nhất an toàn để lưu.
 */

const nonEmpty = z.string().trim().min(1);

/** Điểm của một câu: bội số của 0,25 theo thông lệ chấm, và phải dương. */
const points = z
  .number()
  .finite()
  .positive()
  .refine((value) => Math.round(value * 100) % 25 === 0, {
    message: "Điểm phải là bội số của 0,25",
  });

const cognitiveLevel = z.enum(["M1", "M2", "M3", "NB", "TH", "VD", "VDC"]);

/** Chuẩn hoá để so trùng: bỏ dấu cách thừa, gộp về NFC, không phân biệt hoa thường. */
export function comparableText(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("vi-VN");
}

/**
 * Câu hỏi đến từ đâu. Giáo viên phải luôn truy được nguồn: câu bóc từ đề nào,
 * trang mấy; câu nào do AI viết lại thì viết lại từ cái gì.
 */
export const examQuestionProvenanceSchema = z
  .object({
    kind: z.enum(["extracted", "ai_rewritten", "ai_authored", "manual"]),
    examPaperId: z.string().uuid().optional(),
    /** Câu AI soạn từ giáo án: phiên bản giáo án làm nguồn. */
    lessonPlanVersionId: z.string().uuid().optional(),
    page: z.number().int().positive().optional(),
    /** Ví dụ: "đổi bộ số 6-8-10 thành 9-12-15". */
    note: z.string().trim().max(300).optional(),
  })
  .strict();
export type ExamQuestionProvenance = z.infer<typeof examQuestionProvenanceSchema>;

const baseFields = {
  id: nonEmpty,
  topic: nonEmpty,
  cognitiveLevel,
  points,
  prompt: nonEmpty,
  explanation: nonEmpty,
  provenance: examQuestionProvenanceSchema,
};

const multipleChoiceSchema = z
  .object({
    ...baseFields,
    format: z.literal("multiple_choice"),
    choices: z.array(nonEmpty).min(2).max(6),
    correctChoiceIndex: z.number().int().min(0),
  })
  .strict();

/** Quyết định 764 chốt 4 ý cho mỗi câu Đúng/Sai — không phải 3, không phải 5. */
const TRUE_FALSE_STATEMENT_COUNT = 4;

const trueFalseGroupSchema = z
  .object({
    ...baseFields,
    format: z.literal("true_false_group"),
    statements: z
      .array(z.object({ text: nonEmpty, isTrue: z.boolean() }).strict())
      .length(TRUE_FALSE_STATEMENT_COUNT),
  })
  .strict();

const shortAnswerSchema = z
  .object({
    ...baseFields,
    format: z.literal("short_answer"),
    /** Nhiều cách viết của cùng một đáp án: "6" và "6,0" đều được tính đúng. */
    acceptedAnswers: z.array(nonEmpty).min(1).max(8),
  })
  .strict();

const essaySchema = z
  .object({
    ...baseFields,
    format: z.literal("essay"),
    gradingSteps: z.array(z.object({ text: nonEmpty, points }).strict()).min(1).max(12),
  })
  .strict();

/**
 * Các kiểm tra chéo-trường nằm ở đây chứ không nằm trong từng nhánh, vì
 * `z.discriminatedUnion` của zod 3 chỉ nhận ZodObject thuần — gắn
 * `.superRefine()` vào một nhánh sẽ biến nó thành ZodEffects và làm hỏng union.
 */
export const examQuestionSchema = z
  .discriminatedUnion("format", [
    multipleChoiceSchema,
    trueFalseGroupSchema,
    shortAnswerSchema,
    essaySchema,
  ])
  .superRefine((question, ctx) => {
    if (question.format === "multiple_choice") {
      if (question.correctChoiceIndex >= question.choices.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["correctChoiceIndex"],
          message: "Đáp án đúng trỏ ra ngoài danh sách phương án",
        });
      }
      const normalized = question.choices.map(comparableText);
      if (new Set(normalized).size !== normalized.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["choices"],
          message: "Các phương án phải khác nhau",
        });
      }
    }
    if (question.format === "essay") {
      const stepTotal = question.gradingSteps.reduce((sum, step) => sum + step.points, 0);
      // So sánh theo xu để tránh sai số dấu phẩy động của 0,25 + 0,25.
      if (Math.round(stepTotal * 100) !== Math.round(question.points * 100)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["gradingSteps"],
          message: `Thang điểm cộng lại được ${stepTotal} nhưng câu hỏi có ${question.points} điểm`,
        });
      }
    }
  });

export type ExamQuestionV1 = z.infer<typeof examQuestionSchema>;
export type ExamQuestionFormat = ExamQuestionV1["format"];

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export function parseExamQuestion(input: unknown): ParseResult<ExamQuestionV1> {
  const parsed = examQuestionSchema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  return {
    ok: false,
    errors: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(gốc)"}: ${issue.message}`),
  };
}
