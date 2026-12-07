import { describe, expect, it } from "vitest";
import {
  GROUNDED_LESSON_PLAN_V2_DRAFT_JSON_SCHEMA,
  parseGroundedLessonPlanV2Draft,
} from "../src/grounded-lesson-draft.js";

const validDraft = {
  schemaVersion: "lesson-plan-v2",
  metadata: {
    title: "Tích phân xác định",
    grade: 12,
    subject: "Toán",
    durationMinutes: 45,
    textbookLabel: "Toán 12 tập 1 – Kết nối tri thức",
  },
  objectives: {
    knowledge: ["Nêu được ý nghĩa của tích phân xác định."],
    competencies: {
      general: [{ name: "Tự học", text: "Đọc SGK có hướng dẫn." }],
      specific: [{ name: "Tư duy toán học", text: "Giải thích được diện tích hình phẳng." }],
    },
    qualities: [{ name: "Chăm chỉ", text: "Hoàn thành nhiệm vụ học tập." }],
  },
  materials: { teacher: ["SGK"], students: ["SGK, vở ghi"] },
  activities: [{
    id: "hinh-thanh-1",
    title: "Hình thành kiến thức",
    phase: "hinh_thanh",
    durationMinutes: 20,
    objective: ["Nêu được ý nghĩa của tích phân xác định."],
    content: ["Khai thác Hình 4.1 của SGK."],
    product: ["Lời giải thích của học sinh."],
    organization: {
      transfer: ["Quan sát hình."],
      perform: ["Thảo luận cặp đôi."],
      report: ["Trình bày kết quả."],
      conclude: ["Chuẩn hoá kiến thức."],
    },
    sourceRefs: ["T1", "V1"],
  }],
  citations: [{ ref: "T1" }, { ref: "V1" }],
  assumptions: [],
};

describe("grounded LessonPlanV2 draft", () => {
  it("accepts only server-issued citation tokens", () => {
    expect(parseGroundedLessonPlanV2Draft(validDraft)).toEqual({ ok: true, value: validDraft });
  });

  it("rejects canonical source identifiers supplied by the model", () => {
    expect(parseGroundedLessonPlanV2Draft({
      ...validDraft,
      citations: [{ ref: "T1", sourceId: "44444444-4444-4444-8444-444444444444" }],
    }).ok).toBe(false);
  });

  it("hands the model a citation schema with refs only", () => {
    const properties = GROUNDED_LESSON_PLAN_V2_DRAFT_JSON_SCHEMA.properties as Record<string, unknown>;
    const citations = properties.citations as { items: { required: string[]; properties: Record<string, unknown> } };
    expect(citations.items.required).toEqual(["ref"]);
    expect(citations.items.properties).not.toHaveProperty("sourceId");
  });
});
