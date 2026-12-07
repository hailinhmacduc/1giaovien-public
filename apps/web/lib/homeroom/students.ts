import type { SupabaseClient } from "@supabase/supabase-js";
import {
  calculateSecondarySemesterAverage,
  resolveTxCount,
  summarizeAttendance,
  type AttendanceStatus,
  type StudentProfileInput,
} from "@soanday/domain";
import { HomeroomForbiddenError, HomeroomNotFoundError, HomeroomValidationError } from "./errors.js";
import { pageAll, readGradeEntries } from "./paged-read.js";

/**
 * Students screen (docs/04 Screen 02) + 360° profile (Screen 11). The list view
 * builds every per-student aggregate with a handful of bulk queries and
 * in-memory joins (no N+1). A student is org-scoped and linked to the class via
 * homeroom_class_memberships — never duplicated per screen (docs/05 §1).
 */

export interface StudentRow {
  id: string;
  full_name: string;
  student_code: string | null;
  gender: string | null;
  status: string;
  group_name: string | null;
  role_label: string | null;
  role_code: string | null;
  attendance_rate: number | null; // 0–1
  grade_average: number | null;
  risk_level: string | null;
}

const ROLE_LABELS: Record<string, string> = {
  lop_truong: "Lớp trưởng",
  lop_pho_hoc_tap: "Lớp phó học tập",
  lop_pho_lao_dong: "Lớp phó lao động",
  bi_thu: "Bí thư",
  to_truong: "Tổ trưởng",
};

function numericSemesterAverage(columns: Array<{ id: string; kind: string; sequence_no: number | null }>, scores: Map<string, number | null>, annualPeriods: number | null): number | null {
  const tx = columns.filter((column) => column.kind === "REGULAR").sort((a, b) => (a.sequence_no ?? 0) - (b.sequence_no ?? 0)).slice(0, resolveTxCount(annualPeriods));
  const midterm = columns.find((column) => column.kind === "MIDTERM");
  const final = columns.find((column) => column.kind === "FINAL");
  return calculateSecondarySemesterAverage({ tx: tx.map((column) => scores.get(column.id) ?? null), midterm: midterm ? scores.get(midterm.id) ?? null : null, final: final ? scores.get(final.id) ?? null : null });
}

export function roleLabel(code: string | null): string | null {
  if (!code) return null;
  return ROLE_LABELS[code] ?? code;
}

