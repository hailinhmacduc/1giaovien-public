import type { LessonPlanV1, LessonPlanV2 } from "@soanday/ai-contracts";
import type { QualityIssue, QualityResult } from "./types.js";
import { containsInternalJargon } from "./teacher-text.js";

const WEIGHTS = { TIME_SUM: 15, ACTIVITY_FIELDS: 15, SOURCE_CITATION_EXISTS: 10 } as const;

/**
 * v2 weights. The three structural rules inherited from v1 are deliberately a
 * minority of the score: they were the ONLY rules for a long time, and because
 * a schema-valid plan passes all three by construction, every lesson in
 * production scored 100/100 — including the hollow "bản dự phòng" shells whose
 * every activity read "Khai thác nội dung trọng tâm trong SGK đã chọn (T1)".
 * A score that cannot go down is worse than no score: it told teachers an
 * unusable plan was perfect. The substance rules below carry the weight so the
 * number actually discriminates.
 */
const WEIGHTS_V2 = {
  TIME_SUM: 10,
  ACTIVITY_FIELDS: 12,
  SOURCE_CITATION_EXISTS: 8,
  OBJECTIVE_SPECIFICITY: 18,
  CONTENT_SUBSTANCE: 27,
  WORKED_EXAMPLE: 15,
  NO_INTERNAL_JARGON: 10,
} as const;

const TRANSITION_TOLERANCE = 5; // minutes

/**
 * TIME_SUM: sum of activity durations should match the lesson's declared
 * duration (within a small transition tolerance). Identical field shape in
 * both `LessonPlanV1` and `LessonPlanV2`, so this is shared between them.
 */
function checkTimeSum(
  activities: { durationMinutes: number }[],
  lessonDurationMinutes: number,
  issues: QualityIssue[],
  breakdown: Record<string, number>,
  weight: number = WEIGHTS.TIME_SUM
): void {
  const sum = activities.reduce((n, a) => n + a.durationMinutes, 0);
  const timeOk = Math.abs(sum - lessonDurationMinutes) <= TRANSITION_TOLERANCE;
  breakdown.TIME_SUM = timeOk ? weight : 0;
  if (!timeOk) {
    issues.push({
      ruleKey: "TIME_SUM", severity: "warning", targetPath: "/activities",
      messageVi: `Tổng thời lượng hoạt động (${sum}p) lệch thời lượng bài (${lessonDurationMinutes}p).`,
      rationaleVi: "Tổng thời lượng các hoạt động nên khớp thời lượng tiết dạy.",
      suggestedAction: "adjust_activity_durations",
    });
  }
}

/**
 * SOURCE_CITATION_EXISTS: every citation must point at a source that's
 * actually in context. Same `citations[].sourceId` shape in both versions.
 */
function checkSourceCitations(
  citations: { sourceId: string }[],
  knownSourceIds: string[],
  issues: QualityIssue[],
  breakdown: Record<string, number>,
  weight: number = WEIGHTS.SOURCE_CITATION_EXISTS
): void {
  const known = new Set(knownSourceIds);
  let citeOk = true;
  citations.forEach((c, i) => {
    if (!known.has(c.sourceId)) {
      citeOk = false;
      issues.push({
        ruleKey: "SOURCE_CITATION_EXISTS", severity: "error", targetPath: `/citations/${i}`,
        messageVi: `Trích dẫn trỏ tới nguồn không tồn tại (${c.sourceId}).`,
        rationaleVi: "Mọi trích dẫn phải trỏ tới nguồn có thật trong ngữ cảnh.",
      });
    }
  });
  breakdown.SOURCE_CITATION_EXISTS = citeOk ? weight : 0;
}

function finalizeScore(breakdown: Record<string, number>): number {
  const maxScore = WEIGHTS.TIME_SUM + WEIGHTS.ACTIVITY_FIELDS + WEIGHTS.SOURCE_CITATION_EXISTS;
  const earned =
    (breakdown.TIME_SUM ?? 0) + (breakdown.ACTIVITY_FIELDS ?? 0) + (breakdown.SOURCE_CITATION_EXISTS ?? 0);
  return Math.round((earned / maxScore) * 100);
}

