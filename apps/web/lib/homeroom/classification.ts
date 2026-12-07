import type { SupabaseClient } from "@supabase/supabase-js";
import {
  classifyLearningResult,
  compareVietnameseStudentName,
  filterSubjectsByLevel,
  normalizeEducationLevel,
  suggestConductResult,
  type ClassificationLevel,
  type ConductSuggestion,
  type SubjectResultInput,
} from "@soanday/domain";
import { getGradebook } from "./gradebook.js";
import { pageAll } from "./paged-read.js";
import { termDateRange, type Term } from "./school-year.js";
import { HomeroomNotFoundError, HomeroomValidationError } from "./errors.js";

const LEVELS: ClassificationLevel[] = ["TOT", "KHA", "DAT", "CHUA_DAT"];

export interface ClassificationSubjectCell {
  subjectId: string;
  name: string;
  mode: SubjectResultInput["mode"];
  average: number | null;
  remark: SubjectResultInput["remark"];
}

export interface ClassificationRow {
  student_id: string;
  full_name: string;
  student_code: string | null;
  subjects: ClassificationSubjectCell[];
  /** Máy tính theo Điều 9; `null` = còn môn thiếu dữ liệu. */
  computedLearning: ClassificationLevel | null;
  /** Tên các môn còn thiếu điểm/nhận xét, để GVCN biết phải nhập tiếp ở đâu. */
  missingSubjects: string[];
  conductSuggestion: ConductSuggestion;
  /** Quyết định đã lưu của GVCN; `null` = chưa chốt. */
  saved: { learning_result: ClassificationLevel | null; conduct_result: ClassificationLevel | null; note: string | null } | null;
}

export interface ClassificationView {
  class_id: string;
  school_year: string;
  term: Term;
  subjectCount: number;
  rows: ClassificationRow[];
}

function isLevel(value: unknown): value is ClassificationLevel {
  return typeof value === "string" && (LEVELS as string[]).includes(value);
}

/**
 * Bảng xếp loại một học kỳ / cả năm.
 *
 * Kết quả học tập được tính lại từ bảng điểm mỗi lần mở trang — bảng
 * `homeroom_term_classifications` chỉ lưu quyết định của GVCN, nên sửa một ô
 * điểm là cột "máy tính" tự đúng theo, còn ô đã chốt thì không bị ghi đè.
 */
