import type { SupabaseClient } from "@supabase/supabase-js";
import {
  computeRiskScore,
  DEFAULT_RISK_CONFIG,
  calculateSecondarySemesterAverage,
  resolveTxCount,
  type RiskConfig,
  type RiskFactors,
} from "@soanday/domain";
import { resolveOrganizationId } from "./context.js";
import { HomeroomForbiddenError } from "./errors.js";
import { pageAll } from "./paged-read.js";

/**
 * Deterministic risk engine for "Học sinh cần chú ý" (docs/04 Screen 15, docs/05
 * §6). It gathers raw signals per student and runs @soanday/domain
 * computeRiskScore — AI is never involved in the number. The result is upserted
 * into homeroom_alert_cases so the case list + KPIs read a materialized value
 * that is always rebuildable from source records. Thresholds come from the
 * homeroom_settings 'alert_thresholds' override if present, else the spec
 * default config.
 */

export interface AttentionCaseRow {
  id: string;
  student_id: string;
  student_name: string;
  /** Để ảnh vẽ đúng giới tính và trùng với ảnh ở các màn khác. */
  gender: string | null;
  risk_score: number;
  risk_level: string;
  reasons: unknown[];
  status: string;
  last_calculated_at: string;
  last_action: string | null;
  /** Vài lần can thiệp gần nhất, mới trước. */
  interventions: InterventionEntry[];
}

/**
 * Một lần GVCN đã làm gì đó cho em này. Trước đây màn Cần chú ý chỉ đếm được
 * số lần ở màn Tổng quan, còn chỗ giáo viên thực sự làm việc thì không hiện gì
 * — nên người tiếp quản lớp, hay chính GVCN sau vài tuần, không biết đã gọi
 * phụ huynh chưa, đã đổi chỗ ngồi chưa.
 */
export interface InterventionEntry {
  id: string;
  action_type: string;
  note: string | null;
  status_from: string | null;
  status_to: string | null;
  performed_at: string;
}

/** How far back attendance / events are counted for the risk window (days). */
const WINDOW_DAYS = 30;

function windowStartIso(days = WINDOW_DAYS): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString();
}

async function loadRiskConfig(db: SupabaseClient, classId: string): Promise<RiskConfig> {
  // 'alert_thresholds' only overrides the level cut-points; the weighted
  // factors stay at the spec defaults so scoring stays comparable across classes.
  const { data } = await db
    .from("homeroom_settings")
    .select("value, class_id")
    .eq("key", "alert_thresholds")
    .order("class_id", { ascending: false, nullsFirst: false });
  const row = (data ?? []).find((r) => r.class_id === classId) ?? (data ?? [])[0];
  const t = row?.value as { watch?: number; medium?: number; high?: number; critical?: number } | undefined;
  if (!t) return DEFAULT_RISK_CONFIG;
  return {
    ...DEFAULT_RISK_CONFIG,
    levels: [
      { min: t.critical ?? 85, level: "critical", label: "Rất cao" },
      { min: t.high ?? 70, level: "high", label: "Cao" },
      { min: t.medium ?? 50, level: "medium", label: "Cảnh báo" },
      { min: t.watch ?? 30, level: "watch", label: "Theo dõi" },
      { min: 0, level: "low", label: "Thấp" },
    ],
  };
}

/**
 * Recalculate risk for one student (or the whole class when studentId omitted)
 * and upsert the alert cases. Only cases with a non-trivial score (>= watch
 * threshold) are kept as open cases; a student who drops below is not force
 * created. Returns the number of students processed.
 */
