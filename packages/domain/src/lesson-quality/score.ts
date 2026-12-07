import type { PlanIndex } from "./plan-index.js";
import { RULES } from "./rules.js";
import { groupPoints, type LessonRubricGroup, type LessonRubricV1 } from "./rubric.js";

/**
 * Chấm một giáo án theo bộ tiêu chuẩn.
 *
 * Hai phần tách bạch có chủ đích. Phần **máy chấm** chạy lại sau từng phím gõ,
 * miễn phí, kết quả giống hệt nhau mọi lần. Phần **AI chấm** chỉ đổi khi giáo
 * viên bấm nút; nội dung đổi mà điểm AI tự nhảy theo thì là nói dối, vì AI
 * chưa hề đọc lại bài.
 */

export interface CheckResult {
  id: string;
  kind: "rule" | "ai";
  label: string;
  points: number;
  earned: number;
  /** `null` với mục kiểm AI chưa được chấm lần nào. */
  passed: boolean | null;
  /** Mục trong giáo án mà mục kiểm này soi, để giao diện nhảy tới. */
  slotId: string | null;
  /** Câu giải thích máy kiểm bằng cách nào; rỗng với mục kiểm AI. */
  how: string;
}

export interface GroupResult {
  id: string;
  name: string;
  checks: CheckResult[];
  rulePoints: number;
  ruleMax: number;
  aiPoints: number;
  aiMax: number;
}

export interface QualityReport {
  groups: GroupResult[];
  /** Điểm quy về thang 100, tính cả phần AI khi đã có. */
  total: number;
  /** Điểm quy về thang 100 chỉ tính phần máy chấm. */
  ruleTotal: number;
  /** `true` khi bộ tiêu chuẩn có mục kiểm AI nhưng chưa chấm lần nào. */
  awaitingAi: boolean;
}

/** Điểm AI của lần chấm gần nhất, theo id mục kiểm. */
export type AiScores = Record<string, number>;

function scoreGroup(index: PlanIndex, group: LessonRubricGroup, ai: AiScores | null): GroupResult {
  const checks: CheckResult[] = group.checks.map((check) => {
    if (check.kind === "ai") {
      const raw = ai ? ai[check.id] : undefined;
      const earned = raw === undefined ? 0 : Math.max(0, Math.min(check.points, Math.round(raw)));
      return {
        id: check.id,
        kind: "ai",
        label: check.label,
        points: check.points,
        earned,
        passed: raw === undefined ? null : earned >= check.points * 0.7,
        slotId: null,
        how: "",
      };
    }

    const definition = RULES[check.rule];
    const passed = definition ? definition.run(index, check.args) : false;
    return {
      id: check.id,
      kind: "rule",
      label: check.label,
      points: check.points,
      earned: passed ? check.points : 0,
      passed,
      slotId: check.args.slot ?? null,
      how: definition ? definition.describe(check.args, (id) => index.slots.find((s) => s.id === id)?.label ?? id) : "",
    };
  });

  const max = groupPoints(group);
  return {
    id: group.id,
    name: group.name,
    checks,
    rulePoints: checks.filter((c) => c.kind === "rule").reduce((sum, c) => sum + c.earned, 0),
    ruleMax: max.rule,
    aiPoints: checks.filter((c) => c.kind === "ai").reduce((sum, c) => sum + c.earned, 0),
    aiMax: max.ai,
  };
}

export function scoreRubric(index: PlanIndex, rubric: LessonRubricV1, ai: AiScores | null = null): QualityReport {
  const groups = rubric.groups.map((group) => scoreGroup(index, group, ai));

  const earned = groups.reduce((sum, group) => sum + group.rulePoints + group.aiPoints, 0);
  const max = groups.reduce((sum, group) => sum + group.ruleMax + group.aiMax, 0);
  const ruleEarned = groups.reduce((sum, group) => sum + group.rulePoints, 0);
  const ruleMax = groups.reduce((sum, group) => sum + group.ruleMax, 0);

  return {
    groups,
    total: max > 0 ? Math.round((earned / max) * 100) : 0,
    ruleTotal: ruleMax > 0 ? Math.round((ruleEarned / ruleMax) * 100) : 0,
    awaitingAi: ai === null && groups.some((group) => group.aiMax > 0),
  };
}

/**
 * Xếp mức theo thang quen thuộc với tổ chuyên môn. Ngưỡng cố tình trùng cách
 * đánh giá bốn mức của Công văn 5555, kể cả khi trường dùng bộ tiêu chí riêng —
 * giáo viên vẫn đọc ra ngay mình đang ở đâu.
 */
export function qualityLevel(total: number): { level: 1 | 2 | 3 | 4; label: string } {
  if (total >= 85) return { level: 4, label: "Mức 4 · Tốt" };
  if (total >= 70) return { level: 3, label: "Mức 3 · Khá" };
  if (total >= 50) return { level: 2, label: "Mức 2 · Đạt" };
  return { level: 1, label: "Mức 1 · Chưa đạt" };
}
