/**
 * Versioned Vietnamese assessment policy used by the homeroom gradebook.
 * Components should consume the resolved policy instead of embedding school-
 * level or coefficient rules themselves.
 */

export const ASSESSMENT_POLICY_VERSION = "VN-MOET-TT27-TT22-2026-08" as const;

export type EducationLevel = "PRIMARY" | "LOWER_SECONDARY" | "UPPER_SECONDARY";
export type AssessmentMode = "NUMERIC" | "REMARK_ONLY";
export type GradebookEngine = "PRIMARY_REMARK_LEVEL" | "SECONDARY_NUMERIC" | "SECONDARY_REMARK_ONLY";
export type AssessmentColumnKind = "REGULAR" | "MIDTERM" | "FINAL" | "PRIMARY_PERIODIC_TEST";
export type AssessmentSourceType =
  | "ORAL"
  | "WRITTEN"
  | "PRESENTATION"
  | "PRACTICE"
  | "EXPERIMENT"
  | "LEARNING_PRODUCT"
  | "SPECIALIZED_TOPIC"
  | "OTHER";

export interface ResolvedAssessmentColumn {
  key: string;
  kind: AssessmentColumnKind;
  sequenceNo: number | null;
  label: string;
  weight: number | null;
  maxScore: number;
  sourceType: AssessmentSourceType | null;
}

export interface ResolvedGradebookPolicy {
  policyVersion: string;
  educationLevel: EducationLevel;
  grade: number | null;
  annualPeriods: number | null;
  assessmentMode: AssessmentMode | "PRIMARY_REMARK_LEVEL";
  engine: GradebookEngine;
  txCount: number;
  columns: ResolvedAssessmentColumn[];
  hasSemesterAverage: boolean;
  hasAnnualAverage: boolean;
  fixedNumericTxColumns: boolean;
  numericBands: readonly string[];
  resultValues: readonly string[];
}

export interface ResolveGradebookPolicyInput {
  educationLevel: EducationLevel | Lowercase<EducationLevel>;
  grade?: number | null;
  assessmentMode?: AssessmentMode | "PRIMARY_REMARK_LEVEL" | "REMARK" | "NUMERIC";
  annualPeriods?: number | null;
  policyVersion?: string | null;
}

export function normalizeEducationLevel(value: unknown): EducationLevel | null {
  const normalized = String(value ?? "").trim().toUpperCase();
  if (normalized === "PRIMARY") return "PRIMARY";
  if (normalized === "LOWER_SECONDARY" || normalized === "LOWER-SECONDARY") return "LOWER_SECONDARY";
  if (normalized === "UPPER_SECONDARY" || normalized === "UPPER-SECONDARY") return "UPPER_SECONDARY";
  return null;
}

export function normalizeAssessmentMode(value: unknown): AssessmentMode {
  const normalized = String(value ?? "NUMERIC").trim().toUpperCase();
  return normalized === "REMARK_ONLY" || normalized === "REMARK" ? "REMARK_ONLY" : "NUMERIC";
}

/** TT22 count derived from the annual lesson periods, not teacher input. */
export function resolveTxCount(annualPeriods: number | null | undefined): number {
  const periods = Number(annualPeriods ?? 35);
  if (!Number.isFinite(periods) || periods <= 35) return 2;
  if (periods <= 70) return 3;
  return 4;
}