export async function getTermClassification(db: SupabaseClient, classId: string, term: Term): Promise<ClassificationView> {
  const { data: cls, error: classError } = await db
    .from("homeroom_classes").select("school_year, education_level").eq("id", classId).maybeSingle();
  if (classError) throw classError;
  if (!cls) throw new HomeroomNotFoundError("Không tìm thấy lớp");
  const schoolYear = String(cls.school_year);
  const level = normalizeEducationLevel(cls.education_level);

  const { data: books, error: bookError } = await db
    .from("homeroom_gradebooks").select("subject_id")
    .eq("class_id", classId).eq("school_year", schoolYear).not("subject_id", "is", null);
  if (bookError) throw bookError;
  const openedSubjectIds = [...new Set((books ?? []).map((row) => String(row.subject_id)))];

  const { data: subjectRows, error: subjectError } = openedSubjectIds.length
    ? await db.from("subjects").select("id, name_vi").in("id", openedSubjectIds)
    : { data: [], error: null };
  if (subjectError) throw subjectError;

  // Chỉ xếp loại trên môn ĐÚNG CẤP HỌC của lớp. Màn Điểm số đã lọc danh sách
  // môn theo cấp, nên nếu ở đây lấy mọi bảng điểm đã mở thì lớp 6 bị đòi điểm
  // Tiếng Việt hay Vật lí — đúng những môn mà màn nhập điểm từ chối hiện ra.
  // Hệ quả: xếp loại không bao giờ hoàn thành được.
  const allowedRows = filterSubjectsByLevel(
    (subjectRows ?? []).map((row) => ({ id: String(row.id), name_vi: String(row.name_vi) })),
    level,
  );
  const subjectIds = allowedRows.map((row) => row.id);
  const subjectName = new Map(allowedRows.map((row) => [row.id, row.name_vi]));

  // Một bảng điểm cho mỗi môn; getGradebook đã áp đúng policy TT22 (số cột TX,
  // môn chỉ nhận xét, ĐTB cả năm ghép từ HK1/HK2) nên không tính lại ở đây.
  const gradebooks = await Promise.all(subjectIds.map((subjectId) => getGradebook(db, classId, subjectId, term)));

  const conduct = await collectConductSignals(db, classId, schoolYear, term);

  const { data: savedRows, error: savedError } = await db
    .from("homeroom_term_classifications").select("student_id, learning_result, conduct_result, note")
    .eq("class_id", classId).eq("school_year", schoolYear).eq("term", term);
  if (savedError) throw savedError;
  const savedByStudent = new Map((savedRows ?? []).map((row) => [String(row.student_id), row]));

  // Danh sách lấy thẳng từ sĩ số lớp, không lấy từ bảng điểm đầu tiên: lớp
  // chưa mở bảng điểm nào vẫn phải hiện đủ học sinh (kèm cột "chưa đủ dữ liệu").
  const { data: members, error: memberError } = await db
    .from("homeroom_class_memberships")
    .select("student_id, homeroom_students(id, full_name, student_code)")
    .eq("class_id", classId).eq("status", "active");
  if (memberError) throw memberError;
  const roster = (members ?? [])
    .map((member: Record<string, unknown>) => member.homeroom_students as { id: string; full_name: string; student_code: string | null })
    .filter(Boolean)
    .map((student) => ({ student_id: student.id, full_name: student.full_name, student_code: student.student_code }))
    .sort((a, b) => compareVietnameseStudentName(a.full_name, b.full_name, a.student_code, b.student_code));

  const rows: ClassificationRow[] = roster.map((student) => {
    const cells: ClassificationSubjectCell[] = [];
    for (let i = 0; i < gradebooks.length; i += 1) {
      const book = gradebooks[i]!;
      const subjectId = subjectIds[i]!;
      const row = book.rows.find((candidate) => candidate.student_id === student.student_id);
      const remarkOnly = book.assessment_mode === "REMARK_ONLY";
      cells.push({
        subjectId,
        name: subjectName.get(subjectId) ?? "Môn học",
        mode: remarkOnly ? "REMARK_ONLY" : "NUMERIC",
        average: remarkOnly ? null : row?.average ?? null,
        remark: remarkOnly ? (row?.result === "PASS" || row?.result === "NOT_PASS" ? row.result : null) : null,
      });
    }
    const missingSubjects = cells
      .filter((cell) => (cell.mode === "REMARK_ONLY" ? cell.remark === null : cell.average === null))
      .map((cell) => cell.name);
    const saved = savedByStudent.get(student.student_id);
    return {
      student_id: student.student_id,
      full_name: student.full_name,
      student_code: student.student_code,
      subjects: cells,
      computedLearning: classifyLearningResult(
        cells.map((cell) => ({ subjectId: cell.subjectId, mode: cell.mode, average: cell.average, remark: cell.remark })),
      ),
      missingSubjects,
      conductSuggestion: suggestConductResult(conduct.get(student.student_id) ?? { violations: 0, achievements: 0, unexcusedAbsences: 0, lateArrivals: 0 }),
      saved: saved
        ? {
          learning_result: isLevel(saved.learning_result) ? saved.learning_result : null,
          conduct_result: isLevel(saved.conduct_result) ? saved.conduct_result : null,
          note: (saved.note as string | null) ?? null,
        }
        : null,
    };
  });

  return { class_id: classId, school_year: schoolYear, term, subjectCount: subjectIds.length, rows };
}

