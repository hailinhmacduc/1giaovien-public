import {
  cognitiveLevelsFor,
  durationPolicyFor,
  type AssessmentType,
  type CognitiveLevel,
  type EducationLevelCode,
} from "./assessment-policy.js";
import { parseExamBlueprint, type ExamBlueprintCell, type ExamBlueprintV1 } from "./blueprint.js";
import type { ExamQuestionFormat } from "./question.js";

/**
 * Dựng ma trận "mẫu chuẩn" từ danh sách chủ đề giáo viên đã chọn.
 *
 * Đây là điểm khởi đầu để giáo viên sửa, không phải khuôn bắt buộc — nhưng nó
 * phải LUÔN ra một ma trận hợp lệ, vì màn hình dựng bảng từ kết quả này và một
 * ma trận lệch điểm sẽ chặn giáo viên ngay ở bước sau.
 *
 * Tỉ lệ mức độ:
 * - Trung học 40-30-20-10 — khung quen thuộc của các tổ chuyên môn theo TT 22.
 * - Tiểu học 40-40-20 cho M1-M2-M3. TT 27 KHÔNG ấn định con số này; đây là thông
 *   lệ, nên giáo viên sửa được.
 *
 * Mọi phép chia đều làm trên SỐ XU rồi mới đổi lại, vì ma trận chỉ nhận bội số
 * của 0,25 và cộng dấu phẩy động sẽ trượt.
 */

export interface SuggestBlueprintInput {
  title: string;
  educationLevel: EducationLevelCode;
  assessmentType: AssessmentType;
  periodsPerYear: number;
  topics: readonly { id: string; name: string; lessonPlanVersionIds?: string[] }[];
  /** Mặc định thang 10. */
  totalPoints?: number;
}

/** Tỉ lệ phần trăm điểm theo mức, theo đúng thứ tự `cognitiveLevelsFor`. */
const LEVEL_SHARE: Record<EducationLevelCode, number[]> = {
  primary: [40, 40, 20],
  lower_secondary: [40, 30, 20, 10],
  upper_secondary: [40, 30, 20, 10],
};

/**
 * Mức dễ hỏi bằng trắc nghiệm, mức khó cần bài làm có lời giải. Đây là thói quen
 * ra đề thật: không ai hỏi "vận dụng cao" bằng một câu bốn phương án.
 */
const FORMAT_BY_LEVEL: Record<CognitiveLevel, ExamQuestionFormat> = {
  M1: "multiple_choice",
  M2: "multiple_choice",
  M3: "essay",
  NB: "multiple_choice",
  TH: "multiple_choice",
  VD: "essay",
  VDC: "essay",
};

const CENTS_PER_QUARTER = 25;

/**
 * Riêng tiểu học: Mức 2 hỏi bằng bài làm (đặt tính, giải toán có lời văn), và
 * câu trắc nghiệm 0,5 điểm. Đề lớp 1–5 làm trong một tiết; rải 0,25 điểm/câu
 * thì ra ba bốn chục câu khoanh — không trường tiểu học nào ra đề như vậy.
 */
const PRIMARY_FORMAT_OVERRIDE: Partial<Record<CognitiveLevel, ExamQuestionFormat>> = { M2: "essay" };
const OBJECTIVE_CENTS: Record<EducationLevelCode, number> = {
  primary: 50,
  lower_secondary: CENTS_PER_QUARTER,
  upper_secondary: CENTS_PER_QUARTER,
};

