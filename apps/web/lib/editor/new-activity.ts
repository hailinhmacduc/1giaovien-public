import type { LessonPlanV1, LessonPlanV2 } from "@soanday/ai-contracts";

export type ActivityV1 = LessonPlanV1["activities"][number];
export type ActivityV2 = LessonPlanV2["activities"][number];

/**
 * A fresh activity id. Uniqueness matters twice over: it is the React key in
 * the outline/canvas lists, and both schemas require a non-empty id.
 */
function activityId(): string {
  const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `act-${random}`;
}

/**
 * A blank v1 activity for "Thêm hoạt động".
 *
 * `teacherActions`, `studentActions` and `expectedProducts` are `.min(1)` in
 * `lessonPlanV1Schema`, so they cannot start empty — an empty array would make
 * the very next autosave fail validation with a 400. They carry short
 * placeholder prompts instead, which the teacher overwrites in the canvas.
 */
export function createActivityV1(): ActivityV1 {
  return {
    id: activityId(),
    title: "Hoạt động mới",
    durationMinutes: 5,
    objectiveIds: [],
    teacherActions: ["Mô tả việc giáo viên làm trong hoạt động này."],
    studentActions: ["Mô tả việc học sinh làm trong hoạt động này."],
    expectedProducts: ["Mô tả sản phẩm học sinh cần đạt."],
    assessment: { method: [], evidence: [] },
    resources: [],
    sourceRefs: [],
    locked: false,
  };
}

/**
 * A blank v2 (Công văn 5512) activity. Unlike v1, none of its list fields are
 * `.min(1)`, so they start empty and the teacher fills in the a)/b)/c)/d)
 * sections directly. `phase` defaults to "luyện tập", the phase teachers add
 * to most often once a plan is generated.
 */
export function createActivityV2(): ActivityV2 {
  return {
    id: activityId(),
    title: "Hoạt động mới",
    phase: "luyen_tap",
    durationMinutes: 5,
    objective: [],
    content: [],
    product: [],
    organization: { transfer: [], perform: [], report: [], conclude: [] },
    sourceRefs: [],
  };
}
