import type { ExamExtraction, ExtractedExamQuestion } from "@soanday/ai-contracts";
import { comparableText, parseExamQuestion, type ExamQuestionV1 } from "./question.js";

/**
 * Cầu nối giữa kết quả AI bóc đề và ngân hàng câu hỏi.
 *
 * Model đã qua một cổng schema ở `@soanday/ai-contracts`, nhưng cổng đó cố tình
 * lỏng (object phẳng, trường theo dạng là optional) vì model sinh union kém.
 * Ở đây mới là cổng thật: từng câu phải qua `parseExamQuestion` của domain mới
 * được vào ngân hàng. Câu nào hỏng thì BỊ LOẠI kèm lý do, không bao giờ ghi đại
 * một câu nửa vời rồi để giáo viên phát hiện lúc in đề.
 */

export interface BankQuestionCandidate {
  question: ExamQuestionV1;
  /** comparableText(prompt) — khớp cột dedupe_key của bảng exam_questions. */
  dedupeKey: string;
  needsReview: boolean;
}

export interface RejectedExtraction {
  /** Vị trí trong mảng model trả về, để lần lại được câu nào hỏng. */
  index: number;
  prompt: string;
  errors: string[];
}

export interface BankIntakeResult {
  accepted: BankQuestionCandidate[];
  rejected: RejectedExtraction[];
  /** Số câu bị bỏ vì trùng nội dung với một câu khác trong cùng lần bóc. */
  duplicateCount: number;
}

export interface BankIntakeContext {
  /** Nguồn là đề tải lên. Giữ để lời gọi cũ của job bóc đề chạy nguyên như trước. */
  examPaperId?: string;
  /**
   * Nguồn tường minh — dùng cho câu AI soạn từ giáo án. Có thì thắng `examPaperId`.
   * Ngân hàng chỉ có MỘT cổng; khác nhau ở đây chỉ là nhãn nguồn ghi vào câu.
   */
  provenance?: { kind: "extracted" | "ai_authored"; examPaperId?: string; lessonPlanVersionId?: string };
  /** Cho phép worker bơm uuid thật; mặc định đánh số theo thứ tự câu. */
  idFor?: (index: number) => string;
}

export function toBankQuestions(
  extraction: ExamExtraction,
  context: BankIntakeContext,
): BankIntakeResult {
  const accepted: BankQuestionCandidate[] = [];
  const rejected: RejectedExtraction[] = [];
  const seenWordings = new Set<string>();
  let duplicateCount = 0;

  extraction.questions.forEach((extracted, index) => {
    const dedupeKey = comparableText(extracted.prompt);
    if (seenWordings.has(dedupeKey)) {
      duplicateCount += 1;
      return;
    }

    const candidate = toDomainShape(extracted, index, context);
    const parsed = parseExamQuestion(candidate);
    if (!parsed.ok) {
      rejected.push({ index, prompt: extracted.prompt, errors: parsed.errors });
      return;
    }

    seenWordings.add(dedupeKey);
    accepted.push({
      question: parsed.value,
      dedupeKey,
      // Mọi câu bóc ra đều phải qua mắt giáo viên. Bóc được không có nghĩa là
      // bóc đúng: text extract làm rụng công thức, và nhãn chủ đề là AI đoán.
      needsReview: true,
    });
  });

  return { accepted, rejected, duplicateCount };
}

/**
 * Cắt số thứ tự và số điểm mà đề gốc in ngay trong câu hỏi.
 *
 * Model bóc đề được dặn "giữ nguyên văn", nên nó giữ luôn cả `Câu 1.` và
 * `(2,0 điểm)`. Đề mới tự đánh số và tự in điểm, nên để nguyên thì bản phát cho
 * học sinh ra `"Câu 5. Câu 1. Khai triển…"` — lỗi nhìn thấy ngay trên giấy.
 *
 * Cắt bằng CODE chứ không chỉ dặn thêm trong prompt: prompt thì model có thể bỏ
 * qua, còn đây thì không.
 *
 * Chỉ cắt khi sau `Câu`/`Bài` có SỐ. Một câu hỏi mở đầu bằng "Câu nào sau đây…"
 * là nội dung thật, cắt đi là làm hỏng đề.
 */
const LEADING_LABEL = /^(?:câu|bài)\s+\d+\s*[.):–-]?\s*/iu;
const LEADING_POINTS = /^\(\s*\d+(?:[.,]\d+)?\s*(?:điểm|đ)\s*\)\s*/iu;

export function stripQuestionLabel(prompt: string): string {
  const text = prompt.trim();
  const withoutLabel = text.replace(LEADING_LABEL, "");
  // Chỉ bỏ phần điểm khi nó đi NGAY SAU nhãn vừa cắt. Một câu mở đầu bằng
  // "(2,0 điểm)" mà không có nhãn thì để nguyên — có thể là dụng ý của đề.
  const cleaned = withoutLabel === text ? text : withoutLabel.replace(LEADING_POINTS, "");
  // Cắt sạch thành chuỗi rỗng nghĩa là mẫu khớp nhầm; thà giữ nguyên văn.
  return cleaned.trim() || text;
}

function toDomainShape(
  extracted: ExtractedExamQuestion,
  index: number,
  context: BankIntakeContext,
): Record<string, unknown> {
  const base = {
    id: context.idFor?.(index) ?? `extracted-${index + 1}`,
    topic: extracted.topic,
    cognitiveLevel: extracted.cognitiveLevel,
    points: extracted.points,
    prompt: stripQuestionLabel(extracted.prompt),
    explanation: extracted.explanation,
    provenance: {
      ...(context.provenance ?? { kind: "extracted" as const, examPaperId: context.examPaperId }),
      // Số trang chỉ có nghĩa với đề tải lên; câu AI soạn không có trang nào để lần lại.
      ...(extracted.sourcePage === undefined || context.provenance?.kind === "ai_authored"
        ? {}
        : { page: extracted.sourcePage }),
    },
  };

  switch (extracted.format) {
    case "multiple_choice":
      return {
        ...base,
        format: "multiple_choice",
        choices: extracted.choices,
        correctChoiceIndex: extracted.correctChoiceIndex,
      };
    case "true_false_group":
      return { ...base, format: "true_false_group", statements: extracted.statements };
    case "short_answer":
      return { ...base, format: "short_answer", acceptedAnswers: extracted.acceptedAnswers };
    case "essay":
      return { ...base, format: "essay", gradingSteps: extracted.gradingSteps };
  }
}
