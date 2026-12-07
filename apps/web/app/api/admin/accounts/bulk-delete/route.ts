import { NextResponse } from "next/server";
import { getAdminManagementApiAccess } from "../../../../../lib/admin/admin-access.js";
import { parseAdminBulkDeleteInput, requestAccountDeletions } from "../../../../../lib/admin/admin-account-bulk-delete.js";
import { AdminAccountServiceError } from "../../../../../lib/admin/admin-account-service.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

/**
 * Queues many accounts for deletion (locked now, purged after 7 days unless
 * restored). Same authority as the single-account DELETE; every account gets
 * its own deletion lease inside the service.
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
    const input = parseAdminBulkDeleteInput(body);
    const results = await requestAccountDeletions(createServiceSupabase(), authorization.access.userId, input);
    return NextResponse.json({ results });
  } catch (error) {
    if (error instanceof AdminAccountServiceError && error.code === "invalid_input") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    if (error instanceof AdminAccountServiceError && error.code === "confirmation_mismatch") return NextResponse.json({ error: "confirmation_mismatch" }, { status: 400 });
    console.error("POST /api/admin/accounts/bulk-delete failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
