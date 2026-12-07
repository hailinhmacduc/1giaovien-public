import type { SupabaseClient } from "@supabase/supabase-js";
import { CLASSIFICATION_LABELS, compareVietnameseStudentName } from "@soanday/domain";
import { getTermClassification } from "./classification.js";
import { getMeeting, getMeetings, PARENT_ATTENDANCE_OPTIONS } from "./meetings.js";
import { termLabel, type Term } from "./school-year.js";
import { HomeroomNotFoundError } from "./errors.js";

export type PrintableSheet = "danh-sach" | "xep-loai" | "bien-ban";

export const PRINTABLE_SHEETS: Array<{ value: PrintableSheet; label: string }> = [
  { value: "danh-sach", label: "Danh sách lớp (sơ yếu lý lịch)" },
  { value: "xep-loai", label: "Bảng xếp loại cuối kỳ" },
  { value: "bien-ban", label: "Biên bản họp phụ huynh" },
];

export interface PrintableHeader {
  schoolName: string | null;
  teacherName: string | null;
  className: string;
  schoolYear: string;
  title: string;
  subtitle: string | null;
}

export interface PrintableTable {
  columns: string[];
  /** Cột nào canh trái (tên, địa chỉ); còn lại canh giữa. */
  leftAlignedColumns: number[];
  rows: string[][];
}

export interface Printable {
  sheet: PrintableSheet;
  header: PrintableHeader;
  table: PrintableTable;
  /** Đoạn văn in phía trên bảng (nội dung + biên bản buổi họp). */
  sections?: Array<{ heading: string; body: string }>;
}

const POLICY_LABELS: Record<string, string> = {
  none: "Không", poor: "Hộ nghèo", near_poor: "Cận nghèo",
  disability: "Khuyết tật", martyr_child: "Con liệt sĩ", other: "Khác",
};
const YOUTH_LABELS: Record<string, string> = { none: "—", doi_vien: "Đội viên", doan_vien: "Đoàn viên" };

/** ISO `YYYY-MM-DD` → `dd/mm/yyyy`; ô trống in dấu gạch để bản giấy không bị hụt. */
function viDate(value: string | null | undefined): string {
  if (!value) return "";
  const [year, month, day] = value.slice(0, 10).split("-");
  return year && month && day ? `${day}/${month}/${year}` : value;
}

function lookup(map: Record<string, string>, value: string | null | undefined): string {
  return value ? map[value] ?? value : "";
}

async function loadHeader(db: SupabaseClient, classId: string, title: string, subtitle: string | null): Promise<PrintableHeader> {
  const [{ data: cls, error: classError }, { data: { user } }] = await Promise.all([
    db.from("homeroom_classes").select("name, school_year").eq("id", classId).maybeSingle(),
    db.auth.getUser(),
  ]);
  if (classError) throw classError;
  if (!cls) throw new HomeroomNotFoundError("Không tìm thấy lớp");

  let schoolName: string | null = null;
  let teacherName: string | null = null;
  if (user) {
    const { data: profile } = await db.from("teacher_profiles").select("full_name, school").eq("user_id", user.id).maybeSingle();
    schoolName = (profile?.school as string | null) ?? null;
    teacherName = (profile?.full_name as string | null) ?? null;
  }
  return { schoolName, teacherName, className: String(cls.name), schoolYear: String(cls.school_year), title, subtitle };
}

