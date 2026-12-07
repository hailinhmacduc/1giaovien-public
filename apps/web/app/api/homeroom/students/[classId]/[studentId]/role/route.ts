import { NextResponse } from "next/server";
import { DEFAULT_CLASS_ROLES } from "@soanday/domain";
import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";
import { assignClassRole } from "../../../../../../../lib/homeroom/students.js";

const ALLOWED_ROLES = new Set(DEFAULT_CLASS_ROLES.map((role) => role.code));

/**
 * Gán / gỡ chức vụ ban cán sự cho một học sinh trong lớp.
 *
 * Bảng `homeroom_role_assignments` đã có từ trước và cột "Chức vụ" trong danh
 * sách vẫn đọc từ đó, nhưng chưa có endpoint nào ghi nên cột luôn trống.
 * Body: `{ role_code: string | null }`; `null` nghĩa là gỡ chức vụ.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ classId: string; studentId: string }> }) {
  const { classId, studentId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { role_code?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const raw = body.role_code;
  const roleCode = raw === null || raw === undefined || raw === "" ? null : String(raw);
  if (roleCode !== null && !ALLOWED_ROLES.has(roleCode)) {
    return NextResponse.json({ error: "invalid_role" }, { status: 400 });
  }

  try {
    await assignClassRole(supabase, classId, studentId, roleCode);
    return NextResponse.json({ role_code: roleCode });
  } catch (error) {
    console.error("PATCH student role failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