export async function recalculateStudentRisk(db: SupabaseClient, classId: string, studentId?: string): Promise<number> {
  const { data: { user } } = await db.auth.getUser();
  if (!user) throw new HomeroomForbiddenError();
  const organizationId = await resolveOrganizationId(db, user.id);
  const config = await loadRiskConfig(db, classId);
  const since = windowStartIso();

  // Roster
  let memberQuery = db
    .from("homeroom_class_memberships")
    .select("student_id")
    .eq("class_id", classId)
    .eq("status", "active");
  if (studentId) memberQuery = memberQuery.eq("student_id", studentId);
  const { data: members, error: memberError } = await memberQuery;
  if (memberError) throw memberError;
  const studentIds = (members ?? []).map((m) => m.student_id as string);
  if (studentIds.length === 0) return 0;

  // Gradebook columns for the class (all subjects) → per-student average
  const { data: gradebooks } = await db.from("homeroom_gradebooks").select("id, engine, annual_periods").eq("class_id", classId).eq("engine", "SECONDARY_NUMERIC");
  const gradebookIds = (gradebooks ?? []).map((g) => g.id as string);
  const txCountByGradebook = new Map((gradebooks ?? []).map((g) => [g.id as string, resolveTxCount(g.annual_periods == null ? null : Number(g.annual_periods))]));
  const columnsById = new Map<string, { id: string; gradebookId: string; kind: string; sequenceNo: number | null }>();
  let entriesByStudent = new Map<string, Map<string, number | null>>();
  if (gradebookIds.length > 0) {
    const { data: cols } = await db.from("homeroom_grade_columns").select("id, gradebook_id, kind, sequence_no, migration_status").in("gradebook_id", gradebookIds).neq("migration_status", "REVIEW_REQUIRED");
    for (const c of cols ?? []) columnsById.set(c.id as string, { id: c.id as string, gradebookId: c.gradebook_id as string, kind: String(c.kind ?? "REGULAR"), sequenceNo: c.sequence_no == null ? null : Number(c.sequence_no) });
    const columnIds = [...columnsById.keys()];
    if (columnIds.length > 0) {
      const entries = await pageAll<{ grade_column_id: string; student_id: string; score: number | null }>((from, to) =>
        db.from("homeroom_grade_entries").select("grade_column_id, student_id, score").in("grade_column_id", columnIds).in("student_id", studentIds).order("grade_column_id").order("student_id").range(from, to));
      entriesByStudent = new Map();
      for (const e of entries ?? []) {
        const scores = entriesByStudent.get(e.student_id as string) ?? new Map<string, number | null>();
        scores.set(e.grade_column_id as string, e.score == null ? null : Number(e.score));
        entriesByStudent.set(e.student_id as string, scores);
      }
    }
  }

  // Attendance within window
  const { data: sessions } = await db.from("homeroom_attendance_sessions").select("id").eq("class_id", classId).gte("attendance_date", since.slice(0, 10));
  const sessionIds = (sessions ?? []).map((s) => s.id as string);
  const attendanceByStudent = new Map<string, { unexcused: number; excused: number; late: number; early: number }>();
  if (sessionIds.length > 0) {
    const records = await pageAll<{ student_id: string; status: string }>((from, to) =>
      db.from("homeroom_attendance_records").select("student_id, status").in("session_id", sessionIds).in("student_id", studentIds).order("id").range(from, to));
    for (const r of records ?? []) {
      const s = attendanceByStudent.get(r.student_id as string) ?? { unexcused: 0, excused: 0, late: 0, early: 0 };
      if (r.status === "unexcused_absent") s.unexcused += 1;
      else if (r.status === "excused_absent") s.excused += 1;
      else if (r.status === "late") s.late += 1;
      else if (r.status === "early_leave") s.early += 1;
      attendanceByStudent.set(r.student_id as string, s);
    }
  }

  // Missing assignments
  const missingByStudent = new Map<string, number>();
  const { data: assignments } = await db.from("homeroom_assignments").select("id").eq("class_id", classId);
  const assignmentIds = (assignments ?? []).map((a) => a.id as string);
  if (assignmentIds.length > 0) {
    const { data: subs } = await db.from("homeroom_submissions").select("student_id, status").in("assignment_id", assignmentIds).in("student_id", studentIds);
    for (const s of subs ?? []) {
      if (s.status === "missing" || s.status === "late") {
        missingByStudent.set(s.student_id as string, (missingByStudent.get(s.student_id as string) ?? 0) + 1);
      }
    }
  }

  // Behavior events within window
  const behaviorByStudent = new Map<string, { minor: number; medium: number; major: number }>();
  const { data: events } = await db
    .from("homeroom_events")
    .select("student_id, category, severity")
    .eq("class_id", classId)
    .in("student_id", studentIds)
    .gte("occurred_at", since)
    .in("category", ["violation", "behavior"]);
  for (const e of events ?? []) {
    if (!e.student_id) continue;
    const b = behaviorByStudent.get(e.student_id as string) ?? { minor: 0, medium: 0, major: 0 };
    const sev = (e.severity as string) ?? "minor";
    if (sev === "major") b.major += 1;
    else if (sev === "medium") b.medium += 1;
    else b.minor += 1;
    behaviorByStudent.set(e.student_id as string, b);
  }

  // Unresolved parent contact days
  const contactDaysByStudent = new Map<string, number>();
  const { data: notifs } = await db
    .from("homeroom_parent_notification_logs")
    .select("student_id, status, created_at")
    .eq("class_id", classId)
    .in("student_id", studentIds)
    .in("status", ["draft", "queued"]);
  for (const n of notifs ?? []) {
    if (!n.student_id) continue;
    const days = Math.floor((Date.now() - new Date(n.created_at as string).getTime()) / 86400000);
    contactDaysByStudent.set(n.student_id as string, Math.max(contactDaysByStudent.get(n.student_id as string) ?? 0, days));
  }

  const watchThreshold = config.levels.find((l) => l.level === "watch")?.min ?? 30;
  let processed = 0;
  for (const sid of studentIds) {
    const cols = [...columnsById.values()];
    const scores = entriesByStudent.get(sid) ?? new Map<string, number | null>();
    const subjectAverages: number[] = [];
    for (const gradebookId of gradebookIds) {
      const subjectColumns = cols.filter((column) => column.gradebookId === gradebookId);
      const tx = subjectColumns.filter((column) => column.kind === "REGULAR").sort((a, b) => (a.sequenceNo ?? 0) - (b.sequenceNo ?? 0)).slice(0, txCountByGradebook.get(gradebookId) ?? 2);
      const midterm = subjectColumns.find((column) => column.kind === "MIDTERM");
      const final = subjectColumns.find((column) => column.kind === "FINAL");
      const subjectAverage = calculateSecondarySemesterAverage({ tx: tx.map((column) => scores.get(column.id) ?? null), midterm: midterm ? scores.get(midterm.id) ?? null : null, final: final ? scores.get(final.id) ?? null : null });
      if (subjectAverage !== null) subjectAverages.push(subjectAverage);
    }
    const average = subjectAverages.length ? subjectAverages.reduce((sum, value) => sum + value, 0) / subjectAverages.length : null;
    const att = attendanceByStudent.get(sid) ?? { unexcused: 0, excused: 0, late: 0, early: 0 };
    const beh = behaviorByStudent.get(sid) ?? { minor: 0, medium: 0, major: 0 };
    const factors: RiskFactors = {
      currentAverage: average,
      unexcusedAbsences: att.unexcused,
      excusedAbsences: att.excused,
      lateCount: att.late,
      earlyLeaveCount: att.early,
      missingAssignments: missingByStudent.get(sid) ?? 0,
      behaviorMinor: beh.minor,
      behaviorMedium: beh.medium,
      behaviorMajor: beh.major,
      unresolvedContactDays: contactDaysByStudent.get(sid) ?? 0,
    };
    const result = computeRiskScore(factors, config);

    const { data: existing } = await db.from("homeroom_alert_cases").select("id, status").eq("class_id", classId).eq("student_id", sid).maybeSingle();

    if (result.score < watchThreshold) {
      if (existing) {
        await db.from("homeroom_alert_cases").update({
          risk_score: result.score,
          risk_level: result.level,
          reasons: result.reasons,
          last_calculated_at: new Date().toISOString(),
        }).eq("id", existing.id);
      }
      processed += 1;
      continue;
    }

    await db.from("homeroom_alert_cases").upsert(
      {
        organization_id: organizationId,
        class_id: classId,
        student_id: sid,
        risk_score: result.score,
        risk_level: result.level,
        reasons: result.reasons,
        last_calculated_at: new Date().toISOString(),
        ...(existing ? {} : { status: "detected", first_detected_at: new Date().toISOString() }),
      },
      { onConflict: "class_id,student_id" },
    );
    processed += 1;
  }
  return processed;
}

