import { NextResponse } from "next/server";
import { getAdminManagementApiAccess } from "../../../../../lib/admin/admin-access.js";
import { parseAdminBulkRenewInput, renewAdminAccounts } from "../../../../../lib/admin/admin-account-bulk-renew.js";
import { AdminAccountServiceError, withAdminAccountMutationLease } from "../../../../../lib/admin/admin-account-service.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

/**
 * Renews many accounts in one request: either "+N months" from each account's
 * own expiry or one shared expiry day. Same authority as a single-account
 * PATCH; the whole batch runs under one Admin mutation lease.
 */
export async function POST(request: Request) {
  const session = await createServerSupabase();
  const authorization = await getAdminManagementApiAccess(session);
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  try {
    const input = parseAdminBulkRenewInput(body);
    const service = createServiceSupabase();
    const results = await withAdminAccountMutationLease(service, authorization.access.userId, () => (
      renewAdminAccounts(service, authorization.access.userId, input)
    ));
    return NextResponse.json({ results });
  } catch (error) {
    if (error instanceof AdminAccountServiceError && error.code === "invalid_input") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    if (error instanceof AdminAccountServiceError && error.code === "role_change_forbidden") return NextResponse.json({ error: "role_change_forbidden" }, { status: 409 });
    console.error("POST /api/admin/accounts/bulk-renew failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
