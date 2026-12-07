import { describe, expect, it } from "vitest";
import { parseLessonPlanV1, type LessonPlanV2 } from "@soanday/ai-contracts";
import { adaptLessonPlanV2ToV1 } from "../src/derivatives/lesson-plan-v2-adapter.js";
import { deriveWorksheet } from "../src/derivatives/derive-worksheet.js";
import { parseWorksheetV1 } from "../src/derivatives/contracts.js";

function makeV2(): LessonPlanV2 {
  return {
    schemaVersion: "lesson-plan-v2",
    metadata: { title: "Phép cộng trong phạm vi 1000", grade: 3, subject: "Toán", durationMinutes: 40, periods: 1 },
    objectives: {
      knowledge: ["Biết cộng hai số có ba chữ số"],
      competencies: {
        general: [{ name: "Tự chủ và tự học", text: "Chủ động luyện tập" }],
        specific: [{ name: "Tư duy và lập luận toán học", text: "Thực hiện phép cộng có nhớ" }],
      },
      qualities: [{ name: "Chăm chỉ", text: "Kiên trì làm bài" }],
    },
    materials: { teacher: ["Bảng phụ"], students: ["Vở, bút"] },
    activities: [
      {
        id: "act-1",
        title: "Khởi động",
        phase: "khoi_dong",
        durationMinutes: 5,
        objective: ["Gợi mở"],
        content: ["Trò chơi đếm số"],
        product: ["Câu trả lời của học sinh"],
        organization: { transfer: ["GV nêu luật chơi"], perform: ["HS chơi"], report: ["HS trả lời"], conclude: ["GV nhận xét"] },
        sourceRefs: [],
      },
      {
        id: "act-2",
        title: "Luyện tập",
        phase: "luyen_tap",
        durationMinutes: 15,
        objective: ["Rèn kỹ năng"],
        content: ["Bài tập cộng"],
        product: ["Bài giải phép cộng"],
        // Empty organization → fallback actions.
        organization: { transfer: [], perform: [], report: [], conclude: [] },
        sourceRefs: [],
      },
    ],
    citations: [],
    assumptions: [],
  };
}

describe("adaptLessonPlanV2ToV1", () => {
  it("produces a plan that parseLessonPlanV1 accepts", () => {
    const v1 = adaptLessonPlanV2ToV1(makeV2());
    const parsed = parseLessonPlanV1(v1);
    expect(parsed.ok).toBe(true);
  });

  it("flattens objective groups and maps activity organization", () => {
    const v1 = adaptLessonPlanV2ToV1(makeV2());
    expect(v1.metadata.title).toBe("Phép cộng trong phạm vi 1000");
    expect(v1.objectives.length).toBe(4); // 1 knowledge + 1 general + 1 specific + 1 quality
    expect(v1.preparation.teacher).toEqual(["Bảng phụ"]);
    const act1 = v1.activities[0]!;
    expect(act1.teacherActions).toEqual(["GV nêu luật chơi", "GV nhận xét"]);
    expect(act1.studentActions).toEqual(["HS chơi", "HS trả lời"]);
    expect(act1.expectedProducts).toEqual(["Câu trả lời của học sinh"]);
  });

  it("falls back to default actions when organization is empty", () => {
    const v1 = adaptLessonPlanV2ToV1(makeV2());
    const act2 = v1.activities[1]!;
    expect(act2.teacherActions.length).toBeGreaterThan(0);
    expect(act2.studentActions.length).toBeGreaterThan(0);
    expect(act2.expectedProducts).toEqual(["Bài giải phép cộng"]);
  });

  it("derives a valid worksheet from an adapted v2 plan", () => {
    const v1 = adaptLessonPlanV2ToV1(makeV2());
    const worksheet = deriveWorksheet(v1, "version-1");
    expect(parseWorksheetV1(worksheet).ok).toBe(true);
    expect(JSON.stringify(worksheet)).toContain("Phép cộng trong phạm vi 1000");
  });
});