/** Danh sách lớp kèm sơ yếu lý lịch — mẫu nhà trường yêu cầu đầu năm. */
export async function getRosterPrintable(db: SupabaseClient, classId: string): Promise<Printable> {
  const header = await loadHeader(db, classId, "DANH SÁCH HỌC SINH", null);
  const { data: members, error } = await db
    .from("homeroom_class_memberships")
    .select("homeroom_students(full_name, student_code, gender, date_of_birth, ethnicity, birth_place, permanent_address, father_name, mother_name, phone, policy_group, youth_union_status)")
    .eq("class_id", classId).eq("status", "active");
  if (error) throw error;

  const students = (members ?? [])
    .map((member: Record<string, unknown>) => member.homeroom_students as Record<string, string | null> | null)
    .filter((student): student is Record<string, string | null> => Boolean(student))
    .sort((a, b) => compareVietnameseStudentName(a.full_name ?? "", b.full_name ?? "", a.student_code, b.student_code));

  return {
    sheet: "danh-sach",
    header,
    table: {
      columns: ["TT", "Họ và tên", "Giới tính", "Ngày sinh", "Dân tộc", "Nơi sinh", "Hộ khẩu thường trú", "Họ tên cha", "Họ tên mẹ", "Điện thoại", "Diện CS", "Đội/Đoàn"],
      leftAlignedColumns: [1, 5, 6, 7, 8],
      rows: students.map((student, index) => [
        String(index + 1),
        student.full_name ?? "",
        student.gender === "female" ? "Nữ" : student.gender === "male" ? "Nam" : "",
        viDate(student.date_of_birth),
        student.ethnicity ?? "",
        student.birth_place ?? "",
        student.permanent_address ?? "",
        student.father_name ?? "",
        student.mother_name ?? "",
        student.phone ?? "",
        lookup(POLICY_LABELS, student.policy_group),
        lookup(YOUTH_LABELS, student.youth_union_status),
      ]),
    },
  };
}

/** Bảng xếp loại cuối kỳ; in đúng mức GVCN đã chốt, chưa chốt thì lấy mức máy tính. */
export async function getClassificationPrintable(db: SupabaseClient, classId: string, term: Term): Promise<Printable> {
  const view = await getTermClassification(db, classId, term);
  const header = await loadHeader(db, classId, "BẢNG XẾP LOẠI HỌC SINH", termLabel(term));
  return {
    sheet: "xep-loai",
    header,
    table: {
      columns: ["TT", "Họ và tên", "Mã HS", "Kết quả học tập", "Kết quả rèn luyện", "Ghi chú"],
      leftAlignedColumns: [1, 5],
      rows: view.rows.map((row, index) => [
        String(index + 1),
        row.full_name,
        row.student_code ?? "",
        row.saved?.learning_result
          ? CLASSIFICATION_LABELS[row.saved.learning_result]
          : row.computedLearning ? CLASSIFICATION_LABELS[row.computedLearning] : "",
        row.saved?.conduct_result ? CLASSIFICATION_LABELS[row.saved.conduct_result] : "",
        row.saved?.note ?? "",
      ]),
    },
  };
}

/** Biên bản một buổi họp phụ huynh kèm bảng điểm danh phụ huynh. */
export async function getMeetingPrintable(db: SupabaseClient, classId: string, meetingId: string): Promise<Printable> {
  const meeting = await getMeeting(db, meetingId);
  if (!meeting) throw new HomeroomNotFoundError("Không tìm thấy buổi họp");
  const header = await loadHeader(db, classId, "BIÊN BẢN HỌP PHỤ HUYNH", `${meeting.title ?? "Họp phụ huynh"} — ngày ${viDate(meeting.meeting_date)}`);

  const { data: members, error } = await db
    .from("homeroom_class_memberships")
    .select("homeroom_students(id, full_name, student_code)")
    .eq("class_id", classId).eq("status", "active");
  if (error) throw error;

  const attendanceLabel = (studentId: string) =>
    PARENT_ATTENDANCE_OPTIONS.find((option) => option.value === meeting.attendance[studentId])?.label ?? "";

  const roster = (members ?? [])
    .map((member: Record<string, unknown>) => member.homeroom_students as { id: string; full_name: string; student_code: string | null } | null)
    .filter((student): student is { id: string; full_name: string; student_code: string | null } => Boolean(student))
    .sort((a, b) => compareVietnameseStudentName(a.full_name, b.full_name, a.student_code, b.student_code));

  return {
    sheet: "bien-ban",
    header,
    sections: [
      { heading: "Nội dung", body: meeting.agenda ?? "" },
      { heading: "Biên bản", body: meeting.minutes ?? "" },
    ],
    table: {
      columns: ["TT", "Họ và tên học sinh", "Phụ huynh dự họp", "Chữ ký"],
      leftAlignedColumns: [1],
      rows: roster.map((student, index) => [String(index + 1), student.full_name, attendanceLabel(student.id), ""]),
    },
  };
}

