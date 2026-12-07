import type { LessonPlanV1 } from "@soanday/ai-contracts";
import { parseQuizV1, type DerivativeDifficultyDistribution, type QuizDerivativeConfig, type QuizV1 } from "./contracts.js";
import { formatSourceContext, sourceDocumentIds, type DerivativeSourceContext } from "./source-context.js";

export function deriveQuiz(
  plan: LessonPlanV1,
  sourceLessonPlanVersionId: string,
  config?: QuizDerivativeConfig,
  sourceContext?: readonly DerivativeSourceContext[],
): QuizV1 {
  const objectives = plan.objectives;
  if (objectives.length === 0) throw new Error("invalid_quiz_quality: missing lesson objectives");
  const count = config?.questionCount ?? Math.max(1, plan.objectives.length);
  const kinds = config?.questionTypes ?? ["short_answer"];
  const distribution = config?.difficultyDistribution;
  const sourceLabel = formatSourceContext(sourceContext);
  const sourceIds = sourceDocumentIds(sourceContext);
  const questions = Array.from({ length: count }, (_, index) => {
    const assignedObjectives = objectives.filter((_, objectiveIndex) => objectiveIndex % count === index);
    if (assignedObjectives.length === 0) assignedObjectives.push(objectives[index % objectives.length]!);
    const objective = assignedObjectives[0]!;
    const objectiveText = assignedObjectives.map((item) => item.text).join("; ");
    const answers = assignedObjectives.map((item) => {
      const relatedActivity = plan.activities.find((activity) => activity.objectiveIds.includes(item.id));
      return relatedActivity?.expectedProducts[0] ?? item.text;
    });
    const answer = [...new Set(answers)].join("; ");
    const kind = kinds[index % kinds.length]!;
    const choices = kind === "multiple_choice"
      ? uniqueChoices(answer, objectiveText, index)
      : undefined;
    const correctAnswer = kind === "true_false" ? "Đúng" : answer;
    return {
      id: `question-${index + 1}`,
      kind,
      prompt: `${kind === "true_false"
        ? `Nhận định ${index + 1} — Đúng hay sai: ${objectiveText}.`
        : kind === "multiple_choice"
          ? `Câu hỏi ${index + 1} — Chọn phương án thể hiện đúng yêu cầu: ${objectiveText}.`
          : `Câu hỏi ${index + 1} — Em hãy nêu kết quả hoặc điều cần đạt liên quan đến: ${objectiveText}.`}${index === 0 && sourceLabel ? ` ${sourceLabel}.` : ""}`,
      ...(choices ? { choices } : {}),
      correctAnswer,
      explanation: `Đáp án "${correctAnswer}" phù hợp vì câu hỏi đánh giá mục tiêu: ${objectiveText}.`,
      difficulty: distribution ? difficultyForIndex(index, count, distribution) : difficultyForCategory(objective.category),
      objectiveIds: assignedObjectives.map((item) => item.id),
    };
  });
  const quiz: QuizV1 = {
    schemaVersion: "quiz-v1",
    sourceLessonPlanVersionId,
    ...(sourceIds.length > 0 ? { sourceDocumentIds: sourceIds } : {}),
    title: `Đề kiểm tra — ${plan.metadata.title}`,
    questions,
  };
  assertQuizQuality(plan, quiz);
  return quiz;
}

function difficultyForIndex(index: number, total: number, distribution: DerivativeDifficultyDistribution): QuizV1["questions"][number]["difficulty"] {
  const percentile = ((index + 0.5) / total) * 100;
  if (percentile <= distribution.remember) return "Nhận biết";
  if (percentile <= distribution.remember + distribution.understand) return "Thông hiểu";
  if (percentile <= distribution.remember + distribution.understand + distribution.apply) return "Vận dụng";
  return "Vận dụng cao";
}

function difficultyForCategory(category: LessonPlanV1["objectives"][number]["category"]): "Nhận biết" | "Thông hiểu" | "Vận dụng" | "Vận dụng cao" {
  if (category === "knowledge_skill") return "Nhận biết";
  if (category === "competency") return "Vận dụng";
  if (category === "digital_competency") return "Vận dụng cao";
  return "Thông hiểu";
}

function uniqueChoices(answer: string, objectiveText: string, index: number): string[] {
  const candidates = [
    answer,
    `Chỉ nhắc lại tên bài, chưa đáp ứng yêu cầu ${index + 1}`,
    `Bỏ qua nội dung ${objectiveText}`,
    `Không đưa ra sản phẩm học tập cho yêu cầu ${index + 1}`,
  ];
  const seen = new Set<string>();
  return candidates.filter((choice) => {
    const key = choice.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("vi-VN");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function assertQuizQuality(plan: LessonPlanV1, quiz: QuizV1): void {
  const parsed = parseQuizV1(quiz);
  if (!parsed.ok) throw new Error(`invalid_quiz_quality: ${parsed.errors.join("; ")}`);
  const covered = new Set(quiz.questions.flatMap((question) => question.objectiveIds));
  const missing = plan.objectives.filter((objective) => !covered.has(objective.id)).map((objective) => objective.id);
  if (missing.length > 0) throw new Error(`invalid_quiz_quality: missing objective coverage ${missing.join(",")}`);
}
