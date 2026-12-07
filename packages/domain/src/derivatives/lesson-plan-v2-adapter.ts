import type { LessonPlanV1, LessonPlanV2 } from "@soanday/ai-contracts";

/**
 * Adapts a `lesson-plan-v2` (Công văn 5512 / KHBD structure: named objective
 * groups + four-phase activities with `organization` chuyển giao/thực hiện/
 * báo cáo/kết luận) into the `lesson-plan-v1` shape that the derivative
 * pipeline (`deriveSlideDeck`/`deriveQuiz`/`deriveWorksheet`) consumes. The
 * result is a valid `LessonPlanV1` (min(1) constraints satisfied via
 * fallbacks), so the existing v1 derivation runs unchanged for v2 lessons.
 */
export function adaptLessonPlanV2ToV1(v2: LessonPlanV2): LessonPlanV1 {
  const objectives: LessonPlanV1["objectives"] = [];
  v2.objectives.knowledge.forEach((text, i) =>
    objectives.push({ id: `obj-kn-${i}`, category: "knowledge_skill", text, sourceRefs: [] }),
  );
  v2.objectives.competencies.general.forEach((item, i) =>
    objectives.push({ id: `obj-cg-${i}`, category: "competency", text: `${item.name}: ${item.text}`, sourceRefs: [] }),
  );
  v2.objectives.competencies.specific.forEach((item, i) =>
    objectives.push({ id: `obj-cs-${i}`, category: "competency", text: `${item.name}: ${item.text}`, sourceRefs: [] }),
  );
  v2.objectives.qualities.forEach((item, i) =>
    objectives.push({ id: `obj-ql-${i}`, category: "quality", text: `${item.name}: ${item.text}`, sourceRefs: [] }),
  );

  const activities: LessonPlanV1["activities"] = v2.activities.map((activity) => {
    const teacherActions = [...activity.organization.transfer, ...activity.organization.conclude];
    const studentActions = [...activity.organization.perform, ...activity.organization.report];
    return {
      id: activity.id,
      title: activity.title,
      durationMinutes: activity.durationMinutes,
      objectiveIds: [],
      teacherActions: teacherActions.length > 0 ? teacherActions : ["Giáo viên tổ chức và hướng dẫn hoạt động."],
      studentActions: studentActions.length > 0 ? studentActions : ["Học sinh thực hiện nhiệm vụ học tập."],
      expectedProducts: activity.product.length > 0 ? activity.product : ["Sản phẩm học tập của học sinh."],
      assessment: { method: [], evidence: activity.product },
      resources: activity.content,
      sourceRefs: activity.sourceRefs,
      locked: false,
    };
  });

  const metadata: LessonPlanV1["metadata"] = {
    title: v2.metadata.title,
    grade: v2.metadata.grade,
    subject: v2.metadata.subject,
    durationMinutes: v2.metadata.durationMinutes,
    ...(v2.metadata.educationLevel !== undefined ? { educationLevel: v2.metadata.educationLevel } : {}),
    ...(v2.metadata.textbookLabel !== undefined ? { textbookLabel: v2.metadata.textbookLabel } : {}),
  };

  return {
    schemaVersion: "lesson-plan-v1",
    metadata,
    objectives,
    preparation: { teacher: v2.materials.teacher, students: v2.materials.students },
    activities,
    assessment: { duringLesson: v2.activities.flatMap((activity) => activity.product).slice(0, 5), afterLesson: [] },
    citations: v2.citations,
    assumptions: v2.assumptions,
  };
}