export function runDeterministicQuality(plan: LessonPlanV1, knownSourceIds: string[]): QualityResult {
  const issues: QualityIssue[] = [];
  const breakdown: Record<string, number> = {};

  checkTimeSum(plan.activities, plan.metadata.durationMinutes, issues, breakdown);

  // ACTIVITY_FIELDS (v1): teacher/student actions, expected products, and
  // assessment method/evidence must all be present.
  let fieldOk = true;
  plan.activities.forEach((a, i) => {
    const missing = a.teacherActions.length === 0 || a.studentActions.length === 0
      || a.expectedProducts.length === 0 || a.assessment.method.length === 0 || a.assessment.evidence.length === 0;
    if (missing) {
      fieldOk = false;
      issues.push({
        ruleKey: "ACTIVITY_FIELDS", severity: "error", targetPath: `/activities/${i}`,
        messageVi: `Hoạt động "${a.title}" thiếu trường bắt buộc.`,
        rationaleVi: "Mỗi hoạt động cần đủ hoạt động GV/HS, sản phẩm và đánh giá.",
        suggestedAction: "complete_activity_fields",
      });
    }
  });
  breakdown.ACTIVITY_FIELDS = fieldOk ? WEIGHTS.ACTIVITY_FIELDS : 0;

  checkSourceCitations(plan.citations, knownSourceIds, issues, breakdown);

  return { score: finalizeScore(breakdown), breakdown, issues };
}

/**
 * `lesson-plan-v2` (Công văn 5512) has no top-level `assessment` block, and
 * its activities carry `objective/content/product/organization` (mục tiêu /
 * nội dung / sản phẩm / tổ chức thực hiện) instead of
 * `teacherActions/studentActions/expectedProducts/assessment`. TIME_SUM and
 * SOURCE_CITATION_EXISTS map onto v2 unchanged (shared helpers above);
 * ACTIVITY_FIELDS is re-expressed against the v2 four-part organization
 * (chuyển giao / thực hiện / báo cáo / kết luận) as the closest v2 analogue
 * of "every activity has its required fields".
 */
export function runDeterministicQualityV2(plan: LessonPlanV2, knownSourceIds: string[]): QualityResult {
  const issues: QualityIssue[] = [];
  const breakdown: Record<string, number> = {};

  checkTimeSum(plan.activities, plan.metadata.durationMinutes, issues, breakdown, WEIGHTS_V2.TIME_SUM);

  let fieldOk = true;
  plan.activities.forEach((a, i) => {
    const missing = a.objective.length === 0 || a.content.length === 0 || a.product.length === 0
      || a.organization.transfer.length === 0 || a.organization.perform.length === 0
      || a.organization.report.length === 0 || a.organization.conclude.length === 0;
    if (missing) {
      fieldOk = false;
      issues.push({
        ruleKey: "ACTIVITY_FIELDS", severity: "error", targetPath: `/activities/${i}`,
        messageVi: `Hoạt động "${a.title}" thiếu trường bắt buộc.`,
        rationaleVi: "Mỗi hoạt động cần đủ mục tiêu, nội dung, sản phẩm và tổ chức thực hiện.",
        suggestedAction: "complete_activity_fields",
      });
    }
  });
  breakdown.ACTIVITY_FIELDS = fieldOk ? WEIGHTS_V2.ACTIVITY_FIELDS : 0;

  checkSourceCitations(plan.citations, knownSourceIds, issues, breakdown, WEIGHTS_V2.SOURCE_CITATION_EXISTS);
  checkObjectiveSpecificity(plan, issues, breakdown);
  checkContentSubstance(plan, issues, breakdown);
  checkWorkedExample(plan, issues, breakdown);
  checkNoInternalJargon(plan, issues, breakdown);

  return { score: finalizeScoreV2(breakdown), breakdown, issues };
}

/** Objectives that restate the task instead of naming what the pupil will do. */
const PLACEHOLDER_OBJECTIVE = /(nội dung trọng tâm của bài học|theo SGK đã chọn|nội dung chính của bài)/iu;
const MIN_KNOWLEDGE_CHARS = 60;