export async function listAttentionCases(db: SupabaseClient, classId: string, includeResolved = false): Promise<AttentionCaseRow[]> {
  let query = db
    .from("homeroom_alert_cases")
    .select("id, student_id, risk_score, risk_level, reasons, status, last_calculated_at")
    .eq("class_id", classId)
    .order("risk_score", { ascending: false });
  if (!includeResolved) query = query.neq("status", "resolved");
  const { data, error } = await query;
  if (error) throw error;
  const cases = data ?? [];
  const ids = cases.map((c) => c.student_id as string);
  const nameById = new Map<string, string>();
  const genderById = new Map<string, string | null>();
  if (ids.length > 0) {
    const { data: students } = await db.from("homeroom_students").select("id, full_name, gender").in("id", ids);
    for (const s of students ?? []) {
      nameById.set(s.id as string, s.full_name as string);
      genderById.set(s.id as string, (s.gender as string | null) ?? null);
    }
  }
  const caseIds = cases.map((c) => c.id as string);
  const lastActionByCase = new Map<string, string>();
  const historyByCase = new Map<string, InterventionEntry[]>();
  if (caseIds.length > 0) {
    const { data: interventions } = await db
      .from("homeroom_interventions")
      .select("id, case_id, action_type, note, status_from, status_to, performed_at")
      .in("case_id", caseIds)
      .order("performed_at", { ascending: false });
    for (const i of interventions ?? []) {
      const caseId = i.case_id as string;
      if (!lastActionByCase.has(caseId)) lastActionByCase.set(caseId, i.action_type as string);
      const history = historyByCase.get(caseId) ?? [];
      // Năm dòng là đủ để biết đã làm gì mà không biến khung chi tiết thành
      // một cuộn dài; cả dòng thời gian đầy đủ nằm ở hồ sơ học sinh.
      if (history.length < 5) {
        history.push({
          id: String(i.id),
          action_type: String(i.action_type ?? ""),
          note: (i.note as string | null) ?? null,
          status_from: (i.status_from as string | null) ?? null,
          status_to: (i.status_to as string | null) ?? null,
          performed_at: String(i.performed_at),
        });
        historyByCase.set(caseId, history);
      }
    }
  }
  return cases.map((c) => ({
    id: c.id as string,
    student_id: c.student_id as string,
    student_name: nameById.get(c.student_id as string) ?? "Học sinh",
    gender: genderById.get(c.student_id as string) ?? null,
    risk_score: c.risk_score as number,
    risk_level: c.risk_level as string,
    reasons: (c.reasons as unknown[]) ?? [],
    status: c.status as string,
    last_calculated_at: c.last_calculated_at as string,
    last_action: lastActionByCase.get(c.id as string) ?? null,
    interventions: historyByCase.get(c.id as string) ?? [],
  }));
}

