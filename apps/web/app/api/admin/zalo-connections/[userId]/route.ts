import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminManagementApiAccess } from "../../../../../lib/admin/admin-access.js";
import { unlinkZaloConnection } from "../../../../../lib/admin/zalo-connections-service.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ userId: string }> };

const userIdSchema = z.string().uuid();

/**
 * Ngắt kết nối bot Zalo của một tài khoản.
 *
 * KHÔNG xoá tài khoản người dùng — đó là việc của `/admin/accounts` — và cũng
 * không xoá tuỳ chọn nhận tin: chỉ gỡ đúng kênh gửi, giống hệt nút ngắt kết nối
 * mà giáo viên tự bấm.
 */
export async function DELETE(_request: Request, context: Context): Promise<NextResponse> {
  const authorization = await getAdminManagementApiAccess(await createServerSupabase());
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  const { userId } = await context.params;
  // Chặn ở đây chứ không để id sai đi tới RPC: một chuỗi không phải uuid làm
  // Postgres ném lỗi kiểu, và người bấm nhận về 500 thay vì "id không hợp lệ".
  const parsed = userIdSchema.safeParse(userId);
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    const unlinked = await unlinkZaloConnection(createServiceSupabase(), parsed.data);
    if (!unlinked) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE /api/admin/zalo-connections/:userId failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