export async function getPrintable(
  db: SupabaseClient,
  classId: string,
  sheet: PrintableSheet,
  term: Term,
  meetingId?: string | null,
): Promise<Printable> {
  if (sheet === "bien-ban") {
    // Chọn biểu mẫu biên bản từ trang In mà chưa kèm buổi họp thì lấy buổi gần
    // nhất, thay vì báo lỗi giữa trang.
    const resolved = meetingId ?? (await getMeetings(db, classId)).meetings[0]?.id ?? null;
    if (!resolved) throw new HomeroomNotFoundError("Lớp chưa có buổi họp phụ huynh nào để in biên bản");
    return getMeetingPrintable(db, classId, resolved);
  }
  return sheet === "xep-loai" ? getClassificationPrintable(db, classId, term) : getRosterPrintable(db, classId);
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Bản Word (.doc). Word mở được HTML kèm khai báo Office nên không cần thư viện
 * .docx — giáo viên tải về là sửa/ký được ngay, giữ đúng dấu tiếng Việt bằng
 * meta charset utf-8.
 */
export function renderPrintableDoc(printable: Printable): string {
  const { header, table } = printable;
  const head = table.columns.map((column) => `<th>${escapeHtml(column)}</th>`).join("");
  const body = table.rows
    .map((row) => `<tr>${row.map((cell, index) => `<td${table.leftAlignedColumns.includes(index) ? "" : ' align="center"'}>${escapeHtml(cell)}</td>`).join("")}</tr>`)
    .join("");
  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><title>${escapeHtml(header.title)}</title>
<style>
  body { font-family: "Times New Roman", serif; font-size: 12pt; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #000; padding: 4pt 6pt; font-size: 11pt; }
  th { background: #eee; }
  .doc-head { text-align: center; }
  .doc-meta { margin: 6pt 0 12pt; }
  .doc-sign { margin-top: 24pt; text-align: right; }
</style></head>
<body>
  <p class="doc-head"><strong>${escapeHtml(header.schoolName ?? "")}</strong></p>
  <p class="doc-head"><strong>${escapeHtml(header.title)}</strong></p>
  <p class="doc-head">Lớp ${escapeHtml(header.className)} — Năm học ${escapeHtml(header.schoolYear)}${header.subtitle ? ` — ${escapeHtml(header.subtitle)}` : ""}</p>
  <p class="doc-meta">Giáo viên chủ nhiệm: ${escapeHtml(header.teacherName ?? "")}</p>
  ${(printable.sections ?? []).map((section) => `<p><strong>${escapeHtml(section.heading)}:</strong></p><p>${escapeHtml(section.body).replace(/\n/g, "<br/>")}</p>`).join("")}
  <table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
  <p class="doc-sign">GIÁO VIÊN CHỦ NHIỆM<br/><br/><br/>${escapeHtml(header.teacherName ?? "")}</p>
</body></html>`;
}

/** Tên file gợi ý khi tải .doc; bỏ dấu để không vỡ trên Windows cũ. */
export function printableFileName(printable: Printable): string {
  const slug = printable.sheet === "xep-loai" ? "xep-loai" : printable.sheet === "bien-ban" ? "bien-ban-hop-ph" : "danh-sach-lop";
  // Đ/đ không phân rã được bằng NFD (là chữ cái riêng, không phải D + dấu),
  // nên phải thay tay trước — nếu không "Đội tuyển" ra thành "oi-tuyen".
  const className = printable.header.className
    .replace(/Đ/g, "D").replace(/đ/g, "d")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${slug}_${className || "lop"}_${printable.header.schoolYear}.doc`;
}
