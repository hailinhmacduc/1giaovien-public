import type { ExamExtraction } from "@soanday/ai-contracts";
import { cognitiveLevelsFor, type CognitiveLevel, type EducationLevelCode } from "./assessment-policy.js";
import type { ExamBlueprintV1 } from "./blueprint.js";
import type { ExamQuestionFormat } from "./question.js";

/**
 * AI soạn câu hỏi từ giáo án để đưa vào ngân hàng.
 *
 * Câu AI soạn đi qua ĐÚNG MỘT cổng với câu bóc từ đề tải lên (`toBankQuestions`)
 * — ngân hàng chỉ có một, không có đường vào tắt.
 *
 * Hai quy tắc làm nên chỗ khác với việc bóc đề:
 *
 * 1. Chủ đề KHÔNG để AI tự đặt mà ép bằng tên bài. Ma trận bốc câu bằng cách so
 *    khớp tên chủ đề; để AI đặt "Đại số" trong khi ma trận ghi "Bài 3. Hằng đẳng
 *    thức đáng nhớ" thì mọi ô báo thiếu dù câu nằm sẵn trong ngân hàng.
 * 2. Soạn THEO ô ma trận: xin đúng số câu, đúng mức độ, đúng số điểm ô cần. Nhờ
 *    vậy "Tạo đề nhanh" lấp đủ ma trận ngay lượt đầu thay vì ra đề hụt điểm.
 */

export interface AuthoringCell {
  cognitiveLevel: CognitiveLevel;
  format: ExamQuestionFormat;
  count: number;
  pointsPerQuestion: number;
}

const CENTS_PER_QUARTER = 25;

/** Những câu một chủ đề cần để lấp đủ các ô của nó trong ma trận. */
export function authoringSpecForTopic(blueprint: ExamBlueprintV1, topicId: string): AuthoringCell[] {
  return blueprint.cells
    .filter((cell) => cell.topicId === topicId)
    .map((cell) => ({
      cognitiveLevel: cell.cognitiveLevel,
      format: cell.format,
      count: cell.questionCount,
      pointsPerQuestion: cell.pointsPerQuestion,
    }));
}

/**
 * Bộ câu mặc định khi giáo viên chỉ muốn làm giàu ngân hàng, chưa có ma trận:
 * đủ mọi mức của khung cấp học, để sau này lập ma trận nào cũng có câu mà bốc.
 */
export function defaultAuthoringSpec(educationLevel: EducationLevelCode): AuthoringCell[] {
  const levels = cognitiveLevelsFor(educationLevel);
  const hardest = levels[levels.length - 1];
  return levels.map((level, index) => {
    // Hai mức dễ nhất hỏi bằng trắc nghiệm, các mức sau cần bài làm có lời giải.
    const objective = index < 2;
    return {
      cognitiveLevel: level,
      format: objective ? "multiple_choice" : "essay",
      count: objective ? 4 : level === hardest ? 1 : 2,
      pointsPerQuestion: objective ? 0.25 : level === hardest ? 1 : 1.5,
    };
  });
}

/**
 * Chia lại điểm các bước chấm cho khớp đúng số điểm của ô ma trận.
 *
 * Model thường cộng lệch vài phần tư điểm, và cổng domain chặn thẳng câu tự luận
 * có thang chấm không khớp điểm. Chia lại theo tỉ lệ các bước model đưa ra — giữ
 * ý đồ "bước nào nặng hơn" — rồi làm tròn về bội số 0,25 và dồn dư. Mỗi bước tối
 * thiểu 0,25; điểm quá nhỏ để chia thì bỏ bớt các bước cuối.
 */
export function rescaleGradingSteps(
  steps: readonly { text: string; points: number }[],
  targetPoints: number,
): { text: string; points: number }[] {
  const quarters = Math.max(1, Math.round((targetPoints * 100) / CENTS_PER_QUARTER));
  const kept = steps.slice(0, Math.max(1, Math.min(steps.length, quarters)));
  if (kept.length === 0) return [];

  // Mỗi bước giữ sẵn một phần tư, phần còn lại chia theo tỉ lệ.
  const spare = quarters - kept.length;
  const weights = kept.map((step) => Math.max(step.points, 0.0001));
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const raw = weights.map((weight) => (spare * weight) / weightSum);
  const floored = raw.map((value) => Math.floor(value));
  let remainder = spare - floored.reduce((sum, value) => sum + value, 0);

  // Dồn dư kiểu Hamilton: phần dư rơi vào bước đáng được làm tròn lên nhất.
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((left, right) => right.fraction - left.fraction || left.index - right.index);
  for (const entry of order) {
    if (remainder <= 0) break;
    floored[entry.index] = (floored[entry.index] ?? 0) + 1;
    remainder -= 1;
  }

  return kept.map((step, index) => ({
    text: step.text,
    points: (((floored[index] ?? 0) + 1) * CENTS_PER_QUARTER) / 100,
  }));
}

/**
 * Ép kết quả AI soạn về đúng khuôn trước khi đưa qua cổng ngân hàng: chủ đề là
 * tên bài, điểm là điểm của ô ma trận, thang chấm tự luận khớp điểm.
 *
 * Làm bằng code chứ không chỉ dặn trong prompt — prompt thì model có thể bỏ qua.
 */
export function normalizeAuthoredExtraction(
  extraction: ExamExtraction,
  options: { topic: string; spec: readonly AuthoringCell[] },
): ExamExtraction {
  const pointsFor = new Map(options.spec.map((cell) => [`${cell.cognitiveLevel}|${cell.format}`, cell.pointsPerQuestion]));

  return {
    questions: extraction.questions.map((question) => {
      const target = pointsFor.get(`${question.cognitiveLevel}|${question.format}`) ?? question.points;
      const base = { ...question, topic: options.topic, topicConfidence: "high" as const, points: target };
      if (question.format === "essay" && question.gradingSteps) {
        return { ...base, gradingSteps: rescaleGradingSteps(question.gradingSteps, target) };
      }
      return base;
    }),
  };
}
