import type { SupabaseClient } from "@supabase/supabase-js";
import type { HomeroomClass } from "@soanday/db";
import {
  DEFAULT_COMPETITION_RULES,
  DEFAULT_ALERT_THRESHOLDS,
  DEFAULT_EVENT_TYPES,
  DEFAULT_NOTIFICATION_TEMPLATES,
  DEFAULT_COMMENT_TEMPLATES,
  validateStudentRows,
  ASSESSMENT_POLICY_VERSION,
  normalizeEducationLevel,
  isHomeroomAccent,
  type EducationLevel,
  type RawStudentRow,
} from "@soanday/domain";
import { HomeroomValidationError, HomeroomNotFoundError } from "./errors.js";

export interface ClassListItem {
  id: string;
  name: string;
  school_year: string;
  grade_level: string | null;
  education_level: string | null;
  status: HomeroomClass["status"];
  room: string | null;
  student_count: number;
}

/** Lists the caller's classes with a student count. RLS scopes to the org. */
export async function listHomeroomClasses(db: SupabaseClient): Promise<ClassListItem[]> {
  const { data, error } = await db
    .from("homeroom_classes")
    .select("id, name, school_year, grade_level, education_level, status, room, homeroom_class_memberships(count)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    id: row.id as string,
    name: row.name as string,
    school_year: row.school_year as string,
    grade_level: (row.grade_level as string) ?? null,
    education_level: (row.education_level as string) ?? null,
    status: row.status as HomeroomClass["status"],
    room: (row.room as string) ?? null,
    student_count: extractCount(row.homeroom_class_memberships),
  }));
}

function extractCount(rel: unknown): number {
  if (Array.isArray(rel) && rel.length > 0 && typeof rel[0] === "object" && rel[0] !== null) {
    return Number((rel[0] as { count?: number }).count ?? 0);
  }
  return 0;
}

export async function getHomeroomClass(db: SupabaseClient, classId: string): Promise<HomeroomClass> {
  const { data, error } = await db.from("homeroom_classes").select("*").eq("id", classId).maybeSingle();
  if (error) throw error;
  if (!data) throw new HomeroomNotFoundError("Không tìm thấy lớp");
  return data as HomeroomClass;
}

export interface CreateClassInput {
  name: string;
  grade_level?: string | null;
  education_level?: EducationLevel | string | null;
  assessment_policy_version?: string | null;
  school_year: string;
  room?: string | null;
  notes?: string | null;
  groups?: Array<{ name: string; color_token?: string; sort_order?: number }>;
  students?: RawStudentRow[];
}

/**
 * Create-class wizard entry. Validates the roster with the shared domain
 * validator (blocking on any invalid row), then calls the transactional RPC
 * with default competition rules + settings composed from @soanday/domain
 * (single source of truth) so the class starts fully configured.
 */
export async function createHomeroomClass(db: SupabaseClient, input: CreateClassInput): Promise<string> {
  if (!input.name?.trim()) throw new HomeroomValidationError([{ field: "name", message: "Thiếu tên lớp" }]);
  if (!input.school_year?.trim()) throw new HomeroomValidationError([{ field: "school_year", message: "Thiếu năm học" }]);
  const educationLevel = normalizeEducationLevel(input.education_level);
  if (!educationLevel) {
    throw new HomeroomValidationError([{ field: "education_level", message: "Cần chọn cấp học: Tiểu học, THCS hoặc THPT" }]);
  }

  const students = input.students ?? [];
  if (students.length > 0) {
    const validation = validateStudentRows(students);
    const invalid = validation.rows.filter((r) => !r.valid);
    if (invalid.length > 0) {
      throw new HomeroomValidationError(
        invalid.map((r) => ({ row: r.rowNumber, errors: r.errors })),
      );
    }
  }

  const payload = {
    name: input.name.trim(),
    grade_level: input.grade_level ?? null,
    education_level: educationLevel,
    assessment_policy_version: input.assessment_policy_version?.trim() || ASSESSMENT_POLICY_VERSION,
    school_year: input.school_year.trim(),
    room: input.room ?? null,
    notes: input.notes ?? null,
    status: "active",
    groups: (input.groups ?? []).map((g, i) => ({
      name: g.name,
      color_token: g.color_token ?? null,
      sort_order: g.sort_order ?? i,
    })),
    students,
    competition_rules: DEFAULT_COMPETITION_RULES.map((r) => ({
      name: r.name,
      category: r.category,
      allowed_scope: r.allowedScope,
      default_points: r.defaultPoints,
    })),
    settings: [
      { key: "alert_thresholds", value: DEFAULT_ALERT_THRESHOLDS },
      { key: "event_types", value: DEFAULT_EVENT_TYPES },
      { key: "notification_templates", value: DEFAULT_NOTIFICATION_TEMPLATES },
      { key: "comment_templates", value: DEFAULT_COMMENT_TEMPLATES },
    ],
  };

  const { data, error } = await db.rpc("homeroom_create_class", { payload });
  if (error) throw error;
  return data as string;
}

/**
 * Đổi tông màu chủ đạo của lớp.
 *
 * Kiểm giá trị ngay tại đây thay vì phó mặc cho `check` của DB: ràng buộc DB
 * ném ra lỗi 23514 thô, còn giáo viên thì cần biết mình gửi sai cái gì. RLS
 * (`homeroom_can_manage_class`) vẫn là chốt chặn thật — chỉ GVCN của lớp hoặc
 * quản trị tổ chức mới ghi được, và số hàng bị sửa cho biết điều đó.
 */
export async function updateHomeroomClassTheme(db: SupabaseClient, classId: string, accent: string): Promise<void> {
  if (!isHomeroomAccent(accent)) {
    throw new HomeroomValidationError("Tông màu không hợp lệ");
  }
  const { data, error } = await db
    .from("homeroom_classes")
    .update({ theme_accent: accent, updated_at: new Date().toISOString() })
    .eq("id", classId)
    .select("id");
  if (error) throw error;
  // RLS chặn thì update không báo lỗi, chỉ đơn giản là không sửa hàng nào. Im
  // lặng ở đây nghĩa là giao diện báo "đã lưu" trong khi DB không đổi gì.
  if (!data || data.length === 0) throw new HomeroomNotFoundError("Không tìm thấy lớp hoặc không có quyền sửa");
}

/** Archive (never hard-delete) a class — preserves history (docs/05 §9). */
export async function archiveHomeroomClass(db: SupabaseClient, classId: string): Promise<void> {
  const { error } = await db
    .from("homeroom_classes")
    .update({ status: "archived", archived_at: new Date().toISOString() })
    .eq("id", classId);
  if (error) throw error;
}

/**
 * Permanently remove a class created by mistake. All homeroom child rows
 * (memberships, groups, gradebooks, entries, events, …) reference the class
 * with `on delete cascade`, so a single delete cleans them up. Student records
 * are org-scoped and survive, only their membership in this class is removed.
 * Irreversible — the caller confirms intent before invoking this.
 *
 * `.select()` makes the deleted rows come back so we can tell a real delete from
 * an RLS-denied no-op: under RLS a forbidden delete returns 0 rows and NO error,
 * which would otherwise look like success. We surface that as an explicit error.
 */
export async function deleteHomeroomClass(db: SupabaseClient, classId: string): Promise<void> {
  const { data, error } = await db.from("homeroom_classes").delete().eq("id", classId).select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new HomeroomNotFoundError("Không xóa được lớp (không tìm thấy hoặc không có quyền).");
  }
}
