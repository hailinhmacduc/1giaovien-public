import type { SupabaseClient } from "@supabase/supabase-js";
import { BUILTIN_RUBRICS, parseLessonRubric, type LessonRubricV1 } from "@soanday/domain";

/**
 * Bộ tiêu chuẩn chấm giáo án của giáo viên.
 *
 * Ba bộ mẫu (5512, 5555, "Form tự do") nằm trong **mã nguồn** chứ không phải
 * trong bảng: chúng không đổi theo từng tài khoản, và để trong DB thì sớm muộn
 * cũng lệch giữa các môi trường. Giáo viên bấm "Tạo bản riêng" mới sinh ra một
 * hàng thật, thuộc về mình, sửa thoải mái.
 */

export class RubricServiceError extends Error {
  constructor(
    readonly code: "no_organization" | "not_found" | "invalid_definition" | "too_many",
    readonly status: number,
    readonly details?: Record<string, unknown>,
  ) {
    super(code);
    this.name = "RubricServiceError";
  }
}

/** Số bộ riêng tối đa mỗi giáo viên — đủ cho vài trường, chặn nghịch phá. */
export const RUBRIC_LIMIT_PER_TEACHER = 20;

export interface RubricDetail {
  id: string;
  name: string;
  description: string | null;
  /** `builtin` là bộ mẫu chỉ đọc; `mine` là bộ của chính giáo viên. */
  source: "builtin" | "mine";
  sourceKey: string | null;
  formId: string | null;
  groupCount: number;
  checkCount: number;
  updatedAt: string | null;
  definition: LessonRubricV1;
}

const COLUMNS = "id, name, description, source_key, form_id, definition, updated_at";

function countChecks(definition: LessonRubricV1): number {
  return definition.groups.reduce((sum, group) => sum + group.checks.length, 0);
}

function builtinDetails(): RubricDetail[] {
  return BUILTIN_RUBRICS.map((rubric) => ({
    id: `builtin:${rubric.key}`,
    name: rubric.name,
    description: rubric.description,
    source: "builtin" as const,
    sourceKey: rubric.key,
    formId: null,
    groupCount: rubric.definition.groups.length,
    checkCount: countChecks(rubric.definition),
    updatedAt: null,
    definition: rubric.definition,
  }));
}

function toDetail(row: Record<string, unknown>): RubricDetail | null {
  const parsed = parseLessonRubric(row.definition);
  if (!parsed.ok) return null;
  return {
    id: row.id as string,
    name: row.name as string,
    description: (row.description as string | null) ?? null,
    source: "mine",
    sourceKey: (row.source_key as string | null) ?? null,
    formId: (row.form_id as string | null) ?? null,
    groupCount: parsed.value.groups.length,
    checkCount: countChecks(parsed.value),
    updatedAt: (row.updated_at as string | null) ?? null,
    definition: parsed.value,
  };
}

