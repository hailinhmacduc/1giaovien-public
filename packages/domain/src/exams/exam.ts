import { assembleFromBank, type CellShortage } from "./assemble.js";
import type { ExamBlueprintV1 } from "./blueprint.js";
import type { CognitiveLevel } from "./assessment-policy.js";
import type { ExamQuestionFormat, ExamQuestionV1 } from "./question.js";
import { buildVariants } from "./variants.js";
import { rescaleGradingSteps } from "./authoring.js";

/**
 * Đề kiểm tra hoàn chỉnh: bản in cho học sinh, hướng dẫn chấm, và bản đặc tả.
 *
 * Ba thứ này sinh cùng một lượt từ cùng một ma trận, nên không thể lệch nhau.
 * Sửa một câu trong đề là cả hướng dẫn chấm lẫn bản đặc tả đổi theo — đó là lý
 * do chúng không phải ba hàm rời rạc.
 */

export const CHOICE_LABELS = ["A", "B", "C", "D", "E", "F"] as const;
const STATEMENT_LABELS = ["a", "b", "c", "d"] as const;

export interface BuildExamInput {
  blueprint: ExamBlueprintV1;
  questions: readonly ExamQuestionV1[];
  seed: string;
  variantCount: number;
  shuffleQuestions: boolean;
  shuffleChoices: boolean;
}

export interface ExamItem {
  /** Số câu in trên đề, đếm liên tục qua cả hai phần. */
  number: number;
  question: ExamQuestionV1;
}

export interface ExamSection {
  kind: "objective" | "essay";
  title: string;
  points: number;
  items: ExamItem[];
}

export interface AnswerKeyEntry {
  number: number;
  questionId: string;
  answer: string;
  explanation: string;
  points: number;
}

export interface ExamVariantOutput {
  code: string;
  sections: ExamSection[];
  answerKey: AnswerKeyEntry[];
}

export interface SpecificationRow {
  topicId: string;
  topicName: string;
  cognitiveLevel: CognitiveLevel;
  format: ExamQuestionFormat;
  /** Số câu trong mã đề gốc (101) ứng với ô ma trận này. */
  questionNumbers: number[];
  points: number;
}

export interface ExamV1 {
  schemaVersion: "exam-v1";
  title: string;
  educationLevel: ExamBlueprintV1["educationLevel"];
  assessmentType: ExamBlueprintV1["assessmentType"];
  durationMinutes: number;
  /** Điểm THỰC của đề sinh ra — có thể thấp hơn ma trận nếu ngân hàng thiếu câu. */
  totalPoints: number;
  variants: ExamVariantOutput[];
  specification: SpecificationRow[];
  shortages: CellShortage[];
}

export function buildExam(input: BuildExamInput): ExamV1 {
  const assembled = assembleFromBank(input.blueprint, input.questions, { seed: input.seed });
  const shortages = assembled.shortages;
  // Ma trận là thứ quyết định điểm. Câu trong ngân hàng mang điểm của lần soạn/đề
  // gốc; dùng nguyên điểm đó thì đủ câu mà tổng vẫn lệch thang 10.
  const selections = assembled.selections.map((selection) => ({
    ...selection,
    questions: selection.questions.map((question) => withCellPoints(question, selection.cell.pointsPerQuestion)),
  }));

  // Giữ nguyên thứ tự ô của ma trận: đề in ra đi đúng mạch nội dung giáo viên đã xếp.
  const drawn = selections.flatMap((selection) => selection.questions);

  const variants = buildVariants(drawn, {
    count: input.variantCount,
    seed: input.seed,
    shuffleQuestions: input.shuffleQuestions,
    shuffleChoices: input.shuffleChoices,
  }).map((variant) => {
    const sections = toSections(variant.questions);
    return { code: variant.code, sections, answerKey: toAnswerKey(sections) };
  });

  const originalVariant = variants[0];
  const numberByQuestionId = new Map(
    (originalVariant?.sections ?? [])
      .flatMap((section) => section.items)
      .map((item) => [item.question.id, item.number] as const),
  );

  const topicNameById = new Map(input.blueprint.topics.map((topic) => [topic.id, topic.name]));
  const specification: SpecificationRow[] = selections.map((selection) => ({
    topicId: selection.cell.topicId,
    topicName: topicNameById.get(selection.cell.topicId) ?? selection.cell.topicId,
    cognitiveLevel: selection.cell.cognitiveLevel,
    format: selection.cell.format,
    questionNumbers: selection.questions
      .map((question) => numberByQuestionId.get(question.id))
      .filter((number): number is number => typeof number === "number")
      .sort((left, right) => left - right),
    points: roundPoints(selection.questions.reduce((sum, question) => sum + question.points, 0)),
  }));

  return {
    schemaVersion: "exam-v1",
    title: input.blueprint.title,
    educationLevel: input.blueprint.educationLevel,
    assessmentType: input.blueprint.assessmentType,
    durationMinutes: input.blueprint.durationMinutes,
    totalPoints: roundPoints(drawn.reduce((sum, question) => sum + question.points, 0)),
    variants,
    specification,
    shortages,
  };
}

