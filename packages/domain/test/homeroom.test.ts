import { describe, it, expect } from "vitest";
import {
  weightedAverage,
  normalizeScore,
  isScoreWithinRange,
  scoreDistribution,
  computeRiskScore,
  DEFAULT_RISK_CONFIG,
  rankGroups,
  rankStudents,
  clampRulePoints,
  validateAttendanceBatch,
  summarizeAttendance,
  validateStudentRows,
  parseStudentCsv,
  normalizePhone,
  normalizeGender,
  type LedgerEntry,
} from "../src/homeroom/index.js";

describe("homeroom grades", () => {
  it("normalizes onto a 0–10 scale", () => {
    expect(normalizeScore(8, 10)).toBe(8);
    expect(normalizeScore(40, 50)).toBe(8);
    expect(normalizeScore(null, 10)).toBeNull();
  });

  it("computes a weighted average over entered columns and flags provisional", () => {
    const columns = [
      { id: "a", maxScore: 10, weight: 0.2 },
      { id: "b", maxScore: 10, weight: 0.3 },
      { id: "c", maxScore: 10, weight: 0.5 },
    ];
    const full = weightedAverage(columns, [
      { columnId: "a", score: 8 },
      { columnId: "b", score: 9 },
      { columnId: "c", score: 7 },
    ]);
    expect(full.average).toBeCloseTo(0.2 * 8 + 0.3 * 9 + 0.5 * 7, 2);
    expect(full.provisional).toBe(false);

    const partial = weightedAverage(columns, [{ columnId: "a", score: 8 }]);
    // Only column a entered → its normalized score / its own weight = 8.
    expect(partial.average).toBe(8);
    expect(partial.provisional).toBe(true);
    expect(partial.enteredColumns).toBe(1);
  });

  it("validates score range", () => {
    expect(isScoreWithinRange(10, 10)).toBe(true);
    expect(isScoreWithinRange(11, 10)).toBe(false);
    expect(isScoreWithinRange(-1, 10)).toBe(false);
  });

  it("buckets a distribution", () => {
    const dist = scoreDistribution([4, 5.5, 7, 9, null]);
    expect(dist.map((b) => b.count)).toEqual([1, 1, 1, 1]);
  });
});

describe("homeroom risk score", () => {
  it("is deterministic and caps each factor group", () => {
    const result = computeRiskScore({
      currentAverage: 4.5,
      unexcusedAbsences: 10, // 60 → capped at 25
      excusedAbsences: 0,
      lateCount: 0,
      earlyLeaveCount: 0,
      missingAssignments: 100, // capped at 20
      behaviorMinor: 0,
      behaviorMedium: 0,
      behaviorMajor: 0,
      unresolvedContactDays: 0,
    });
    expect(result.breakdown.academic).toBe(30);
    expect(result.breakdown.attendance).toBe(25);
    expect(result.breakdown.missing).toBe(20);
    expect(result.score).toBe(75);
    expect(result.level).toBe("high");
  });

  it("maps score bands to levels", () => {
    const low = computeRiskScore({
      currentAverage: 9,
      unexcusedAbsences: 0, excusedAbsences: 0, lateCount: 0, earlyLeaveCount: 0,
      missingAssignments: 0, behaviorMinor: 0, behaviorMedium: 0, behaviorMajor: 0,
      unresolvedContactDays: 0,
    });
    expect(low.score).toBe(0);
    expect(low.level).toBe("low");
  });

  it("adds a decline factor when the average drops past the threshold", () => {
    const r = computeRiskScore(
      {
        currentAverage: 7, averageDecline: 1.5,
        unexcusedAbsences: 0, excusedAbsences: 0, lateCount: 0, earlyLeaveCount: 0,
        missingAssignments: 0, behaviorMinor: 0, behaviorMedium: 0, behaviorMajor: 0,
        unresolvedContactDays: 0,
      },
      DEFAULT_RISK_CONFIG,
    );
    expect(r.breakdown.academic).toBe(10);
  });
});