/** Bulk-loads the roster with aggregates. Filters are applied in memory. */
export async function listStudents(db: SupabaseClient, classId: string, studentId?: string): Promise<StudentRow[]> {
  let membershipQuery = db
    .from("homeroom_class_memberships")
    .select("student_id, status, homeroom_students(id, full_name, student_code, gender, status)")
    .eq("class_id", classId)
    .eq("status", "active");
  if (studentId) membershipQuery = membershipQuery.eq("student_id", studentId);
  const { data: memberships, error } = await membershipQuery;
  if (error) throw error;

  const students = (memberships ?? [])
    .map((m) => m.homeroom_students as unknown as { id: string; full_name: string; student_code: string | null; gender: string | null; status: string } | null)
    .filter((s): s is NonNullable<typeof s> => s !== null);
  const studentIds = students.map((s) => s.id);
  if (studentIds.length === 0) return [];

  const [groupsRes, groupMembersRes, rolesRes, casesRes, gradebookRes, sessionsRes] = await Promise.all([
    db.from("homeroom_groups").select("id, name").eq("class_id", classId),
    db.from("homeroom_group_memberships").select("student_id, group_id").is("ended_at", null).in("student_id", studentIds),
    db.from("homeroom_role_assignments").select("student_id, role_code").eq("class_id", classId).is("ended_at", null),
    db.from("homeroom_alert_cases").select("student_id, risk_level, status").eq("class_id", classId).neq("status", "resolved"),
    db.from("homeroom_gradebooks").select("id, engine, annual_periods").eq("class_id", classId).order("created_at").limit(1).maybeSingle(),
    db.from("homeroom_attendance_sessions").select("id").eq("class_id", classId),
  ]);

  // Every aggregate read is load-bearing: a failed one must fail the request,
  // not silently empty badges (Tổ, Chức vụ, rủi ro) and filters for all students.
  for (const res of [groupsRes, groupMembersRes, rolesRes, casesRes, gradebookRes, sessionsRes]) {
    if (res.error) throw res.error;
  }

  const groupNameById = new Map((groupsRes.data ?? []).map((g) => [g.id as string, g.name as string]));
  const groupByStudent = new Map((groupMembersRes.data ?? []).map((m) => [m.student_id as string, groupNameById.get(m.group_id as string) ?? null]));
  const roleByStudent = new Map((rolesRes.data ?? []).map((r) => [r.student_id as string, r.role_code as string]));
  const riskByStudent = new Map((casesRes.data ?? []).map((c) => [c.student_id as string, c.risk_level as string]));

  // Grade averages from the primary gradebook.
  const gradeAvgByStudent = new Map<string, number | null>();
  const gradebookId = gradebookRes.data?.id as string | undefined;
  if (gradebookId && gradebookRes.data?.engine === "SECONDARY_NUMERIC") {
    const { data: columns, error: columnsError } = await db.from("homeroom_grade_columns").select("id, kind, sequence_no").eq("gradebook_id", gradebookId).neq("migration_status", "REVIEW_REQUIRED");
    if (columnsError) throw columnsError;
    const cols = (columns ?? []).map((column) => ({ id: column.id as string, kind: String(column.kind ?? "REGULAR"), sequence_no: column.sequence_no == null ? null : Number(column.sequence_no) }));
    if (cols.length > 0) {
      const colIds = cols.map((column) => column.id);
      const entries = await readGradeEntries(db, colIds);
      const byStudent = new Map<string, Map<string, number | null>>();
      for (const e of entries ?? []) {
        const scores = byStudent.get(e.student_id as string) ?? new Map<string, number | null>();
        scores.set(e.grade_column_id as string, e.score === null ? null : Number(e.score));
        byStudent.set(e.student_id as string, scores);
      }
      for (const sid of studentIds) {
        gradeAvgByStudent.set(sid, numericSemesterAverage(cols, byStudent.get(sid) ?? new Map(), gradebookRes.data?.annual_periods == null ? null : Number(gradebookRes.data.annual_periods)));
      }
    }
  }

  // Attendance rate per student across the class's sessions.
  const attendanceRateByStudent = new Map<string, number | null>();
  const sessionIds = (sessionsRes.data ?? []).map((s) => s.id as string);
  if (sessionIds.length > 0) {
    const records = await pageAll<{ student_id: string; status: string }>((from, to) =>
      db.from("homeroom_attendance_records").select("student_id, status").in("session_id", sessionIds).order("id").range(from, to));
    const byStudent = new Map<string, AttendanceStatus[]>();
    for (const r of records ?? []) {
      const arr = byStudent.get(r.student_id as string) ?? [];
      arr.push(r.status as AttendanceStatus);
      byStudent.set(r.student_id as string, arr);
    }
    for (const sid of studentIds) {
      const list = byStudent.get(sid);
      attendanceRateByStudent.set(sid, list && list.length > 0 ? summarizeAttendance(list).presentRate : null);
    }
  }

  return students.map((s) => ({
    id: s.id,
    full_name: s.full_name,
    student_code: s.student_code,
    gender: s.gender,
    status: s.status,
    group_name: groupByStudent.get(s.id) ?? null,
    role_label: roleLabel(roleByStudent.get(s.id) ?? null),
    role_code: roleByStudent.get(s.id) ?? null,
    attendance_rate: attendanceRateByStudent.get(s.id) ?? null,
    grade_average: gradeAvgByStudent.get(s.id) ?? null,
    risk_level: riskByStudent.get(s.id) ?? null,
  }));
}

interface StudentProfileRpcPayload {
  full_name: string;
  student_code: string | null;
  gender: StudentProfileInput["gender"];
  date_of_birth: string | null;
  email: string | null;
  phone: string | null;
  nickname: string | null;
  identifying_features: string | null;
  contact_address: string | null;
  ethnicity: string | null;
  birth_place: string | null;
  permanent_address: string | null;
  father_name: string | null;
  father_occupation: string | null;
  mother_name: string | null;
  mother_occupation: string | null;
  health_note: string | null;
  policy_group: string | null;
  youth_union_status: string | null;
  group_id: string | null;
  guardians: Array<{
    id?: string;
    full_name: string;
    relationship: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    preferred_channel: string | null;
    is_primary: boolean;
    is_emergency: boolean;
  }>;
}

function toStudentProfileRpcPayload(input: StudentProfileInput): StudentProfileRpcPayload {
  return {
    full_name: input.fullName,
    student_code: input.studentCode,
    gender: input.gender,
    date_of_birth: input.dateOfBirth,
    email: input.email,
    phone: input.phone,
    nickname: input.nickname,
    identifying_features: input.identifyingFeatures,
    contact_address: input.contactAddress,
    ethnicity: input.ethnicity,
    birth_place: input.birthPlace,
    permanent_address: input.permanentAddress,
    father_name: input.fatherName,
    father_occupation: input.fatherOccupation,
    mother_name: input.motherName,
    mother_occupation: input.motherOccupation,
    health_note: input.healthNote,
    policy_group: input.policyGroup,
    youth_union_status: input.youthUnionStatus,
    group_id: input.groupId,
    guardians: input.guardians.map((guardian) => ({
      ...(guardian.id === undefined ? {} : { id: guardian.id }),
      full_name: guardian.fullName,
      relationship: guardian.relationship,
      phone: guardian.phone,
      email: guardian.email,
      address: guardian.address,
      preferred_channel: guardian.preferredChannel,
      is_primary: guardian.isPrimary,
      is_emergency: guardian.isEmergency,
    })),
  };
}

