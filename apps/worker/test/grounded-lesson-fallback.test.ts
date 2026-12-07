import { describe, expect, it } from "vitest";
import type { GroundingPackV1 } from "@soanday/domain";
import type { PlannerOutline } from "@soanday/ai-contracts";
import { buildGroundedTextOnlyFallback } from "../src/jobs/grounded-lesson-fallback.js";

const pack: GroundingPackV1 = {
  schemaVersion: "grounding-pack-v1",
  scope: {
    gradeId: 3,
    subjectId: "11111111-1111-4111-8111-111111111111",
    editionId: "22222222-2222-4222-8222-222222222222",
    textbookLessonId: "33333333-3333-4333-8333-333333333333",
  },
  textbookLabel: "Toán 3 – SGK đã duyệt",
  lessonTitle: "Phép cộng",
  pageStart: 1,
  pageEnd: 2,
  evidence: [{
    ref: "T1",
    kind: "text",
    sourceId: "44444444-4444-4444-8444-444444444444",
    chunkId: "55555555-5555-4555-8555-555555555555",
    assetId: null,
    editionId: "22222222-2222-4222-8222-222222222222",
    pageStart: 1,
    pageEnd: 2,
    contentHash: "a".repeat(64),
    headingPath: ["Phép cộng"],
    text: "Nội dung trọng tâm về phép cộng.",
    label: null,
    caption: null,
  }],
};

const outline: PlannerOutline = {
  objectives: [{ id: "obj-1", text: "Nêu được nội dung trọng tâm." }],
  activities: [
    { id: "a1", title: "Khởi động", phase: "khoi_dong", durationMinutes: 5, intendedProduct: "Câu trả lời", assessmentMethod: "Quan sát" },
    { id: "a2", title: "Hình thành kiến thức", phase: "hinh_thanh", durationMinutes: 15, intendedProduct: "Phiếu học tập", assessmentMethod: "Hỏi đáp" },
    { id: "a3", title: "Luyện tập", phase: "luyen_tap", durationMinutes: 10, intendedProduct: "Bài làm", assessmentMethod: "Đánh giá sản phẩm" },
    { id: "a4", title: "Vận dụng", phase: "van_dung", durationMinutes: 10, intendedProduct: "Nhiệm vụ vận dụng", assessmentMethod: "Nhận xét" },
  ],
};

describe("grounded text-only fallback", () => {
  it("creates a valid plan without formula or visual claims", () => {
    const plan = buildGroundedTextOnlyFallback({
      lesson: { title: "Phép cộng", grade: 3, subject: "Toán", durationMinutes: 40, educationLevel: "primary" },
      outcomes: [],
      outline,
      pack,
    });

    expect(plan.metadata.textbookLabel).toBe(pack.textbookLabel);
    expect(plan.activities).toHaveLength(4);
    expect(plan.activities.every((activity) => activity.sourceRefs.every((ref) => ref === "T1"))).toBe(true);
    expect(plan.citations).toEqual([{ ref: "T1", sourceId: pack.evidence[0]!.sourceId, chunkId: pack.evidence[0]!.chunkId, pageStart: 1, pageEnd: 2 }]);
    const activityText = JSON.stringify(plan.activities);
    expect(activityText).not.toMatch(/công thức|phương trình|biểu thức|hình\s*\d/iu);
  });
});