export function resolveGradebookPolicy(input: ResolveGradebookPolicyInput): ResolvedGradebookPolicy {
  const educationLevel = normalizeEducationLevel(input.educationLevel);
  if (!educationLevel) throw new RangeError("educationLevel must be PRIMARY, LOWER_SECONDARY, or UPPER_SECONDARY");
  const policyVersion = input.policyVersion?.trim() || ASSESSMENT_POLICY_VERSION;

  if (educationLevel === "PRIMARY") {
    return {
      policyVersion,
      educationLevel,
      grade: input.grade ?? null,
      annualPeriods: input.annualPeriods ?? null,
      assessmentMode: "PRIMARY_REMARK_LEVEL",
      engine: "PRIMARY_REMARK_LEVEL",
      txCount: 0,
      columns: [
        { key: "GHKI", kind: "PRIMARY_PERIODIC_TEST", sequenceNo: 1, label: "Giữa HKI", weight: null, maxScore: 10, sourceType: null },
        { key: "CHKI", kind: "PRIMARY_PERIODIC_TEST", sequenceNo: 2, label: "Cuối HKI", weight: null, maxScore: 10, sourceType: null },
        { key: "GHKII", kind: "PRIMARY_PERIODIC_TEST", sequenceNo: 3, label: "Giữa HKII", weight: null, maxScore: 10, sourceType: null },
        { key: "CN", kind: "PRIMARY_PERIODIC_TEST", sequenceNo: 4, label: "Cuối năm", weight: null, maxScore: 10, sourceType: null },
      ],
      hasSemesterAverage: false,
      hasAnnualAverage: false,
      fixedNumericTxColumns: false,
      numericBands: [],
      resultValues: ["EXCELLENT_COMPLETE", "COMPLETE", "NOT_COMPLETE"],
    };
  }

  const assessmentMode = normalizeAssessmentMode(input.assessmentMode);
  const txCount = assessmentMode === "REMARK_ONLY" ? 2 : resolveTxCount(input.annualPeriods);
  const engine: GradebookEngine = assessmentMode === "REMARK_ONLY" ? "SECONDARY_REMARK_ONLY" : "SECONDARY_NUMERIC";
  const columns: ResolvedAssessmentColumn[] = Array.from({ length: txCount }, (_, index) => ({
    key: `TX${index + 1}`,
    kind: "REGULAR",
    sequenceNo: index + 1,
    label: `TX${index + 1}`,
    weight: assessmentMode === "NUMERIC" ? 1 : null,
    maxScore: 10,
    sourceType: null,
  }));
  columns.push(
    { key: "GK", kind: "MIDTERM", sequenceNo: null, label: "Giữa kỳ", weight: assessmentMode === "NUMERIC" ? 2 : null, maxScore: 10, sourceType: null },
    { key: "CK", kind: "FINAL", sequenceNo: null, label: "Cuối kỳ", weight: assessmentMode === "NUMERIC" ? 3 : null, maxScore: 10, sourceType: null },
  );
  return {
    policyVersion,
    educationLevel,
    grade: input.grade ?? null,
    annualPeriods: input.annualPeriods ?? null,
    assessmentMode,
    engine,
    txCount,
    columns,
    hasSemesterAverage: assessmentMode === "NUMERIC",
    hasAnnualAverage: assessmentMode === "NUMERIC",
    fixedNumericTxColumns: false,
    numericBands: assessmentMode === "NUMERIC" ? ["<5.0", "5.0–6.4", "6.5–7.9", "8.0–10"] : [],
    resultValues: assessmentMode === "NUMERIC" ? [] : ["PASS", "NOT_PASS", "NOT_ASSESSED"],
  };
}

function validScore(score: number | null | undefined): score is number {
  return score !== null && score !== undefined && Number.isFinite(score) && score >= 0 && score <= 10;
}

/**
 * TT22/2021 Điều 9: ĐTB môn học kỳ và cả năm được làm tròn đến chữ số thập
 * phân thứ nhất. Làm tròn tại đây để mọi nơi tiêu thụ (bảng điểm, phân nhóm,
 * CSV, AI) đều dùng đúng một con số.
 */
export function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Numeric secondary averages require every policy-required input. */
export function calculateSecondarySemesterAverage(input: {
  tx: Array<number | null | undefined>;
  midterm: number | null | undefined;
  final: number | null | undefined;
}): number | null {
  if (!input.tx.length || input.tx.some((score) => !validScore(score)) || !validScore(input.midterm) || !validScore(input.final)) return null;
  const scores = input.tx as number[];
  const sum = scores.reduce((total, score) => total + score, 0);
  return roundToTenth((sum + 2 * (input.midterm as number) + 3 * (input.final as number)) / (input.tx.length + 5));
}

export function calculateSecondaryAnnualAverage(
  firstSemester: number | null | undefined,
  secondSemester: number | null | undefined,
): number | null {
  if (!validScore(firstSemester) || !validScore(secondSemester)) return null;
  return roundToTenth((firstSemester + 2 * secondSemester) / 3);
}

export function isPrimaryPeriodicScoreValid(score: number | null | undefined): boolean {
  return score !== null && score !== undefined && Number.isInteger(score) && score >= 0 && score <= 10;
}

export function isRemarkResult(value: unknown): value is "PASS" | "NOT_PASS" | "NOT_ASSESSED" {
  return value === "PASS" || value === "NOT_PASS" || value === "NOT_ASSESSED";
}

export function isPrimaryLevel(value: unknown): value is "EXCELLENT_COMPLETE" | "COMPLETE" | "NOT_COMPLETE" {
  return value === "EXCELLENT_COMPLETE" || value === "COMPLETE" || value === "NOT_COMPLETE";
}