/** Bộ mẫu của hệ thống trước, rồi tới bộ của giáo viên, mới nhất lên đầu. */
export async function listRubrics(db: SupabaseClient, userId: string): Promise<RubricDetail[]> {
  const { data, error } = await db
    .from("lesson_rubrics")
    .select(COLUMNS)
    .eq("owner_user_id", userId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(RUBRIC_LIMIT_PER_TEACHER + 5);
  if (error) throw error;

  // Bộ nào trong DB mà `definition` hỏng thì bỏ qua chứ không làm sập cả danh
  // sách: giáo viên vẫn phải chọn được bộ khác mà dùng.
  const mine = (data ?? [])
    .map((row) => toDetail(row as Record<string, unknown>))
    .filter((detail): detail is RubricDetail => detail !== null);
  return [...builtinDetails(), ...mine];
}

export async function getRubric(db: SupabaseClient, userId: string, id: string): Promise<RubricDetail> {
  if (id.startsWith("builtin:")) {
    const found = builtinDetails().find((rubric) => rubric.id === id);
    if (!found) throw new RubricServiceError("not_found", 404);
    return found;
  }
  const { data, error } = await db
    .from("lesson_rubrics")
    .select(COLUMNS)
    .eq("id", id)
    .eq("owner_user_id", userId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  const detail = data ? toDetail(data as Record<string, unknown>) : null;
  if (!detail) throw new RubricServiceError("not_found", 404);
  return detail;
}

/**
 * "Tạo bản riêng": sao một bộ mẫu (hoặc một bộ đã có của mình) thành hàng mới.
 *
 * `service` là client service-role vì đếm hạn mức phải nhìn được cả những hàng
 * RLS đang che; `db` là client phiên để tra membership theo đúng quyền của
 * giáo viên.
 */
export async function copyRubric(args: {
  db: SupabaseClient;
  service: SupabaseClient;
  userId: string;
  sourceId: string;
  name?: string;
}): Promise<RubricDetail> {
  const { db, service, userId, sourceId } = args;

  const { count, error: countError } = await service
    .from("lesson_rubrics")
    .select("id", { count: "exact", head: true })
    .eq("owner_user_id", userId)
    .is("deleted_at", null);
  if (countError) throw countError;
  if ((count ?? 0) >= RUBRIC_LIMIT_PER_TEACHER) {
    throw new RubricServiceError("too_many", 429, { limit: RUBRIC_LIMIT_PER_TEACHER });
  }

  const source = await getRubric(db, userId, sourceId);

  const { data: membership, error: membershipError } = await db
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", userId)
    .limit(1)
    .maybeSingle();
  if (membershipError) throw membershipError;
  if (!membership) throw new RubricServiceError("no_organization", 403);

  const name = (args.name ?? `${source.name} (bản của bạn)`).trim().slice(0, 120) || "Bộ tiêu chuẩn của tôi";

  const { data, error } = await service
    .from("lesson_rubrics")
    .insert({
      organization_id: membership.organization_id as string,
      owner_user_id: userId,
      name,
      description: source.description,
      source_key: source.sourceKey,
      is_builtin: false,
      definition: source.definition,
    })
    .select(COLUMNS)
    .single();
  if (error) throw error;

  const detail = toDetail(data as Record<string, unknown>);
  if (!detail) throw new RubricServiceError("invalid_definition", 500);
  return detail;
}

/** Sửa tên hoặc thay cả bộ tiêu chí. Bộ mẫu không sửa được. */
export async function updateRubric(args: {
  db: SupabaseClient;
  userId: string;
  id: string;
  name?: string;
  definition?: unknown;
  formId?: string | null;
}): Promise<RubricDetail> {
  const { db, userId, id } = args;
  if (id.startsWith("builtin:")) throw new RubricServiceError("not_found", 404);

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (args.name !== undefined) {
    const name = args.name.trim().slice(0, 120);
    if (!name) throw new RubricServiceError("invalid_definition", 400, { field: "name" });
    patch.name = name;
  }
  if (args.formId !== undefined) patch.form_id = args.formId;
  if (args.definition !== undefined) {
    const parsed = parseLessonRubric(args.definition);
    if (!parsed.ok) throw new RubricServiceError("invalid_definition", 400, { errors: parsed.errors });
    patch.definition = parsed.value;
  }

  const { data, error } = await db
    .from("lesson_rubrics")
    .update(patch)
    .eq("id", id)
    .eq("owner_user_id", userId)
    .is("deleted_at", null)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw error;
  // Không hàng nào đổi nghĩa là RLS chặn hoặc id không tồn tại — Supabase im
  // lặng ở đây, nên phải tự kiểm, đừng báo "đã lưu" khi DB không đổi gì.
  const detail = data ? toDetail(data as Record<string, unknown>) : null;
  if (!detail) throw new RubricServiceError("not_found", 404);
  return detail;
}

/** Xoá mềm — giáo án đã chấm vẫn giữ được kết quả cũ. */
export async function deleteRubric(db: SupabaseClient, userId: string, id: string): Promise<void> {
  if (id.startsWith("builtin:")) throw new RubricServiceError("not_found", 404);
  const now = new Date().toISOString();
  const { data, error } = await db
    .from("lesson_rubrics")
    .update({ deleted_at: now, updated_at: now })
    .eq("id", id)
    .eq("owner_user_id", userId)
    .is("deleted_at", null)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new RubricServiceError("not_found", 404);
}