/**
 * OBJECTIVE_SPECIFICITY: "Về kiến thức" must name concrete learning, not
 * paraphrase the lesson title. The text-only fallback emits exactly one
 * knowledge line — "Nêu được nội dung trọng tâm của bài học theo SGK đã chọn."
 * — which is what a teacher would be asked to rewrite first at a duyệt giáo án.
 */
function checkObjectiveSpecificity(
  plan: LessonPlanV2,
  issues: QualityIssue[],
  breakdown: Record<string, number>
): void {
  const knowledge = plan.objectives.knowledge;
  const joined = knowledge.join(" ").trim();
  const placeholder = knowledge.some((line) => PLACEHOLDER_OBJECTIVE.test(line));
  const tooThin = joined.length < MIN_KNOWLEDGE_CHARS;

  if (placeholder || tooThin) {
    issues.push({
      ruleKey: "OBJECTIVE_SPECIFICITY", severity: "error", targetPath: "/objectives/knowledge",
      messageVi: placeholder
        ? "Mục tiêu kiến thức còn chung chung, chỉ nhắc lại tên bài chứ chưa nêu học sinh làm được gì."
        : "Mục tiêu kiến thức quá ngắn, chưa đủ để nghiệm thu tiết dạy.",
      rationaleVi: "Mục tiêu phải mô tả cụ thể học sinh trình bày/giải thích/vận dụng được điều gì.",
      suggestedAction: "rewrite_knowledge_objectives",
    });
  }
  breakdown.OBJECTIVE_SPECIFICITY = placeholder || tooThin ? 0 : WEIGHTS_V2.OBJECTIVE_SPECIFICITY;
}

/** The literal shell `buildGroundedTextOnlyFallback` writes into every activity. */
const FALLBACK_CONTENT = /Khai thác nội dung trọng tâm trong SGK đã chọn/iu;
const MIN_ACTIVITY_CONTENT_CHARS = 80;

/**
 * CONTENT_SUBSTANCE: the single rule that would have caught every hollow
 * lesson shipped so far. An activity fails when its "b) Nội dung" is the
 * fallback sentence, is too short to teach from, or is byte-identical to
 * another activity's (boilerplate repeated four times).
 */
function checkContentSubstance(
  plan: LessonPlanV2,
  issues: QualityIssue[],
  breakdown: Record<string, number>
): void {
  const seen = new Map<string, number>();
  let ok = true;

  plan.activities.forEach((activity, index) => {
    const joined = activity.content.join(" ").trim();
    const normalized = joined.toLocaleLowerCase("vi-VN").replace(/\s+/gu, " ");

    let reason: string | null = null;
    if (FALLBACK_CONTENT.test(joined)) {
      reason = "chỉ là nội dung dự phòng tự sinh, chưa có nội dung dạy học thật";
    } else if (joined.length < MIN_ACTIVITY_CONTENT_CHARS) {
      reason = "nội dung quá sơ sài để lên lớp";
    } else if (seen.has(normalized)) {
      reason = `trùng nguyên văn nội dung của hoạt động ${(seen.get(normalized) ?? 0) + 1}`;
    }
    if (normalized.length > 0 && !seen.has(normalized)) seen.set(normalized, index);

    if (reason !== null) {
      ok = false;
      issues.push({
        ruleKey: "CONTENT_SUBSTANCE", severity: "error", targetPath: `/activities/${index}/content`,
        messageVi: `Hoạt động "${activity.title}": ${reason}.`,
        rationaleVi: "Mỗi hoạt động phải có nội dung, câu hỏi hoặc nhiệm vụ học tập cụ thể.",
        suggestedAction: "rewrite_activity_content",
      });
    }
  });

  breakdown.CONTENT_SUBSTANCE = ok ? WEIGHTS_V2.CONTENT_SUBSTANCE : 0;
}

const EXAMPLE_MARKER = /(ví dụ|bài tập|bài toán|câu hỏi|nhiệm vụ)/iu;
const ANSWER_MARKER = /(lời giải|đáp án|đáp số|kết quả|gợi ý trả lời|=)/iu;

