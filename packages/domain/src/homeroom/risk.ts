/**
 * Deterministic student risk score for "Học sinh cần chú ý" (docs/05 §6,
 * docs/04 Screen 15). AI never decides the number — it only explains it
 * afterwards. Each factor group is capped, then the caps are summed to a 0–100
 * baseline, then mapped to a level. Thresholds/weights are injectable so a
 * school can override them in settings (with an audited version), but the
 * defaults below match the spec exactly.
 */

export interface RiskConfig {
  academicCap: number;
  attendanceCap: number;
  missingCap: number;
  behaviorCap: number;
  contactCap: number;
  academic: { below5: number; band5to59: number; band6to649: number; decline: number; declineThreshold: number };
  attendance: { unexcused: number; excused: number; late: number; earlyLeave: number };
  missingPerItem: number;
  behavior: { minor: number; medium: number; major: number };
  contact: { unresolvedOver7d: number; unresolvedOver3d: number };
  levels: Array<{ min: number; level: RiskLevel; label: string }>;
}

export type RiskLevel = "low" | "watch" | "medium" | "high" | "critical";

export const DEFAULT_RISK_CONFIG: RiskConfig = {
  academicCap: 30,
  attendanceCap: 25,
  missingCap: 20,
  behaviorCap: 15,
  contactCap: 10,
  academic: { below5: 30, band5to59: 24, band6to649: 16, decline: 10, declineThreshold: 1.5 },
  attendance: { unexcused: 6, excused: 2, late: 2, earlyLeave: 1 },
  missingPerItem: 4,
  behavior: { minor: 2, medium: 5, major: 10 },
  contact: { unresolvedOver7d: 10, unresolvedOver3d: 5 },
  levels: [
    { min: 85, level: "critical", label: "Rất cao" },
    { min: 70, level: "high", label: "Cao" },
    { min: 50, level: "medium", label: "Cảnh báo" },
    { min: 30, level: "watch", label: "Theo dõi" },
    { min: 0, level: "low", label: "Thấp" },
  ],
};

export interface RiskFactors {
  /** Current class-average on 0–10 scale, or null if no grades yet. */
  currentAverage: number | null;
  /** Positive number = drop from a prior window average (e.g. 1.5 = fell 1.5). */
  averageDecline?: number;
  unexcusedAbsences: number;
  excusedAbsences: number;
  lateCount: number;
  earlyLeaveCount: number;
  missingAssignments: number;
  behaviorMinor: number;
  behaviorMedium: number;
  behaviorMajor: number;
  /** Days the oldest required, unresolved parent contact has been open (0 = none). */
  unresolvedContactDays: number;
}

export interface RiskReason {
  factor: "academic" | "attendance" | "missing" | "behavior" | "contact";
  points: number;
  detail: string;
}

export interface RiskResult {
  score: number;
  level: RiskLevel;
  levelLabel: string;
  reasons: RiskReason[];
  breakdown: Record<RiskReason["factor"], number>;
}

function cap(value: number, max: number): number {
  return Math.min(value, max);
}

export function computeRiskScore(factors: RiskFactors, config: RiskConfig = DEFAULT_RISK_CONFIG): RiskResult {
  const reasons: RiskReason[] = [];

  // Academic
  let academic = 0;
  const avg = factors.currentAverage;
  if (avg !== null) {
    if (avg < 5.0) {
      academic += config.academic.below5;
      reasons.push({ factor: "academic", points: config.academic.below5, detail: `Điểm TB ${avg.toFixed(1)} < 5.0` });
    } else if (avg < 6.0) {
      academic += config.academic.band5to59;
      reasons.push({ factor: "academic", points: config.academic.band5to59, detail: `Điểm TB ${avg.toFixed(1)} (5.0–5.9)` });
    } else if (avg < 6.5) {
      academic += config.academic.band6to649;
      reasons.push({ factor: "academic", points: config.academic.band6to649, detail: `Điểm TB ${avg.toFixed(1)} (6.0–6.49)` });
    }
  }
  if ((factors.averageDecline ?? 0) >= config.academic.declineThreshold) {
    academic += config.academic.decline;
    reasons.push({ factor: "academic", points: config.academic.decline, detail: `Điểm giảm ${(factors.averageDecline ?? 0).toFixed(1)} điểm` });
  }
  academic = cap(academic, config.academicCap);

  // Attendance
  let attendance = 0;
  attendance += factors.unexcusedAbsences * config.attendance.unexcused;
  attendance += factors.excusedAbsences * config.attendance.excused;
  attendance += factors.lateCount * config.attendance.late;
  attendance += factors.earlyLeaveCount * config.attendance.earlyLeave;
  attendance = cap(attendance, config.attendanceCap);
  if (attendance > 0) {
    reasons.push({
      factor: "attendance",
      points: attendance,
      detail: `Nghỉ KP ${factors.unexcusedAbsences}, có phép ${factors.excusedAbsences}, muộn ${factors.lateCount}, về sớm ${factors.earlyLeaveCount}`,
    });
  }

  // Missing assignments
  let missing = cap(factors.missingAssignments * config.missingPerItem, config.missingCap);
  if (missing > 0) {
    reasons.push({ factor: "missing", points: missing, detail: `${factors.missingAssignments} bài chưa nộp/quá hạn` });
  }

  // Behavior
  let behavior = 0;
  behavior += factors.behaviorMinor * config.behavior.minor;
  behavior += factors.behaviorMedium * config.behavior.medium;
  behavior += factors.behaviorMajor * config.behavior.major;
  behavior = cap(behavior, config.behaviorCap);
  if (behavior > 0) {
    reasons.push({
      factor: "behavior",
      points: behavior,
      detail: `Vi phạm: nhẹ ${factors.behaviorMinor}, vừa ${factors.behaviorMedium}, nặng ${factors.behaviorMajor}`,
    });
  }

  // Contact / intervention
  let contact = 0;
  if (factors.unresolvedContactDays > 7) {
    contact = config.contact.unresolvedOver7d;
    reasons.push({ factor: "contact", points: contact, detail: `Liên hệ PH chưa xử lý > 7 ngày` });
  } else if (factors.unresolvedContactDays > 3) {
    contact = config.contact.unresolvedOver3d;
    reasons.push({ factor: "contact", points: contact, detail: `Liên hệ PH chưa xử lý > 3 ngày` });
  }
  contact = cap(contact, config.contactCap);

  const score = Math.min(100, Math.round(academic + attendance + missing + behavior + contact));
  const levelEntry = config.levels.find((l) => score >= l.min) ?? config.levels[config.levels.length - 1]!;

  return {
    score,
    level: levelEntry.level,
    levelLabel: levelEntry.label,
    reasons,
    breakdown: { academic, attendance, missing, behavior, contact },
  };
}
