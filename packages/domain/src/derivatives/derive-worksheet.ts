import type { LessonPlanV1 } from "@soanday/ai-contracts";
import { parseWorksheetV1, type WorksheetDerivativeConfig, type WorksheetV1 } from "./contracts.js";
import { formatSourceContext, sourceDocumentIds, type DerivativeSourceContext } from "./source-context.js";

export function deriveWorksheet(
  plan: LessonPlanV1,
  sourceLessonPlanVersionId: string,
  config?: WorksheetDerivativeConfig,
  sourceContext?: readonly DerivativeSourceContext[],
): WorksheetV1 {
  if (plan.objectives.length === 0) throw new Error("invalid_worksheet_quality: missing lesson objectives");
  const sourceLabel = formatSourceContext(sourceContext);
  const sourceIds = sourceDocumentIds(sourceContext);
  const sourceObjectiveIds = new Set(plan.objectives.map((objective) => objective.id));
  const activitySections = plan.activities.map((activity, activityIndex) => {
    const validActivityObjectiveIds = activity.objectiveIds.filter((objectiveId) => sourceObjectiveIds.has(objectiveId));
    const activityObjectiveIds = validActivityObjectiveIds.length > 0
      ? validActivityObjectiveIds
      : [plan.objectives[activityIndex % plan.objectives.length]!.id];
    const products = activity.expectedProducts.length > 0
      ? activity.expectedProducts
      : [`Nội dung em rút ra từ hoạt động “${activity.title}”`];
    return {
      id: `section-${activity.id}`,
      title: `${activityIndex + 1}. ${activity.title}`,
      tasks: products.map((product, productIndex) => ({
        id: `task-${activity.id}-${productIndex + 1}`,
        prompt: promptForDifficulty(product, config?.difficulty),
        answer: product,
        objectiveIds: activityObjectiveIds,
      })),
    };
  });
  const objectiveSections = plan.objectives.map((objective, objectiveIndex) => ({
    id: `section-objective-${objective.id}`,
    title: `${objectiveIndex + 1}. ${objective.text}`,
    tasks: [{ id: `task-objective-${objective.id}`, prompt: promptForDifficulty(objective.text, config?.difficulty), answer: objective.text, objectiveIds: [objective.id] }],
  }));
  const groupedSections = config?.grouping === "by_objective" ? objectiveSections : activitySections;
  const oneSection = {
    id: "section-all",
    title: "Nhiệm vụ học tập",
    tasks: groupedSections.flatMap((section) => section.tasks),
  };
  const sections = (config?.grouping === "single_section" ? [oneSection] : groupedSections)
    .slice(0, config?.sectionCount ?? 4);
  let remainingTasks = config?.taskCount ?? 12;
  const cappedSections = sections.map((section) => {
    const tasks = section.tasks.slice(0, Math.max(0, remainingTasks));
    remainingTasks -= tasks.length;
    return { ...section, tasks };
  }).filter((section) => section.tasks.length > 0);
  const safeSections = cappedSections.length > 0 ? cappedSections : [{
    id: "section-1",
    title: "Nhiệm vụ học tập",
    tasks: [{ id: "task-1", prompt: promptForDifficulty(`Điều em ghi nhớ về ${plan.metadata.title}`, config?.difficulty), answer: plan.objectives[0]!.text, objectiveIds: [plan.objectives[0]!.id] }],
  }];
  const worksheet: WorksheetV1 = {
    schemaVersion: "worksheet-v1",
    sourceLessonPlanVersionId,
    ...(sourceIds.length > 0 ? { sourceDocumentIds: sourceIds } : {}),
    title: `Phiếu bài tập — ${plan.metadata.title}`,
    instructions: [
      "Đọc kỹ yêu cầu và trình bày câu trả lời rõ ràng.",
      "Có thể trao đổi với bạn khi được giáo viên yêu cầu.",
      ...(sourceLabel ? [`Đối chiếu học liệu trước khi trả lời: ${sourceLabel}.`] : []),
    ],
    sections: safeSections.map((section) => ({ id: section.id, title: section.title, tasks: section.tasks.map(({ id, prompt, objectiveIds }) => ({ id, prompt, objectiveIds })) })),
    answerKey: safeSections.flatMap((section) => section.tasks.map((task) => ({
      taskId: task.id,
      answer: task.answer,
    }))),
  };
  const parsed = parseWorksheetV1(worksheet);
  if (!parsed.ok) throw new Error(`invalid_worksheet_quality: ${parsed.errors.join("; ")}`);
  return worksheet;
}

function promptForDifficulty(answer: string, difficulty: WorksheetDerivativeConfig["difficulty"] | undefined): string {
  if (difficulty === "basic") return `Nêu nội dung phù hợp: ${answer}.`;
  if (difficulty === "advanced") return `Phân tích và trình bày câu trả lời có căn cứ: ${answer}.`;
  if (difficulty === "mixed") return `Hoàn thành rồi giải thích lựa chọn của em: ${answer}.`;
  return `Hoàn thành nhiệm vụ sau: ${answer}.`;
}
