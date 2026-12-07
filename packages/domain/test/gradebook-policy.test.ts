import { describe, expect, it } from "vitest";
import {
  ASSESSMENT_POLICY_VERSION,
  calculateSecondarySemesterAverage,
  calculateSecondaryAnnualAverage,
  isPrimaryPeriodicScoreValid,
  resolveGradebookPolicy,
  resolveTxCount,
  type AssessmentMode,
} from "../src/homeroom/gradebook-policy.js";

describe("policy-driven gradebook resolver", () => {
  it("resolves primary to remark/level assessment without numeric averages", () => {
    const policy = resolveGradebookPolicy({
      educationLevel: "PRIMARY",
      grade: 3,
      assessmentMode: "NUMERIC",
      annualPeriods: 35,
    });

    expect(policy).toMatchObject({
      engine: "PRIMARY_REMARK_LEVEL",
      hasSemesterAverage: false,
      hasAnnualAverage: false,
      fixedNumericTxColumns: false,
      policyVersion: ASSESSMENT_POLICY_VERSION,
    });
  });

  it.each([
    [35, 2],
    [36, 3],
    [70, 3],
    [71, 4],
    [140, 4],
  ])("derives %s annual periods as %s TX per semester", (annualPeriods, expected) => {
    expect(resolveTxCount(annualPeriods)).toBe(expected);
  });

  it.each<[AssessmentMode, string]>([
    ["NUMERIC", "SECONDARY_NUMERIC"],
    ["REMARK_ONLY", "SECONDARY_REMARK_ONLY"],
  ])("resolves secondary %s through the subject policy", (assessmentMode, engine) => {
    expect(resolveGradebookPolicy({
      educationLevel: "LOWER_SECONDARY",
      grade: 6,
      assessmentMode,
      annualPeriods: 70,
    }).engine).toBe(engine);
    expect(resolveGradebookPolicy({
      educationLevel: "UPPER_SECONDARY",
      grade: 10,
      assessmentMode,
      annualPeriods: 70,
    }).engine).toBe(engine);
  });

  it("accepts the legacy REMARK alias as remark-only", () => {
    expect(resolveGradebookPolicy({ educationLevel: "LOWER_SECONDARY", assessmentMode: "REMARK" }).engine).toBe("SECONDARY_REMARK_ONLY");
  });

  it("uses fixed secondary weights and does not treat missing scores as zero", () => {
    expect(calculateSecondarySemesterAverage({ tx: [8, 9, 7, 9], midterm: 8.5, final: 9 })).toBe(8.6);
    expect(calculateSecondarySemesterAverage({ tx: [8, null], midterm: 8.5, final: 9 })).toBeNull();
    expect(calculateSecondaryAnnualAverage(8, 9)).toBe(8.7);
    expect(calculateSecondaryAnnualAverage(null, 9)).toBeNull();
  });

  it("rounds averages to one decimal place (TT22 Điều 9)", () => {
    // 46/7 = 6.571428... → 6.6
    expect(calculateSecondarySemesterAverage({ tx: [9, 6], midterm: 8, final: 5 })).toBe(6.6);
    // 48/7 = 6.857142... → 6.9
    expect(calculateSecondarySemesterAverage({ tx: [5, 7], midterm: 9, final: 6 })).toBe(6.9);
    // 54/7 = 7.714285... → 7.7
    expect(calculateSecondarySemesterAverage({ tx: [8, 5], midterm: 7, final: 9 })).toBe(7.7);
    // Đúng giá trị 1 chữ số thập phân thì giữ nguyên.
    expect(calculateSecondarySemesterAverage({ tx: [8, 8], midterm: 8, final: 8 })).toBe(8);
  });

  it("validates primary periodic scores as integer values on a 0–10 scale", () => {
    expect(isPrimaryPeriodicScoreValid(0)).toBe(true);
    expect(isPrimaryPeriodicScoreValid(10)).toBe(true);
    expect(isPrimaryPeriodicScoreValid(7.5)).toBe(false);
    expect(isPrimaryPeriodicScoreValid(10.5)).toBe(false);
    expect(isPrimaryPeriodicScoreValid(-1)).toBe(false);
  });
});
