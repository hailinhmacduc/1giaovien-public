import { z } from "zod";

/**
 * Hợp đồng cho bước "bóc đề tham khảo thành câu hỏi có cấu trúc".
 *
 * Model đọc văn bản một đề kiểm tra giáo viên tải lên và trả về từng câu hỏi
 * kèm nhãn chủ đề, mức độ, hình thức và điểm. Không có bước này thì đề tải lên
 * chỉ là một cục chữ, không bốc theo ma trận được.
 *
 * Khác với `ExamQuestionV1` của domain: ở đây các trường riêng theo dạng đều
 * OPTIONAL và được kiểm chéo bằng `superRefine`, thay vì discriminated union.
 * Model sinh union kém hẳn so với một object phẳng có điều kiện, và dù sao
 * worker cũng validate lại bằng `parseExamQuestion` trước khi ghi xuống DB —
 * schema này chỉ là cổng đầu tiên.
 *
 * Bọc trong object `{ questions: [...] }` vì gateway live chỉ parse được một
 * JSON object, không nhận mảng trần.
 */

const nonEmpty = z.string().trim().min(1);

const TRUE_FALSE_STATEMENT_COUNT = 4;

const extractedQuestionSchema = z
  .object({
    prompt: nonEmpty.max(4000),
    format: z.enum(["multiple_choice", "true_false_group", "short_answer", "essay"]),
    topic: nonEmpty.max(200),
    /**
     * Model tự khai mức chắc chắn về chủ đề. `low` đẩy câu vào hàng đợi "cần
     * giáo viên xác nhận" — thà hỏi lại còn hơn gắn nhãn sai rồi bốc nhầm ô.
     */
    topicConfidence: z.enum(["high", "low"]),
    cognitiveLevel: z.enum(["M1", "M2", "M3", "NB", "TH", "VD", "VDC"]),
    points: z
      .number()
      .finite()
      .positive()
      .max(10)
      .refine((value) => Math.round(value * 100) % 25 === 0, {
        message: "Điểm phải là bội số của 0,25",
      }),
    choices: z.array(nonEmpty.max(600)).min(2).max(6).optional(),
    correctChoiceIndex: z.number().int().min(0).max(5).optional(),
    statements: z
      .array(z.object({ text: nonEmpty.max(600), isTrue: z.boolean() }).strict())
      .max(TRUE_FALSE_STATEMENT_COUNT)
      .optional(),
    acceptedAnswers: z.array(nonEmpty.max(200)).min(1).max(8).optional(),
    gradingSteps: z
      .array(z.object({ text: nonEmpty.max(600), points: z.number().finite().positive().max(10) }).strict())
      .min(1)
      .max(12)
      .optional(),
    explanation: nonEmpty.max(2000),
    sourcePage: z.number().int().positive().max(200).optional(),
  })
  .strict();

export const examExtractionSchema = z
  .object({ questions: z.array(extractedQuestionSchema).min(1).max(60) })
  .strict()
  .superRefine((payload, ctx) => {
    payload.questions.forEach((question, index) => {
      const at = (field: string) => ["questions", index, field];

      if (question.format === "multiple_choice") {
        if (!question.choices) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: at("choices"), message: "Câu trắc nghiệm phải có phương án" });
        }
        if (question.correctChoiceIndex === undefined) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: at("correctChoiceIndex"), message: "Thiếu đáp án đúng" });
        }
        if (question.choices && question.correctChoiceIndex !== undefined
          && question.correctChoiceIndex >= question.choices.length) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: at("correctChoiceIndex"),
            message: "Đáp án đúng trỏ ra ngoài danh sách phương án",
          });
        }
      }

      if (question.format === "true_false_group"
        && question.statements?.length !== TRUE_FALSE_STATEMENT_COUNT) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: at("statements"),
          message: `Dạng Đúng/Sai theo Quyết định 764 phải có đúng ${TRUE_FALSE_STATEMENT_COUNT} ý`,
        });
      }

      if (question.format === "short_answer" && !question.acceptedAnswers) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: at("acceptedAnswers"), message: "Thiếu đáp án chấp nhận được" });
      }

      if (question.format === "essay" && !question.gradingSteps) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: at("gradingSteps"), message: "Câu tự luận phải có thang điểm" });
      }
    });
  });

export type ExtractedExamQuestion = z.infer<typeof extractedQuestionSchema>;
export type ExamExtraction = z.infer<typeof examExtractionSchema>;

export function parseExtractedExamQuestions(
  input: unknown,
): { ok: true; value: ExamExtraction } | { ok: false; errors: string[] } {
  const parsed = examExtractionSchema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
}

/**
 * JSON Schema đưa thẳng cho model. Giữ đồng bộ với zod ở trên.
 * AGENTS.md §2: phải truyền schema THẬT, không được truyền `{}`.
 */
export const EXAM_EXTRACTION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["questions"],
  properties: {
    questions: {
      type: "array",
      minItems: 1,
      maxItems: 60,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["prompt", "format", "topic", "topicConfidence", "cognitiveLevel", "points", "explanation"],
        properties: {
          prompt: { type: "string" },
          format: { type: "string", enum: ["multiple_choice", "true_false_group", "short_answer", "essay"] },
          topic: { type: "string" },
          topicConfidence: { type: "string", enum: ["high", "low"] },
          cognitiveLevel: { type: "string", enum: ["M1", "M2", "M3", "NB", "TH", "VD", "VDC"] },
          points: { type: "number" },
          choices: { type: "array", minItems: 2, maxItems: 6, items: { type: "string" } },
          correctChoiceIndex: { type: "integer", minimum: 0, maximum: 5 },
          statements: {
            type: "array",
            minItems: 4,
            maxItems: 4,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["text", "isTrue"],
              properties: { text: { type: "string" }, isTrue: { type: "boolean" } },
            },
          },
          acceptedAnswers: { type: "array", minItems: 1, maxItems: 8, items: { type: "string" } },
          gradingSteps: {
            type: "array",
            minItems: 1,
            maxItems: 12,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["text", "points"],
              properties: { text: { type: "string" }, points: { type: "number" } },
            },
          },
          explanation: { type: "string" },
          sourcePage: { type: "integer", minimum: 1, maximum: 200 },
        },
      },
    },
  },
} as const;
