import { NextResponse } from "next/server";
import {
  AdminAccountServiceError,
  withAdminAccountMutationLease,
} from "../../../../../../lib/admin/admin-account-service.js";
import { restoreAccount } from "../../../../../../lib/admin/admin-account-deletion.js";
import { getAdminManagementApiAccess } from "../../../../../../lib/admin/admin-access.js";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

/** Gỡ một tài khoản khỏi hàng chờ xóa trước khi bộ dọn chạm tới nó. */
export async function POST(_request: Request, { params }: { params: Promise<{ userId: string }> }) {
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

  try {
    const service = createServiceSupabase();
    const account = await withAdminAccountMutationLease(service, access.userId, () => restoreAccount(service, userId));
    return NextResponse.json({ account });
  } catch (error) {
    if (error instanceof AdminAccountServiceError && error.code === "not_found") {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    console.error("POST /api/admin/accounts/[userId]/restore failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