export function suggestBlueprint(input: SuggestBlueprintInput): ExamBlueprintV1 {
  if (input.topics.length === 0) throw new Error("suggest_blueprint_requires_topics");

  const levels = cognitiveLevelsFor(input.educationLevel);
  const shares = LEVEL_SHARE[input.educationLevel];
  const totalCents = Math.round((input.totalPoints ?? 10) * 100);

  const centsByLevel = splitCents(totalCents, shares);
  const cells: ExamBlueprintCell[] = [];

  levels.forEach((level, levelIndex) => {
    const levelCents = centsByLevel[levelIndex] ?? 0;
    if (levelCents <= 0) return;
    const format = (input.educationLevel === "primary" ? PRIMARY_FORMAT_OVERRIDE[level] : undefined)
      ?? FORMAT_BY_LEVEL[level];
    // Điểm mỗi câu trắc nghiệm; lùi về 0,25 nếu điểm của mức không chia hết.
    const objectiveCents = levelCents % OBJECTIVE_CENTS[input.educationLevel] === 0
      ? OBJECTIVE_CENTS[input.educationLevel]
      : CENTS_PER_QUARTER;

    // Mức trắc nghiệm rải đều trên mọi chủ đề; mức tự luận dồn vào ÍT chủ đề
    // thôi, vì một đề 45–90 phút không chứa nổi mỗi chủ đề một bài tự luận.
    const essayTopicCount = Math.max(1, Math.min(input.topics.length, Math.floor(levelCents / 100) || 1));
    const topicsForLevel = format === "essay" ? input.topics.slice(0, essayTopicCount) : input.topics;

    const centsByTopic = splitCents(levelCents, topicsForLevel.map(() => 1), format === "essay" ? CENTS_PER_QUARTER : objectiveCents);

    topicsForLevel.forEach((topic, topicIndex) => {
      const cents = centsByTopic[topicIndex] ?? 0;
      if (cents <= 0) return;
      cells.push(
        format === "essay"
          // Cả ô là MỘT bài tự luận: đó là cách đề thật viết, và nó giữ được số
          // điểm lẻ (ví dụ 2,25) mà chia thành nhiều câu sẽ không giữ nổi.
          ? { topicId: topic.id, cognitiveLevel: level, format, questionCount: 1, pointsPerQuestion: cents / 100 }
          : {
            topicId: topic.id,
            cognitiveLevel: level,
            format,
            questionCount: cents / objectiveCents,
            pointsPerQuestion: objectiveCents / 100,
          },
      );
    });
  });

  const duration = durationPolicyFor({
    educationLevel: input.educationLevel,
    periodsPerYear: input.periodsPerYear,
  });

  const candidate = {
    schemaVersion: "exam-blueprint-v1" as const,
    title: input.title,
    educationLevel: input.educationLevel,
    assessmentType: input.assessmentType,
    durationMinutes: duration.recommendedMinutes,
    periodsPerYear: input.periodsPerYear,
    totalPoints: totalCents / 100,
    topics: input.topics.map((topic) => ({
      id: topic.id,
      name: topic.name,
      lessonPlanVersionIds: topic.lessonPlanVersionIds ?? [],
    })),
    cells,
  };

  // Tự kiểm bằng chính cổng mà màn hình dùng: nếu mẫu chuẩn sinh ra một ma trận
  // không hợp lệ thì đó là lỗi của hàm này, phải nổ ở đây chứ không phải để giáo
  // viên gặp một bảng không lưu được.
  const parsed = parseExamBlueprint(candidate);
  if (!parsed.ok) throw new Error(`suggest_blueprint_invalid: ${parsed.errors.join("; ")}`);
  return parsed.value;
}

/**
 * Chia `totalCents` theo trọng số, làm tròn xuống bội số 25 xu rồi dồn phần dư.
 * Không có bước dồn dư thì tổng luôn hụt và ma trận bị chặn vì lệch thang 10.
 */
function splitCents(totalCents: number, weights: readonly number[], unitCents = CENTS_PER_QUARTER): number[] {
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  if (weightSum <= 0) return weights.map(() => 0);

  const quarters = Math.floor(totalCents / unitCents);
  const raw = weights.map((weight) => (quarters * weight) / weightSum);
  const floored = raw.map((value) => Math.floor(value));
  let remainder = quarters - floored.reduce((sum, value) => sum + value, 0);

  // Dồn dư vào phần có phần thập phân lớn nhất (cách chia Hamilton), để phần dư
  // rơi vào chỗ đáng được làm tròn lên nhất thay vì luôn rơi vào đầu danh sách.
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((left, right) => right.fraction - left.fraction || left.index - right.index);

  for (const entry of order) {
    if (remainder <= 0) break;
    floored[entry.index] = (floored[entry.index] ?? 0) + 1;
    remainder -= 1;
  }

  return floored.map((value) => value * unitCents);
}
