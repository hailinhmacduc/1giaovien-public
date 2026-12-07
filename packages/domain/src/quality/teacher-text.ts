import type { LessonPlanV2 } from "@soanday/ai-contracts";

/**
 * The model is handed an Input object whose field names (`textbookEvidence`,
 * `groundingRefPolicy.formulaRefs`, `sourceRefs`, `outcome`, …) are internal
 * plumbing. It routinely quotes those names back in the prose it writes —
 * most often in `assumptions`, which the lesson page renders to teachers as
 * "Lưu ý khi sử dụng" and which teachers then hand to a tổ trưởng chuyên môn.
 * A real KHBD must never contain them.
 *
 * Two layers use this module:
 *  - the worker sanitizes a plan right before persisting it, so every NEW
 *    version is stored clean;
 *  - the web preview sanitizes at render, so versions generated before this
 *    shipped also read correctly.
 *
 * Rewriting beats deleting: "groundingRefPolicy.visualRefs rỗng nên không có
 * hình" carries a caveat the teacher genuinely needs, just in the wrong
 * words. Only lines that are pure machine noise are dropped.
 */

/** Rewrites, most specific first — they run in sequence, so order matters. */
const REWRITES: Array<[RegExp, string]> = [
  [/groundingRefPolicy\.formulaRefs\s+(?:là\s+)?rỗng/giu, "nguồn SGK đã duyệt chưa có công thức nào"],
  [/groundingRefPolicy\.visualRefs\s+(?:là\s+)?rỗng/giu, "nguồn SGK đã duyệt chưa có hình, bảng hay sơ đồ nào"],
  [/groundingRefPolicy\.formulaRefs/giu, "danh mục công thức của nguồn SGK"],
  [/groundingRefPolicy\.visualRefs/giu, "danh mục hình, bảng của nguồn SGK"],
  [/groundingRefPolicy/giu, "quy định trích dẫn nguồn SGK"],
  [/textbookEvidence/giu, "dữ liệu SGK đã trích"],
  [/textbookExcerpts/giu, "trích đoạn SGK"],
  [/textbookScope/giu, "phạm vi SGK đã chọn"],
  [/sourceRefs/giu, "trích dẫn nguồn"],
  [/\bcitations\b/giu, "phần trích dẫn nguồn"],
  [/Thiết lập (?:của )?giáo viên(?: là)?\s*:/giu, "Tuỳ chọn bạn đã chọn:"],
  [/\boutcome đầu vào\b/giu, "yêu cầu cần đạt đã chọn"],
  [/\boutcomes?\b/giu, "yêu cầu cần đạt"],
  [/\bref\s+(?=[TV]\d)/giu, "nguồn "],
  [/\bref\b/giu, "trích dẫn"],
  // Machine-readable level codes the model echoes beside the Vietnamese name.
  [/\s*\((?:primary|lower_secondary|upper_secondary)\)/giu, ""],
  [/\bprimary\b/giu, "Tiểu học"],
  [/\blower_secondary\b/giu, "THCS"],
  [/\bupper_secondary\b/giu, "THPT"],
  [/\bdurationMinutes\b/giu, "thời lượng tiết học"],
  [/\bmetadata\b/giu, "thông tin bài dạy"],
];

/** A line matching any of these is pure plumbing — drop it, don't rewrite it. */
const DROP_LINE = [
  /schemaVersion/iu,
  /lesson-plan-v[12]/iu,
  /\bJSON\b/u,
  /^\s*Input\s*:/iu,
  /plannerInstruction|freeformInstruction|advancedSettingsInstruction|groundingInstruction/iu,
  /\bmode\s*[:=]\s*"?freeform"?/iu,
  /parseLessonPlan|GROUNDED_[A-Z_]+/u,
  /\bgrounded_[a-z_]+\b/u,
];

/**
 * Hard tokens that must never survive into teacher-facing text. Used by the
 * NO_INTERNAL_JARGON quality rule as a safety net behind the rewriter — if
 * one still shows up, the sanitizer missed a new leak and the lesson gets
 * flagged rather than shipped silently.
 */
const HARD_JARGON = [
  /groundingRefPolicy/iu,
  /textbookEvidence/iu,
  /sourceRefs/iu,
  /schemaVersion/iu,
  /formulaRefs|visualRefs/iu,
  /\bgrounded_[a-z_]+\b/u,
  /lesson-plan-v[12]/iu,
];

export function containsInternalJargon(text: string): boolean {
  return HARD_JARGON.some((pattern) => pattern.test(text));
}

/** Tidies the punctuation/whitespace artifacts a removal leaves behind. */
function tidy(line: string): string {
  return line
    .replace(/\s{2,}/gu, " ")
    .replace(/\s+([,.;:)])/gu, "$1")
    .replace(/\(\s+/gu, "(")
    .trim();
}

/** Returns the teacher-readable line, or `null` when the line is pure machine noise. */
export function humanizeTeacherLine(line: string): string | null {
  if (DROP_LINE.some((pattern) => pattern.test(line))) return null;
  let out = line;
  for (const [pattern, replacement] of REWRITES) out = out.replace(pattern, replacement);
  const tidied = tidy(out);
  return tidied.length > 0 ? tidied : null;
}

export function humanizeTeacherLines(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const humanized = humanizeTeacherLine(line);
    if (humanized !== null) out.push(humanized);
  }
  return out;
}

/**
 * Returns a copy of `plan` whose teacher-visible prose carries no internal
 * field names. Structure, ids, phases, durations, refs and citations are
 * untouched — this only rewrites free text, so a sanitized plan still
 * validates against `lessonPlanV2Schema` and still satisfies the grounding
 * contract (`sourceRefs`/`citations` are never rewritten).
 *
 * `objective`/`content`/`product`/`organization` are `z.array(z.string())`
 * with no `.min(1)`, and `assumptions` likewise, so dropping a noise-only
 * line can never make the plan invalid.
 */
export function sanitizeLessonPlanV2ForTeacher(plan: LessonPlanV2): LessonPlanV2 {
  return {
    ...plan,
    objectives: {
      ...plan.objectives,
      knowledge: humanizeTeacherLines(plan.objectives.knowledge),
      competencies: {
        general: plan.objectives.competencies.general.map((item) => ({
          ...item,
          text: humanizeTeacherLine(item.text) ?? item.text,
        })),
        specific: plan.objectives.competencies.specific.map((item) => ({
          ...item,
          text: humanizeTeacherLine(item.text) ?? item.text,
        })),
      },
      qualities: plan.objectives.qualities.map((item) => ({
        ...item,
        text: humanizeTeacherLine(item.text) ?? item.text,
      })),
    },
    materials: {
      teacher: humanizeTeacherLines(plan.materials.teacher),
      students: humanizeTeacherLines(plan.materials.students),
    },
    activities: plan.activities.map((activity) => ({
      ...activity,
      objective: humanizeTeacherLines(activity.objective),
      content: humanizeTeacherLines(activity.content),
      product: humanizeTeacherLines(activity.product),
      organization: {
        transfer: humanizeTeacherLines(activity.organization.transfer),
        perform: humanizeTeacherLines(activity.organization.perform),
        report: humanizeTeacherLines(activity.organization.report),
        conclude: humanizeTeacherLines(activity.organization.conclude),
      },
    })),
    assumptions: humanizeTeacherLines(plan.assumptions),
  };
}