function mapStudentRpcError(error: unknown): never {
  const code = typeof error === "object" && error !== null && "code" in error
    ? (error as { code?: unknown }).code
    : undefined;
  if (code === "23505") {
    throw new HomeroomValidationError([{ field: "student_code", message: "Mã học sinh đã tồn tại" }]);
  }
  if (code === "22023") {
    throw new HomeroomValidationError([{ field: "profile", message: "Dữ liệu học sinh không hợp lệ" }]);
  }
  if (code === "23503") {
    throw new HomeroomValidationError([{ field: "guardians", message: "Phụ huynh đã có đơn xin nghỉ hoặc tin nhắn trong sổ nên không xoá được" }]);
  }
  if (code === "42501") {
    throw new HomeroomForbiddenError();
  }
  if (code === "P0002") {
    throw new HomeroomNotFoundError();
  }
  throw error;
}

/** Adds a complete student profile through the manager-gated atomic RPC. */
export async function addStudent(db: SupabaseClient, classId: string, input: StudentProfileInput): Promise<string> {
  const { data, error } = await db.rpc("homeroom_add_student", {
    p_class_id: classId,
    p_profile: toStudentProfileRpcPayload(input),
  });
  if (error) mapStudentRpcError(error);
  if (typeof data !== "string") throw new Error("homeroom_add_student returned an invalid student id");
  return data;
}

/** Saves a complete profile through the manager-gated atomic RPC. */
export async function saveStudentProfile(db: SupabaseClient, classId: string, studentId: string, input: StudentProfileInput): Promise<void> {
  const { error } = await db.rpc("homeroom_save_student_profile", {
    p_class_id: classId,
    p_student_id: studentId,
    p_profile: toStudentProfileRpcPayload(input),
  });
  if (error) mapStudentRpcError(error);
}

/** Ends the class membership (keeps the student + history). */
export async function archiveStudentMembership(db: SupabaseClient, classId: string, studentId: string): Promise<void> {
  const { error } = await db
    .from("homeroom_class_memberships")
    .update({ status: "left", left_at: new Date().toISOString().slice(0, 10) })
    .eq("class_id", classId)
    .eq("student_id", studentId);
  if (error) throw error;
}

export async function importStudentsToClass(db: SupabaseClient, classId: string, rows: unknown[]): Promise<number> {
  const { data, error } = await db.rpc("homeroom_import_students", { p_class_id: classId, p_rows: rows });
  if (error) throw error;
  return (data as { imported?: number })?.imported ?? 0;
}

export interface StudentProfile {
  student: { id: string; full_name: string; student_code: string | null; gender: string | null; date_of_birth: string | null; email: string | null; phone: string | null; nickname: string | null; identifying_features: string | null; contact_address: string | null; ethnicity: string | null; birth_place: string | null; permanent_address: string | null; father_name: string | null; father_occupation: string | null; mother_name: string | null; mother_occupation: string | null; health_note: string | null; policy_group: string | null; youth_union_status: string | null; photo_path: string | null; status: string };
  group_id: string | null;
  group_name: string | null;
  role_label: string | null;
  guardians: Array<{ id: string; full_name: string; relationship: string | null; phone: string | null; email: string | null; address: string | null; preferred_channel: string | null; is_primary: boolean; is_emergency: boolean }>;
  grade_average: number | null;
  attendance: ReturnType<typeof summarizeAttendance> | null;
  recent_events: Array<{ id: string; category: string; description: string | null; occurred_at: string; points_delta: number | null }>;
  alert: { risk_level: string; risk_score: number; status: string } | null;
}

/** Aggregated 360° read model (docs/04 Screen 11). One orchestration, lazy heavy tabs left to the UI. */
/**
 * Gán hoặc gỡ chức vụ ban cán sự. Bảng `homeroom_role_assignments` đã có sẵn
 * nhưng chưa có đường ghi nào, nên cột "Chức vụ" trong danh sách luôn trống.
 * Một học sinh giữ nhiều nhất một chức vụ đang hiệu lực trong lớp.
 */
export async function assignClassRole(
  db: SupabaseClient,
  classId: string,
  studentId: string,
  roleCode: string | null,
): Promise<void> {
  const closed = await db
    .from("homeroom_role_assignments")
    .update({ ended_at: new Date().toISOString() })
    .eq("class_id", classId)
    .eq("student_id", studentId)
    .is("ended_at", null);
  if (closed.error) throw closed.error;
  if (!roleCode) return;

  const inserted = await db
    .from("homeroom_role_assignments")
    .insert({ class_id: classId, student_id: studentId, role_code: roleCode });
  if (inserted.error) throw inserted.error;
}

