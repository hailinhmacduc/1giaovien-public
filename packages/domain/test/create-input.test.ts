import { describe, it, expect } from "vitest";
import { parseCreateLessonInput, educationLevelForGrade } from "../src/lesson-plan/create-input.js";

describe("create lesson input", () => {
  it("rejects missing required fields", () => {
    expect(parseCreateLessonInput({ title: "" }).ok).toBe(false);
  });

  it("accepts a valid draft input", () => {
    const r = parseCreateLessonInput({
      title: "Phép cộng",
      gradeId: 3,
      subjectId: "11111111-1111-1111-1111-111111111111",
      educationLevelCode: "primary",
      durationMinutes: 80,
    });
    expect(r.ok).toBe(true);
  });

  it("rejects duration out of range", () => {
    expect(
      parseCreateLessonInput({
        title: "x",
        gradeId: 3,
        subjectId: "11111111-1111-1111-1111-111111111111",
        educationLevelCode: "primary",
        durationMinutes: 0,
      }).ok,
    ).toBe(false);
  });

  it("accepts input without educationLevelCode — it is derived server-side from gradeId", () => {
    const r = parseCreateLessonInput({
      title: "Phép trừ",
      gradeId: 8,
      subjectId: "11111111-1111-1111-1111-111111111111",
      durationMinutes: 45,
    });
    expect(r.ok).toBe(true);
  });

  it("still accepts an explicit educationLevelCode when the client supplies one", () => {
    const r = parseCreateLessonInput({
      title: "Hình học",
      gradeId: 11,
      subjectId: "11111111-1111-1111-1111-111111111111",
      educationLevelCode: "upper_secondary",
      durationMinutes: 45,
    });
    expect(r.ok).toBe(true);
  });

  it("rejects an invalid educationLevelCode enum value", () => {
    expect(
      parseCreateLessonInput({
        title: "x",
        gradeId: 3,
        subjectId: "11111111-1111-1111-1111-111111111111",
        educationLevelCode: "not_a_level",
        durationMinutes: 45,
      }).ok,
    ).toBe(false);
  });

  it("rejects a non-uuid subjectId", () => {
    expect(
      parseCreateLessonInput({
        title: "x",
        gradeId: 3,
        subjectId: "not-a-uuid",
        durationMinutes: 45,
      }).ok,
    ).toBe(false);
  });

  it("rejects gradeId out of the 1-12 range", () => {
    expect(
      parseCreateLessonInput({
        title: "x",
        gradeId: 13,
        subjectId: "11111111-1111-1111-1111-111111111111",
        durationMinutes: 45,
      }).ok,
    ).toBe(false);
  });
});

describe("educationLevelForGrade", () => {
  it("maps grade 3 to primary", () => {
    expect(educationLevelForGrade(3)).toBe("primary");
  });

  it("maps grade 8 to lower_secondary", () => {
    expect(educationLevelForGrade(8)).toBe("lower_secondary");
  });

  it("maps grade 11 to upper_secondary", () => {
    expect(educationLevelForGrade(11)).toBe("upper_secondary");
  });

  it("throws for an out-of-range grade", () => {
    expect(() => educationLevelForGrade(13)).toThrow();
  });

  it("throws for grade 0", () => {
    expect(() => educationLevelForGrade(0)).toThrow();
  });
});
