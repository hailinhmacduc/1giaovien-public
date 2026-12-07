import { describe, it, expect } from "vitest";
import {
  parsePlannerOutline,
  PLANNER_OUTLINE_JSON_SCHEMA,
  type PlannerOutline,
} from "../src/planner-outline.js";

const valid: PlannerOutline = {
  objectives: [{ id: "o1", text: "Nêu được khái niệm vectơ chỉ phương." }],
  activities: [
    {
      id: "a1",
      title: "Khởi động",
      phase: "khoi_dong",
      durationMinutes: 5,
      intendedProduct: "HS nêu được nhu cầu biểu diễn đường thẳng.",
      assessmentMethod: "Quan sát, hỏi đáp.",
    },
    {
      id: "a2",
      title: "Hình thành kiến thức",
      phase: "hinh_thanh",
      durationMinutes: 20,
      intendedProduct: "HS phát biểu được khái niệm.",
      assessmentMethod: "Vấn đáp.",
    },
    {
      id: "a3",
      title: "Luyện tập",
      phase: "luyen_tap",
      durationMinutes: 15,
      intendedProduct: "HS giải được bài tập.",
      assessmentMethod: "Chấm bài.",
    },
    {
      id: "a4",
      title: "Vận dụng",
      phase: "van_dung",
      durationMinutes: 5,
      intendedProduct: "HS vận dụng vào tình huống thực tế.",
      assessmentMethod: "Sản phẩm nhóm.",
    },
  ],
};

describe("parsePlannerOutline", () => {
  it("accepts an outline whose activities carry the 4 canonical phases", () => {
    expect(parsePlannerOutline(valid).ok).toBe(true);
  });

  it("rejects an activity missing `phase`", () => {
    const bad = JSON.parse(JSON.stringify(valid));
    delete bad.activities[0].phase;
    expect(parsePlannerOutline(bad).ok).toBe(false);
  });

  it("rejects an activity with an unknown phase", () => {
    const bad = JSON.parse(JSON.stringify(valid));
    bad.activities[0].phase = "wrap_up";
    expect(parsePlannerOutline(bad).ok).toBe(false);
  });

  it("agrees with zod on the activity's required keys, including phase", () => {
    expect(PLANNER_OUTLINE_JSON_SCHEMA.properties.activities.items.required).toEqual([
      "id",
      "title",
      "phase",
      "durationMinutes",
      "intendedProduct",
      "assessmentMethod",
    ]);
    expect(PLANNER_OUTLINE_JSON_SCHEMA.properties.activities.items.properties.phase.enum).toEqual([
      "khoi_dong",
      "hinh_thanh",
      "luyen_tap",
      "van_dung",
    ]);
  });
});