const ALLOWED_STATUS = ["detected", "monitoring", "intervening", "improving", "resolved"];

/** Transition a case + log an intervention row (two RLS-scoped writes). */
export async function transitionAttentionCase(db: SupabaseClient, caseId: string, nextState: string, note: string): Promise<void> {
  if (!ALLOWED_STATUS.includes(nextState)) throw new HomeroomForbiddenError("Trạng thái không hợp lệ");
  const userId = (await db.auth.getUser()).data.user?.id;
  if (!userId) throw new HomeroomForbiddenError();
  const { data: current, error: readErr } = await db.from("homeroom_alert_cases").select("status").eq("id", caseId).maybeSingle();
  if (readErr) throw readErr;
  const statusFrom = current?.status ?? null;

  const { error: intErr } = await db.from("homeroom_interventions").insert({
    case_id: caseId,
    action_type: "status_change",
    note,
    status_from: statusFrom,
    status_to: nextState,
    performed_by: userId,
  });
  if (intErr) throw intErr;

  const patch: Record<string, unknown> = { status: nextState };
  if (nextState === "resolved") patch.resolved_at = new Date().toISOString();
  const { error: updErr } = await db.from("homeroom_alert_cases").update(patch).eq("id", caseId);
  if (updErr) throw updErr;
}

export async function createIntervention(db: SupabaseClient, caseId: string, payload: { action_type: string; note?: string }): Promise<void> {
  const userId = (await db.auth.getUser()).data.user?.id;
  if (!userId) throw new HomeroomForbiddenError();
  const { error } = await db.from("homeroom_interventions").insert({
    case_id: caseId,
    action_type: payload.action_type,
    note: payload.note ?? null,
    performed_by: userId,
  });
  if (error) throw error;
}

export async function getCaseDetail(db: SupabaseClient, caseId: string) {
  const { data: caseRow, error } = await db.from("homeroom_alert_cases").select("*").eq("id", caseId).maybeSingle();
  if (error) throw error;
  if (!caseRow) return null;
  const [{ data: student }, { data: interventions }] = await Promise.all([
    db.from("homeroom_students").select("id, full_name, student_code").eq("id", caseRow.student_id).maybeSingle(),
    db.from("homeroom_interventions").select("*").eq("case_id", caseId).order("performed_at", { ascending: false }),
  ]);
  return { case: caseRow, student, interventions: interventions ?? [] };
}