/**
 * Đề in ra luôn có hai phần: trắc nghiệm trước, tự luận sau. Phần rỗng thì
 * không in — đề toàn tự luận không nên có dòng "PHẦN I. TRẮC NGHIỆM (0 câu)".
 */
function toSections(questions: readonly ExamQuestionV1[]): ExamSection[] {
  const objective = questions.filter((question) => question.format !== "essay");
  const essay = questions.filter((question) => question.format === "essay");

  const sections: ExamSection[] = [];
  let number = 1;

  if (objective.length > 0) {
    const items = objective.map((question) => ({ number: number++, question }));
    sections.push({
      kind: "objective",
      title: `PHẦN I. TRẮC NGHIỆM (${objective.length} câu — ${formatPoints(sumPoints(objective))} điểm)`,
      points: roundPoints(sumPoints(objective)),
      items,
    });
  }
  if (essay.length > 0) {
    const items = essay.map((question) => ({ number: number++, question }));
    sections.push({
      kind: "essay",
      title: `PHẦN II. TỰ LUẬN (${essay.length} câu — ${formatPoints(sumPoints(essay))} điểm)`,
      points: roundPoints(sumPoints(essay)),
      items,
    });
  }
  return sections;
}

function toAnswerKey(sections: readonly ExamSection[]): AnswerKeyEntry[] {
  return sections.flatMap((section) =>
    section.items.map((item) => ({
      number: item.number,
      questionId: item.question.id,
      answer: answerTextFor(item.question),
      explanation: item.question.explanation,
      points: item.question.points,
    })));
}

/** Đáp án viết đúng cách giáo viên ghi vào hướng dẫn chấm cho từng dạng. */
export function answerTextFor(question: ExamQuestionV1): string {
  switch (question.format) {
    case "multiple_choice":
      return CHOICE_LABELS[question.correctChoiceIndex] ?? String(question.correctChoiceIndex + 1);
    case "true_false_group":
      return question.statements
        .map((statement, index) => `${STATEMENT_LABELS[index] ?? index + 1}) ${statement.isTrue ? "Đúng" : "Sai"}`)
        .join(" · ");
    case "short_answer":
      return question.acceptedAnswers.join(" hoặc ");
    case "essay":
      return question.gradingSteps
        .map((step) => `${step.text} (${formatPoints(step.points)} điểm)`)
        .join("; ");
  }
}

function sumPoints(questions: readonly ExamQuestionV1[]): number {
  return questions.reduce((sum, question) => sum + question.points, 0);
}

/** Cộng điểm qua số xu rồi mới chia lại, tránh 0,25 + 0,25 ra số lẻ vô hạn. */
function roundPoints(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Hiển thị điểm kiểu Việt Nam: dấu phẩy thập phân, bỏ số 0 thừa. */
function formatPoints(value: number): string {
  const fixed = roundPoints(value).toFixed(2);
  const trimmed = fixed.includes(".") ? fixed.replace(/0+$/, "").replace(/\.$/, "") : fixed;
  return trimmed.replace(".", ",");
}

function withCellPoints(question: ExamQuestionV1, points: number): ExamQuestionV1 {
  if (Math.round(question.points * 100) === Math.round(points * 100)) return question;
  if (question.format === "essay") {
    return { ...question, points, gradingSteps: rescaleGradingSteps(question.gradingSteps, points) };
  }
  return { ...question, points };
}