export async function getStudentProfile(db: SupabaseClient, classId: string, studentId: string): Promise<StudentProfile> {
  const { data: membership, error } = await db
    .from("homeroom_class_memberships")
    .select("student_id, homeroom_students(id, full_name, student_code, gender, date_of_birth, email, phone, nickname, identifying_features, contact_address, ethnicity, birth_place, permanent_address, father_name, father_occupation, mother_name, mother_occupation, health_note, policy_group, youth_union_status, photo_path, status)")
    .eq("class_id", classId)
    .eq("student_id", studentId)
    .eq("status", "active")
    .is("left_at", null)
    .maybeSingle();
  if (error) throw error;
  const student = membership?.homeroom_students as StudentProfile["student"] | null | undefined;
  if (!student) throw new HomeroomNotFoundError("Không tìm thấy học sinh");

  const [guardiansRes, groupRes, roleRes, eventsRes, caseRes, sessionsRes] = await Promise.all([
    db.from("homeroom_guardians").select("id, full_name, relationship, phone, email, address, preferred_channel, is_primary, is_emergency").eq("student_id", studentId),
    db.from("homeroom_group_memberships").select("group_id, homeroom_groups!inner(name)").eq("student_id", studentId).is("ended_at", null).eq("homeroom_groups.class_id", classId).maybeSingle(),
    db.from("homeroom_role_assignments").select("role_code").eq("class_id", classId).eq("student_id", studentId).is("ended_at", null).maybeSingle(),
    db.from("homeroom_events").select("id, category, description, occurred_at, points_delta").eq("class_id", classId).eq("student_id", studentId).order("occurred_at", { ascending: false }).limit(15),
    db.from("homeroom_alert_cases").select("risk_level, risk_score, status").eq("class_id", classId).eq("student_id", studentId).maybeSingle(),
    db.from("homeroom_attendance_sessions").select("id").eq("class_id", classId),
  ]);
  for (const res of [guardiansRes, groupRes, roleRes, eventsRes, caseRes, sessionsRes]) {
    if (res.error) throw res.error;
  }

  // Attendance summary
  let attendance: StudentProfile["attendance"] = null;
  const sessionIds = (sessionsRes.data ?? []).map((s) => s.id as string);
  if (sessionIds.length > 0) {
    const { data: records, error: recordsError } = await db.from("homeroom_attendance_records").select("status").eq("student_id", studentId).in("session_id", sessionIds);
    if (recordsError) throw recordsError;
    if (records && records.length > 0) attendance = summarizeAttendance(records.map((r) => r.status as AttendanceStatus));
  }

  // Grade average (primary gradebook)
  let grade_average: number | null = null;
  const { data: gradebook, error: gradebookError } = await db.from("homeroom_gradebooks").select("id, engine, annual_periods").eq("class_id", classId).order("created_at").limit(1).maybeSingle();
  if (gradebookError) throw gradebookError;
  if (gradebook?.id && gradebook.engine === "SECONDARY_NUMERIC") {
    const { data: columns, error: columnsError } = await db.from("homeroom_grade_columns").select("id, kind, sequence_no").eq("gradebook_id", gradebook.id).neq("migration_status", "REVIEW_REQUIRED");
    if (columnsError) throw columnsError;
    const cols = (columns ?? []).map((column) => ({ id: column.id as string, kind: String(column.kind ?? "REGULAR"), sequence_no: column.sequence_no == null ? null : Number(column.sequence_no) }));
    if (cols.length > 0) {
      const { data: entries, error: entriesError } = await db.from("homeroom_grade_entries").select("grade_column_id, score").eq("student_id", studentId).in("grade_column_id", cols.map((column) => column.id));
      if (entriesError) throw entriesError;
      const scores = new Map<string, number | null>((entries ?? []).map((entry) => [entry.grade_column_id as string, entry.score === null ? null : Number(entry.score)]));
      grade_average = numericSemesterAverage(cols, scores, gradebook.annual_periods == null ? null : Number(gradebook.annual_periods));
    }
  }

  const groupName = (groupRes.data?.homeroom_groups as unknown as { name: string } | null)?.name ?? null;

  return {
    student: student as StudentProfile["student"],
    group_id: (groupRes.data?.group_id as string | null | undefined) ?? null,
    group_name: groupName,
    role_label: roleLabel((roleRes.data?.role_code as string) ?? null),
    guardians: (guardiansRes.data ?? []) as StudentProfile["guardians"],
    grade_average,
    attendance,
    recent_events: (eventsRes.data ?? []) as StudentProfile["recent_events"],
    alert: (caseRes.data as StudentProfile["alert"]) ?? null,
  };
}