describe("homeroom competition", () => {
  const entries: LedgerEntry[] = [
    { id: "1", targetScope: "group", studentId: null, groupId: "g1", pointsDelta: 10, occurredAt: "2026-08-01", reversedEventId: null },
    { id: "2", targetScope: "group", studentId: null, groupId: "g1", pointsDelta: -2, occurredAt: "2026-08-02", reversedEventId: null },
    { id: "3", targetScope: "group", studentId: null, groupId: "g2", pointsDelta: 5, occurredAt: "2026-08-02", reversedEventId: null },
    { id: "4", targetScope: "student", studentId: "s1", groupId: null, pointsDelta: 5, occurredAt: "2026-08-03", reversedEventId: null },
    { id: "5", targetScope: "group", studentId: null, groupId: "g1", pointsDelta: 10, occurredAt: "2026-08-04", reversedEventId: "1" },
  ];

  it("ranks groups from the ledger, excluding reversed events", () => {
    const ranking = rankGroups(entries);
    // g1: event 1 (reversed) and event 5 (reversal) both excluded → only -2 remains.
    expect(ranking[0]!.id).toBe("g2");
    expect(ranking[0]!.total).toBe(5);
    expect(ranking.find((r) => r.id === "g1")!.total).toBe(-2);
  });

  it("ranks students", () => {
    const ranking = rankStudents(entries);
    expect(ranking).toEqual([{ id: "s1", total: 5, eventCount: 1 }]);
  });

  it("clamps rule points", () => {
    expect(clampRulePoints(50, null, 10)).toBe(10);
    expect(clampRulePoints(-50, -10, null)).toBe(-10);
  });
});

describe("homeroom attendance", () => {
  it("downgrades a late with no minutes to present", () => {
    const { normalized } = validateAttendanceBatch([
      { studentId: "s1", status: "late", lateMinutes: 0 },
    ]);
    expect(normalized[0]!.status).toBe("present");
  });

  it("flags excused absence with no reason and no approved leave", () => {
    const { issues } = validateAttendanceBatch([
      { studentId: "s1", status: "excused_absent" },
    ]);
    expect(issues).toHaveLength(1);
  });

  it("flags duplicate students", () => {
    const { issues } = validateAttendanceBatch([
      { studentId: "s1", status: "present" },
      { studentId: "s1", status: "present" },
    ]);
    expect(issues[0]!.message).toMatch(/Trùng/);
  });

  it("summarizes present rate counting late/early-leave as attended", () => {
    const summary = summarizeAttendance(["present", "present", "late", "unexcused_absent"]);
    expect(summary.presentRate).toBeCloseTo(3 / 4, 5);
    expect(summary.unexcusedAbsent).toBe(1);
  });
});

describe("homeroom student import", () => {
  it("parses a CSV with Vietnamese headers", () => {
    const rows = parseStudentCsv("Họ tên,Mã HS,Giới tính\nNguyễn Văn A,MS001,Nam\n");
    expect(rows[0]!.full_name).toBe("Nguyễn Văn A");
    expect(rows[0]!.student_code).toBe("MS001");
    expect(rows[0]!.gender).toBe("Nam");
  });

  it("normalizes phone and gender", () => {
    expect(normalizePhone("0900 000 000")).toBe("0900000000");
    expect(normalizeGender("Nữ")).toBe("female");
  });

  it("flags duplicate codes, missing names and invalid contact info", () => {
    const result = validateStudentRows(
      [
        { full_name: "A", student_code: "MS0", email: "bad", phone: "0900 000 000" },
        { full_name: "", student_code: "MS1" },
        { full_name: "D", student_code: "MS1" },
        { full_name: "C", student_code: "MS2" },
        { full_name: "Valid Student", student_code: "MS9", email: "ok@example.test", phone: "0900000000" },
      ],
      new Set(["MS2"]),
    );
    expect(result.rows[0]!.errors).toContain("Email không hợp lệ");
    expect(result.rows[1]!.errors).toContain("Thiếu họ tên");
    expect(result.rows[2]!.errors.some((e) => e.includes("Trùng mã HS"))).toBe(true);
    expect(result.rows[3]!.errors).toContain("Mã HS đã tồn tại trong hệ thống");
    expect(result.validCount).toBe(1);
  });
});
