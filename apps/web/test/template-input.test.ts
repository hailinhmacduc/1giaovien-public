import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseTemplateInput } from "../lib/templates/template-input.js";

const fixturePlan = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../packages/ai-contracts/test/fixtures/lesson_plan_example.json"), "utf8"),
);

describe("parseTemplateInput", () => {
  it("rejects a blank template name", () => {
    const result = parseTemplateInput({
      name: "   ",
      gradeId: 1,
      subjectId: "11111111-1111-1111-1111-111111111111",
      educationLevelCode: "primary",
      durationMinutes: 40,
      inputConfig: {},
    });

    expect(result.ok).toBe(false);
  });

  it("rejects an invalid lesson snapshot", () => {
    const result = parseTemplateInput({
      name: "Mẫu Toán lớp 1",
      gradeId: 1,
      subjectId: "11111111-1111-1111-1111-111111111111",
      educationLevelCode: "primary",
      durationMinutes: 40,
      inputConfig: {},
      content: { invalid: true },
    });

    expect(result.ok).toBe(false);
  });

  it.each([
    ["name", "x".repeat(121)],
    ["description", "x".repeat(501)],
  ])("rejects an overlong template %s", (field, value) => {
    const result = parseTemplateInput({
      name: "Mẫu Toán lớp 1",
      description: "",
      gradeId: 1,
      subjectId: "11111111-1111-1111-1111-111111111111",
      educationLevelCode: "primary",
      durationMinutes: 40,
      inputConfig: {},
      [field]: value,
    });

    expect(result.ok).toBe(false);
  });

  it("rejects a grade and education level mismatch", () => {
    const result = parseTemplateInput({
      name: "Mẫu Toán lớp 6",
      gradeId: 6,
      subjectId: "11111111-1111-1111-1111-111111111111",
      educationLevelCode: "primary",
      durationMinutes: 45,
      inputConfig: {},
    });

    expect(result).toEqual({
      ok: false,
      errors: ["educationLevelCode: expected lower_secondary for grade 6"],
    });
  });

  it("rejects a non-UUID subject id", () => {
    const result = parseTemplateInput({
      name: "Mẫu Toán lớp 1",
      gradeId: 1,
      subjectId: "toan-1",
      educationLevelCode: "primary",
      durationMinutes: 40,
      inputConfig: {},
    });

    expect(result.ok).toBe(false);
  });

  it("accepts and normalizes a valid LessonPlanV1 content snapshot", () => {
    const result = parseTemplateInput({
      name: "Mẫu có nội dung",
      description: "Mẫu đầy đủ",
      gradeId: 3,
      subjectId: "11111111-1111-1111-1111-111111111111",
      educationLevelCode: "primary",
      durationMinutes: 90,
      inputConfig: { topic: "Phép cộng" },
      content: fixturePlan,
    });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.content).toEqual(fixturePlan);
  });

  it("rejects schema-valid content whose grade, duration, or education level contradicts template defaults", () => {
    const contradictory = structuredClone(fixturePlan);
    contradictory.metadata.durationMinutes = 45;

    const result = parseTemplateInput({
      name: "Mẫu sai mặc định",
      description: "",
      gradeId: 3,
      subjectId: "11111111-1111-1111-1111-111111111111",
      educationLevelCode: "primary",
      durationMinutes: 90,
      inputConfig: {},
      content: contradictory,
    });

    expect(result).toEqual({
      ok: false,
      errors: ["content: metadata.durationMinutes must match durationMinutes"],
    });
  });

  it("normalizes a valid template name and optional description", () => {
    const result = parseTemplateInput({
      name: "  Phép cộng lớp 1  ",
      description: "  Dùng cho tiết luyện tập  ",
      gradeId: 1,
      subjectId: "11111111-1111-1111-1111-111111111111",
      educationLevelCode: "primary",
      durationMinutes: 40,
      inputConfig: { topicMode: "free_topic" },
    });

    expect(result).toEqual({
      ok: true,
      value: {
        name: "Phép cộng lớp 1",
        description: "Dùng cho tiết luyện tập",
        gradeId: 1,
        subjectId: "11111111-1111-1111-1111-111111111111",
        educationLevelCode: "primary",
        durationMinutes: 40,
        inputConfig: { topicMode: "free_topic" },
        content: null,
      },
    });
  });
});
