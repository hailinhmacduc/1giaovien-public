import { NextResponse } from "next/server";
import { getAdminManagementApiAccess, getAdminPanelApiAccess } from "../../../../lib/admin/admin-access.js";
import { AdminAccountServiceError, createAdminAccount, listAdminAccountPage, withAdminAccountMutationLease, type AdminAccountPageQuery } from "../../../../lib/admin/admin-account-service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

export async function GET(request: Request) {
  const session = await createServerSupabase();
  const authorization = await getAdminPanelApiAccess(session);
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  const service = createServiceSupabase();

  try {
    const params = new URL(request.url).searchParams;
    const query: AdminAccountPageQuery = {
      page: Number(params.get("page") ?? 1), pageSize: Number(params.get("pageSize") ?? 20), search: params.get("search") ?? "",
      status: (params.get("status") ?? "all") as AdminAccountPageQuery["status"], plan: (params.get("plan") ?? "all") as AdminAccountPageQuery["plan"], sort: (params.get("sort") ?? "recent") as AdminAccountPageQuery["sort"],
    };
    return NextResponse.json(await listAdminAccountPage(service, query));
  } catch (error) {
    if (error instanceof AdminAccountServiceError && error.code === "invalid_input") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    console.error("GET /api/admin/accounts failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const session = await createServerSupabase();
  const authorization = await getAdminManagementApiAccess(session);
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  try {
    const service = createServiceSupabase();
    const account = await withAdminAccountMutationLease(service, authorization.access.userId, () => (
      createAdminAccount(service, authorization.access.userId, body)
    ));
    return NextResponse.json({ account }, { status: 201 });
  } catch (error) {
    if (error instanceof AdminAccountServiceError) {
      if (error.code === "invalid_input") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
      if (error.code === "email_exists") return NextResponse.json({ error: "email_exists" }, { status: 409 });
      if (error.code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
      if (error.code === "role_change_forbidden") return NextResponse.json({ error: "role_change_forbidden" }, { status: 409 });
    }
    console.error("POST /api/admin/accounts failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
