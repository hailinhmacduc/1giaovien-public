import { z } from "zod";
import {
  cognitiveLevelsFor,
  durationPolicyFor,
  type CognitiveLevel,
} from "./assessment-policy.js";
import type { ParseResult } from "./question.js";

/**
 * Ma trận đề kiểm tra.
 *
 * Một ô ma trận là giao của ba trục: chủ đề × mức độ × hình thức câu hỏi. Ô ghi
 * "cần bao nhiêu câu, mỗi câu mấy điểm" — đúng như bảng ma trận giáo viên nộp
 * cho tổ chuyên môn.
 *
 * Ma trận đứng trên mọi chế độ sinh đề: bốc ngẫu nhiên hay nhờ AI viết thì cũng
 * phải lấp đủ từng ô, không chế độ nào được phép tự ý đổi số câu hay số điểm.
 *
 * Đừng nhầm với `worksheetBlueprintV1Schema` (dàn ý phiếu học tập) — cái đó chỉ
 * có mục và số câu, không có trục mức độ lẫn điểm.
 */

const nonEmpty = z.string().trim().min(1);

/** Bội số 0,25 — thông lệ chấm điểm ở mọi cấp. */
const quarterPoint = z
  .number()
  .finite()
  .positive()
  .refine((value) => Math.round(value * 100) % 25 === 0, { message: "Điểm phải là bội số của 0,25" });

const blueprintCellSchema = z
  .object({
    topicId: nonEmpty,
    cognitiveLevel: z.enum(["M1", "M2", "M3", "NB", "TH", "VD", "VDC"]),
    format: z.enum(["multiple_choice", "true_false_group", "short_answer", "essay"]),
    questionCount: z.number().int().positive().max(60),
    pointsPerQuestion: quarterPoint,
  })
  .strict();

const blueprintTopicSchema = z
  .object({
    id: nonEmpty,
    name: nonEmpty,
    /** Các phiên bản giáo án làm nên chủ đề này; rỗng nếu giáo viên tự gõ tên. */
    lessonPlanVersionIds: z.array(z.string().uuid()).max(40).default([]),
  })
  .strict();

export const examBlueprintSchema = z
  .object({
    schemaVersion: z.literal("exam-blueprint-v1"),
    title: nonEmpty,
    educationLevel: z.enum(["primary", "lower_secondary", "upper_secondary"]),
    assessmentType: z.enum(["regular", "midterm", "final"]),
    durationMinutes: z.number().int().positive().max(180),
    /** Thang 10 là mặc định của cả TT 27 lẫn TT 22. */
    totalPoints: z.number().finite().positive().max(10),
    /**
     * Số tiết/năm của môn — TT 22 Điều 7 dùng con số này để quyết thời lượng
     * làm bài. Vắng thì coi như môn nhiều tiết, tức khung 60–90 phút.
     */
    periodsPerYear: z.number().int().positive().max(400).default(140),
    topics: z.array(blueprintTopicSchema).min(1).max(20),
    cells: z.array(blueprintCellSchema).min(1).max(120),
  })
  .strict()
  .superRefine((blueprint, ctx) => {
    const allowedLevels = new Set<CognitiveLevel>(cognitiveLevelsFor(blueprint.educationLevel));
    const declaredTopics = new Set(blueprint.topics.map((topic) => topic.id));
    const seenCells = new Set<string>();

    blueprint.cells.forEach((cell, index) => {
      if (!allowedLevels.has(cell.cognitiveLevel)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["cells", index, "cognitiveLevel"],
          message: `Mức độ ${cell.cognitiveLevel} không thuộc khung đánh giá của cấp học này (${[...allowedLevels].join(", ")})`,
        });
      }
      if (!declaredTopics.has(cell.topicId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["cells", index, "topicId"],
          message: `Ô ma trận trỏ tới chủ đề ${cell.topicId} chưa được khai báo`,
        });
      }
      const key = `${cell.topicId}|${cell.cognitiveLevel}|${cell.format}`;
      if (seenCells.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["cells", index],
          message: "Hai ô cùng chủ đề, cùng mức độ và cùng hình thức — hãy gộp lại thành một ô",
        });
      }
      seenCells.add(key);
    });

    // Cộng theo xu, vì 0,25 + 0,25 trong dấu phẩy động không cho ra số tròn.
    const cellCents = blueprint.cells.reduce(
      (sum, cell) => sum + Math.round(cell.pointsPerQuestion * 100) * cell.questionCount,
      0,
    );
    if (cellCents !== Math.round(blueprint.totalPoints * 100)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["cells"],
        message: `Các ô cộng lại được ${formatPoints(cellCents / 100)} điểm nhưng đề khai ${formatPoints(blueprint.totalPoints)} điểm`,
      });
    }

    const duration = durationPolicyFor({
      educationLevel: blueprint.educationLevel,
      periodsPerYear: blueprint.periodsPerYear,
    });
    if (blueprint.durationMinutes < duration.minMinutes || blueprint.durationMinutes > duration.maxMinutes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["durationMinutes"],
        message: `Thời gian làm bài phải trong khoảng ${duration.minMinutes}–${duration.maxMinutes} phút`,
      });
    }
  });

