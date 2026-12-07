import type { LessonPlanV2 } from "@soanday/ai-contracts";

/**
 * How many hoạt động a lesson should have, and how many tiết it spans.
 *
 * Both generation paths used to hard-code "tạo đúng 4 hoạt động" (the grounded
 * pack in `generate-lesson.ts` and `FREEFORM_PLANNER_INSTRUCTION` in
 * `freeform-lesson.ts`, duplicated on purpose). That is right for a single
 * tiết and wrong for everything longer: the wizard offers 90 and 120 phút, and
 * a 120-minute lesson still came back as four activities averaging 30 minutes
 * each, with `metadata.periods` always 1. A real multi-tiết KHBD keeps the same
 * four phases but splits hình thành kiến thức into 2.1, 2.2, … and repeats
 * khởi động/luyện tập per tiết.
 *
 * This module is the single source of truth for both paths.
 */

/** A standard tiết is 45 phút (35 at tiểu học); both round to the same count. */
const MINUTES_PER_PERIOD = 45;

export function periodsForDuration(durationMinutes: number): number {
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) return 1;
  return Math.max(1, Math.round(durationMinutes / MINUTES_PER_PERIOD));
}

const PHASE_SEQUENCE =
  '(1) Khởi động [phase="khoi_dong"], ' +
  '(2) Hình thành kiến thức [phase="hinh_thanh"], ' +
  '(3) Luyện tập [phase="luyen_tap"], ' +
  '(4) Vận dụng [phase="van_dung"]';

/**
 * The planner brief. One tiết keeps the exact four-activity skeleton; a
 * multi-tiết lesson is told how many activities to produce and how to number
 * the extra hình thành kiến thức blocks, so the plan is actually teachable
 * across the tiết instead of four oversized blocks.
 */
export function plannerInstructionForDuration(durationMinutes: number): string {
  const periods = periodsForDuration(durationMinutes);
  if (periods <= 1) {
    return (
      "Tạo đúng 4 hoạt động theo thứ tự 4 giai đoạn của Công văn 5512: " +
      PHASE_SEQUENCE +
      ". Mỗi hoạt động phải có đúng một trong 4 giá trị `phase` này, không thêm hoạt động nào khác, " +
      `và tổng \`durationMinutes\` của cả 4 hoạt động phải bằng đúng ${durationMinutes} phút.`
    );
  }

  const minActivities = 4 + 2 * (periods - 1);
  const maxActivities = 5 * periods;
  return (
    `Bài dạy này gồm ${periods} tiết (tổng ${durationMinutes} phút). Vẫn chỉ dùng đúng 4 giá trị \`phase\` ` +
    "của Công văn 5512: " + PHASE_SEQUENCE + ". " +
    `Hãy tạo từ ${minActivities} đến ${maxActivities} hoạt động, sắp xếp theo trình tự dạy học thực tế: ` +
    "mỗi tiết mở đầu bằng một hoạt động khởi động/kết nối ngắn, phần hình thành kiến thức được tách thành " +
    'nhiều hoạt động nối tiếp (tiêu đề dạng "Hình thành kiến thức 1: …", "Hình thành kiến thức 2: …"), ' +
    "xen kẽ luyện tập sau mỗi phần kiến thức, và kết thúc bằng vận dụng. " +
    "Không hoạt động nào được dài quá 25 phút. " +
    `Tổng \`durationMinutes\` của tất cả hoạt động phải bằng đúng ${durationMinutes} phút.`
  );
}

/**
 * Stamps the server-computed `metadata.periods`. The model is unreliable here —
 * it returned `periods: 1` for every 90-phút lesson in production — and the
 * value is derivable from the teacher's own duration choice, so the server owns
 * it rather than trusting the writer.
 */
export function withPeriods(plan: LessonPlanV2, durationMinutes: number): LessonPlanV2 {
  return {
    ...plan,
    metadata: { ...plan.metadata, periods: periodsForDuration(durationMinutes) },
  };
}