/** Đếm vi phạm / thành tích / nghỉ không phép / đi muộn trong khoảng của kỳ. */
async function collectConductSignals(db: SupabaseClient, classId: string, schoolYear: string, term: Term) {
  const { from, to } = termDateRange(schoolYear, term);
  const signals = new Map<string, { violations: number; achievements: number; unexcusedAbsences: number; lateArrivals: number }>();
  const bump = (studentId: string, key: "violations" | "achievements" | "unexcusedAbsences" | "lateArrivals") => {
    const current = signals.get(studentId) ?? { violations: 0, achievements: 0, unexcusedAbsences: 0, lateArrivals: 0 };
    current[key] += 1;
    signals.set(studentId, current);
  };

  const [{ data: events, error: eventError }, { data: sessions, error: sessionError }] = await Promise.all([
    db.from("homeroom_events").select("student_id, category, occurred_at")
      .eq("class_id", classId).gte("occurred_at", `${from}T00:00:00Z`).lte("occurred_at", `${to}T23:59:59Z`)
      .is("reversed_event_id", null),
    db.from("homeroom_attendance_sessions").select("id")
      .eq("class_id", classId).gte("attendance_date", from).lte("attendance_date", to),
  ]);
  if (eventError) throw eventError;
  if (sessionError) throw sessionError;

  for (const event of events ?? []) {
    const studentId = event.student_id ? String(event.student_id) : null;
    if (!studentId) continue;
    if (event.category === "violation") bump(studentId, "violations");
    else if (event.category === "achievement") bump(studentId, "achievements");
  }

  const sessionIds = (sessions ?? []).map((row) => String(row.id));
  if (sessionIds.length > 0) {
    // Cả học kỳ là hàng trăm buổi × sĩ số: đọc một lượt thì PostgREST cắt ở
    // 1.000 hàng mà không báo, và bộ đếm vắng/muộn hụt đi trong im lặng.
    const records = await pageAll<{ student_id: string; status: string }>((from, to) => db
      .from("homeroom_attendance_records").select("student_id, status").in("session_id", sessionIds).order("id").range(from, to));
    for (const record of records) {
      const studentId = String(record.student_id);
      if (record.status === "unexcused_absent") bump(studentId, "unexcusedAbsences");
      else if (record.status === "late") bump(studentId, "lateArrivals");
    }
  }

  return signals;
}

export interface SaveClassificationInput {
  learning_result?: ClassificationLevel | null;
  conduct_result?: ClassificationLevel | null;
  note?: string | null;
}

/** Chốt (hoặc sửa) xếp loại cho một học sinh. Chỉ ghi những trường được gửi lên. */
export async function saveTermClassification(
  db: SupabaseClient,
  classId: string,
  studentId: string,
  term: Term,
  input: SaveClassificationInput,
): Promise<void> {
  for (const key of ["learning_result", "conduct_result"] as const) {
    const value = input[key];
    if (value !== undefined && value !== null && !isLevel(value)) {
      throw new HomeroomValidationError([{ field: key, message: "Mức xếp loại không hợp lệ" }]);
    }
  }
  const { data: cls, error: classError } = await db
    .from("homeroom_classes").select("school_year").eq("id", classId).maybeSingle();
  if (classError) throw classError;
  if (!cls) throw new HomeroomNotFoundError("Không tìm thấy lớp");

  const { data: { user } } = await db.auth.getUser();
  const payload: Record<string, unknown> = {
    class_id: classId,
    student_id: studentId,
    school_year: String(cls.school_year),
    term,
    decided_by: user?.id ?? null,
  };
  if (input.learning_result !== undefined) payload.learning_result = input.learning_result;
  if (input.conduct_result !== undefined) payload.conduct_result = input.conduct_result;
  if (input.note !== undefined) payload.note = input.note;

  const { error } = await db
    .from("homeroom_term_classifications")
    .upsert(payload, { onConflict: "class_id,student_id,school_year,term" });
  if (error) throw error;
}