/**
 * WORKED_EXAMPLE: the KHBD writer guide requires at least one worked example
 * WITH its solution in the hình thành kiến thức / luyện tập phases. A warning
 * rather than an error — some môn (Âm nhạc, Giáo dục thể chất) legitimately
 * have no written example — but it still costs score, because for most subjects
 * a plan with bare prompts and no expected answers is half-finished.
 */
function checkWorkedExample(
  plan: LessonPlanV2,
  issues: QualityIssue[],
  breakdown: Record<string, number>
): void {
  const teachingPhases = plan.activities.filter(
    (activity) => activity.phase === "hinh_thanh" || activity.phase === "luyen_tap"
  );
  // No teaching phase at all ⇒ the rule does not apply; ACTIVITY_FIELDS and the
  // planner's phase contract are what cover a malformed activity list.
  if (teachingPhases.length === 0) {
    breakdown.WORKED_EXAMPLE = WEIGHTS_V2.WORKED_EXAMPLE;
    return;
  }
  const hasWorkedExample = teachingPhases.some((activity) => {
    const text = [...activity.content, ...activity.product, ...activity.organization.conclude].join(" ");
    return EXAMPLE_MARKER.test(text) && ANSWER_MARKER.test(text);
  });

  if (!hasWorkedExample) {
    issues.push({
      ruleKey: "WORKED_EXAMPLE", severity: "warning", targetPath: "/activities",
      messageVi: "Chưa có ví dụ minh hoạ kèm lời giải/đáp án ở phần hình thành kiến thức hoặc luyện tập.",
      rationaleVi: "Công văn 5512 yêu cầu nêu rõ sản phẩm học tập dự kiến, không chỉ nêu đề bài.",
      suggestedAction: "add_worked_example",
    });
  }
  breakdown.WORKED_EXAMPLE = hasWorkedExample ? WEIGHTS_V2.WORKED_EXAMPLE : 0;
}

/**
 * NO_INTERNAL_JARGON: safety net behind `sanitizeLessonPlanV2ForTeacher`. The
 * sanitizer rewrites known leaks at generation and render time; this rule
 * catches a NEW field name leaking into teacher-facing prose, which is how the
 * "groundingRefPolicy.formulaRefs rỗng" line reached printed giáo án.
 */
function checkNoInternalJargon(
  plan: LessonPlanV2,
  issues: QualityIssue[],
  breakdown: Record<string, number>
): void {
  const prose = [
    ...plan.objectives.knowledge,
    ...plan.objectives.competencies.general.map((item) => item.text),
    ...plan.objectives.competencies.specific.map((item) => item.text),
    ...plan.objectives.qualities.map((item) => item.text),
    ...plan.materials.teacher,
    ...plan.materials.students,
    ...plan.activities.flatMap((activity) => [
      ...activity.objective,
      ...activity.content,
      ...activity.product,
      ...Object.values(activity.organization).flat(),
    ]),
    ...plan.assumptions,
  ].join("\n");

  const clean = !containsInternalJargon(prose);
  if (!clean) {
    issues.push({
      ruleKey: "NO_INTERNAL_JARGON", severity: "error", targetPath: "/assumptions",
      messageVi: "Giáo án còn lẫn thuật ngữ kỹ thuật của hệ thống, không phù hợp để nộp tổ chuyên môn.",
      rationaleVi: "Văn bản giao cho giáo viên chỉ được dùng ngôn ngữ sư phạm tiếng Việt.",
      suggestedAction: "remove_internal_jargon",
    });
  }
  breakdown.NO_INTERNAL_JARGON = clean ? WEIGHTS_V2.NO_INTERNAL_JARGON : 0;
}

function finalizeScoreV2(breakdown: Record<string, number>): number {
  const maxScore = Object.values(WEIGHTS_V2).reduce((total, weight) => total + weight, 0);
  const earned = Object.keys(WEIGHTS_V2).reduce((total, key) => total + (breakdown[key] ?? 0), 0);
  return Math.round((earned / maxScore) * 100);
}
