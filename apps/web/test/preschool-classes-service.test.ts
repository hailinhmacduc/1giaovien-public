import { describe, expect, it } from "vitest";
import {
  parsePreschoolAttendanceRecords,
  parsePreschoolChildInput,
  parsePreschoolChildUpdateInput,
  parsePreschoolClassInput,
} from "../lib/preschool/classes.js";

describe("preschool class contracts", () => {
  it("requires a bounded class name, age group, and school year", () => {
    expect(() =>
      parsePreschoolClassInput({ name: "", ageGroup: "4-5", schoolYear: "2026-2027" }),
    ).toThrow();
    expect(() =>
      parsePreschoolClassInput({ name: "Lớp Lá", ageGroup: "grade-4", schoolYear: "2026-2027" }),
    ).toThrow();
    expect(parsePreschoolClassInput({ name: "Lớp Lá", ageGroup: "4-5", schoolYear: "2026-2027" })).toMatchObject({
      name: "Lớp Lá",
      ageGroup: "4-5",
      schoolYear: "2026-2027",
    });
  });

  it("requires a child name and normalizes optional contact fields", () => {
    expect(() => parsePreschoolChildInput({ fullName: "" })).toThrow();
    expect(parsePreschoolChildInput({
      fullName: "  Bé An  ",
      guardianName: "  Mẹ An ",
      guardianPhone: " 0900 000 000 ",
      gender: "female",
    })).toMatchObject({
      fullName: "Bé An",
      guardianName: "Mẹ An",
      guardianPhone: "0900 000 000",
      gender: "female",
    });
    expect(parsePreschoolChildInput({ fullName: "Bé An" }).status).toBe("active");
    expect(parsePreschoolChildUpdateInput({ fullName: "Bé An" })).not.toHaveProperty("status");
  });

  it("accepts only preschool attendance statuses", () => {
    expect(parsePreschoolAttendanceRecords([
      { childId: "child-1", status: "present" },
      { childId: "child-2", status: "late", note: "Đến lúc 8:10" },
    ])).toEqual([
      { childId: "child-1", status: "present", note: null },
      { childId: "child-2", status: "late", note: "Đến lúc 8:10" },
    ]);
    expect(() => parsePreschoolAttendanceRecords([{ childId: "child-1", status: "excellent" }])).toThrow();
    expect(() => parsePreschoolAttendanceRecords([
      { childId: "child-1", status: "present" },
      { childId: "child-1", status: "late" },
    ])).toThrow();
  });
});
