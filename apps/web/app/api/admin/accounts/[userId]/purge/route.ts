import { NextResponse } from "next/server";
import {
  AdminAccountServiceError,
  withAdminAccountDeletionLease,
} from "../../../../../../lib/admin/admin-account-service.js";
import { purgeAccountNow } from "../../../../../../lib/admin/admin-account-deletion.js";
import { getAdminManagementApiAccess } from "../../../../../../lib/admin/admin-access.js";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

function isAuthUserNotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: unknown; code?: unknown };
  return candidate.status === 404 || candidate.code === "user_not_found" || candidate.code === "not_found";
}

/**
 * Xóa hẳn một tài khoản đang chờ xóa, ngay lập tức. Không khôi phục được, nên
 * vẫn đòi nhập lại email đúng như bước xếp hàng chờ.
 */
export async function POST(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  if (!isUuid(userId)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const session = await createServerSupabase();
  const authorization = await getAdminManagementApiAccess(session);
  if ("error" in authorization) {
    return NextResponse.json(
      { error: authorization.error },
      { status: authorization.error === "unauthorized" ? 401 : 403 },
    );
  }
  const access = authorization.access;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const confirmEmail = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).confirmEmail : undefined;
  if (typeof confirmEmail !== "string" || !confirmEmail.trim()) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  try {
    const service = createServiceSupabase();
    await withAdminAccountDeletionLease(service, access.userId, userId, async () => {
      const { data, error } = await service.auth.admin.getUserById(userId);
      if (error && isAuthUserNotFound(error)) throw new AdminAccountServiceError("not_found");
      if (error) throw error;
      if (!data.user) throw new AdminAccountServiceError("not_found");
      if (data.user.email?.toLocaleLowerCase() !== confirmEmail.trim().toLocaleLowerCase()) {
        throw new AdminAccountServiceError("confirmation_mismatch");
      }
      await purgeAccountNow(service, access.userId, userId);
    });
    return NextResponse.json({ purged: true });
  } catch (error) {
    if (error instanceof AdminAccountServiceError) {
      if (error.code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
      if (error.code === "confirmation_mismatch") return NextResponse.json({ error: "confirmation_mismatch" }, { status: 400 });
      if (error.code === "self_delete") return NextResponse.json({ error: "self_delete" }, { status: 409 });
      if (error.code === "primary_admin_protected") return NextResponse.json({ error: "primary_admin_protected" }, { status: 409 });
      if (error.code === "dependency_conflict") {
        return NextResponse.json({ error: "dependency_conflict", detail: error.detail }, { status: 409 });
      }
    }
    console.error("POST /api/admin/accounts/[userId]/purge failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
