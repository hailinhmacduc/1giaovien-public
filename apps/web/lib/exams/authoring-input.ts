import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authoringSpecForTopic, type AuthoringCell, type ExamBlueprintV1 } from "@soanday/domain";
import { blueprintDraftSchema } from "./blueprint-input.js";

/**
 * Yêu cầu "AI soạn câu hỏi từ kho giáo án".
 *
 * Hai đường, chung một endpoint vì chung phần kiểm quyền, hạn mức và xếp hàng:
 * - `bank`: giáo viên chỉ muốn làm giàu ngân hàng từ vài bài → bộ câu mặc định.
 * - `blueprint`: "Tạo đề nhanh" → soạn ĐÚNG những ô ma trận đã lưu cần.
 */

/** Mỗi bài là một lượt gọi AI; chặn ở mức một lần bấm không đốt quá nhiều. */
export const MAX_AUTHORING_LESSONS = 10;

const uuid = z.string().uuid();

export const authoringRequestSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("bank"),
    lessonPlanVersionIds: z
      .array(uuid)
      .min(1)
      .max(MAX_AUTHORING_LESSONS)
      .transform((ids) => [...new Set(ids)]),
  }).strict(),
  z.object({
    mode: z.literal("blueprint"),
    blueprintId: uuid,
    /**
     * Có thì sinh đề ngay khi mọi lượt soạn xong — ở worker, không ở trình duyệt,
     * nên giáo viên đóng tab giữa chừng vẫn nhận được đề.
     */
    generate: z.object({ variantCount: z.number().int().min(1).max(8).default(1) }).strict().optional(),
  }).strict(),
  /**
   * "Tạo đề" một lần bấm: ma trận nháp đi CÙNG yêu cầu, để máy chủ kiểm gói cước
   * trước rồi mới lưu ma trận — không để lại ma trận mồ côi khi gói không cho.
   */
  z.object({
    mode: z.literal("quick"),
    draft: blueprintDraftSchema.refine(
      (draft) => draft.topics.every((topic) => topic.lessonPlanVersionIds.length > 0),
      { message: "Mỗi chủ đề phải gắn một giáo án", path: ["topics"] },
    ),
    variantCount: z.number().int().min(1).max(8).default(1),
  }).strict(),
]);

export type AuthoringRequest = z.infer<typeof authoringRequestSchema>;

export function parseAuthoringRequest(
  input: unknown,
): { ok: true; value: AuthoringRequest } | { ok: false; errors: string[] } {
  const parsed = authoringRequestSchema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(gốc)"}: ${issue.message}`) };
}

/**
 * Xin dư khoảng một phần tư (tối thiểu 1 câu) so với số ô cần.
 *
 * Cổng domain loại câu hỏng và ngân hàng bỏ câu trùng; xin vừa khít thì chỉ một
 * câu bị loại là đề đã thiếu. Câu dư không phí: nó nằm lại trong ngân hàng cho
 * lần bốc đề sau.
 */
export function withSpareQuestions(spec: readonly AuthoringCell[]): AuthoringCell[] {
  return spec.map((cell) => ({ ...cell, count: cell.count + Math.max(1, Math.ceil(cell.count / 4)) }));
}

export interface AuthoringJobPlan {
  lessonPlanVersionId: string;
  topic: string;
  spec: AuthoringCell[];
}

/**
 * Một job cho mỗi chủ đề có giáo án. Tên chủ đề của câu = tên chủ đề ma trận,
 * vì bước bốc đề so khớp đúng tên đó. Chủ đề gắn nhiều giáo án thì đưa bài đầu
 * tiên — "Tạo đề nhanh" luôn dựng mỗi bài một chủ đề.
 */
export function authoringJobsForBlueprint(blueprint: ExamBlueprintV1): AuthoringJobPlan[] {
  return blueprint.topics.flatMap((topic) => {
    const lessonPlanVersionId = topic.lessonPlanVersionIds[0];
    const spec = authoringSpecForTopic(blueprint, topic.id);
    if (!lessonPlanVersionId || spec.length === 0) return [];
    return [{ lessonPlanVersionId, topic: topic.name, spec: withSpareQuestions(spec) }];
  });
}

/** Gạch ngang, vì BullMQ cấm ":" trong custom id. Mỗi lần bấm là một lượt mới. */
export function examAuthorJobId(): string {
  return `exam-author-${randomUUID()}`;
}

const WORKER_ERROR_CODE = /^([a-z]+(?:_[a-z]+)+):/u;

/**
 * Worker ghi lỗi dạng `mã_lỗi: mô tả`. Chỉ nhận mã có dấu gạch dưới — thông điệp
 * thô của nhà cung cấp AI ("fetch failed: …") không bao giờ được coi là mã.
 */
export function authoringFailureCode(failedReason: string | undefined): string {
  return failedReason?.match(WORKER_ERROR_CODE)?.[1] ?? "authoring_failed";
}
