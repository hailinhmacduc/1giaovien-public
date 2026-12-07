import { describe, it, expect } from "vitest";
import { parseLessonOutcomeSelections } from "../src/lesson-plan/outcome-selection.js";

describe("parseLessonOutcomeSelections", () => {
  it("keeps valid items across all three sources", () => {
    const result = parseLessonOutcomeSelections([
      { text_vi: "Nêu được vectơ pháp tuyến.", code: "T12.1", source: "curriculum", refId: "11111111-1111-1111-1111-111111111111" },
      { text_vi: "Vận dụng vào bài tập.", source: "ai" },
      { text_vi: "Liên hệ thực tế.", source: "manual", refId: null },
    ]);
    expect(result).toHaveLength(3);
    expect(result.map((r) => r.source)).toEqual(["curriculum", "ai", "manual"]);
  });

  it("drops malformed items instead of throwing", () => {
    const result = parseLessonOutcomeSelections([
      { text_vi: "", source: "ai" }, // empty text
      { text_vi: "ok", source: "bogus" }, // bad source
      { source: "manual" }, // missing text
      { text_vi: "x".repeat(2000), source: "manual" }, // too long
      { text_vi: "giữ lại", source: "manual" }, // valid
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]?.text_vi).toBe("giữ lại");
  });

  it("returns [] for non-array input", () => {
    expect(parseLessonOutcomeSelections(undefined)).toEqual([]);
    expect(parseLessonOutcomeSelections(null)).toEqual([]);
    expect(parseLessonOutcomeSelections("nope")).toEqual([]);
  });
});