export type ExamBlueprintV1 = z.infer<typeof examBlueprintSchema>;
export type ExamBlueprintCell = z.infer<typeof blueprintCellSchema>;
export type ExamBlueprintTopic = z.infer<typeof blueprintTopicSchema>;

export function parseExamBlueprint(input: unknown): ParseResult<ExamBlueprintV1> {
  const parsed = examBlueprintSchema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  return {
    ok: false,
    errors: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(gốc)"}: ${issue.message}`),
  };
}

export interface BlueprintSummary {
  totalQuestions: number;
  totalPoints: number;
  pointsByLevel: Partial<Record<CognitiveLevel, number>>;
  percentByLevel: Partial<Record<CognitiveLevel, number>>;
  /** Trắc nghiệm khách quan: mọi hình thức trừ tự luận. */
  objectivePoints: number;
  essayPoints: number;
}

/** Các con số hiện trên đầu bảng ma trận: tổng câu, tổng điểm, tỉ lệ từng mức. */
export function blueprintSummary(blueprint: ExamBlueprintV1): BlueprintSummary {
  const centsByLevel: Partial<Record<CognitiveLevel, number>> = {};
  let totalQuestions = 0;
  let totalCents = 0;
  let objectiveCents = 0;
  let essayCents = 0;

  for (const cell of blueprint.cells) {
    const cents = Math.round(cell.pointsPerQuestion * 100) * cell.questionCount;
    totalQuestions += cell.questionCount;
    totalCents += cents;
    centsByLevel[cell.cognitiveLevel] = (centsByLevel[cell.cognitiveLevel] ?? 0) + cents;
    if (cell.format === "essay") essayCents += cents;
    else objectiveCents += cents;
  }

  const pointsByLevel: Partial<Record<CognitiveLevel, number>> = {};
  const percentByLevel: Partial<Record<CognitiveLevel, number>> = {};
  for (const [level, cents] of Object.entries(centsByLevel) as [CognitiveLevel, number][]) {
    pointsByLevel[level] = cents / 100;
    percentByLevel[level] = totalCents === 0 ? 0 : Math.round((cents / totalCents) * 100);
  }

  return {
    totalQuestions,
    totalPoints: totalCents / 100,
    pointsByLevel,
    percentByLevel,
    objectivePoints: objectiveCents / 100,
    essayPoints: essayCents / 100,
  };
}

/** Hiển thị điểm kiểu Việt Nam: dấu phẩy thập phân, bỏ số 0 thừa. */
function formatPoints(value: number): string {
  const fixed = value.toFixed(2);
  const trimmed = fixed.includes(".") ? fixed.replace(/0+$/, "").replace(/\.$/, "") : fixed;
  return trimmed.replace(".", ",");
}
