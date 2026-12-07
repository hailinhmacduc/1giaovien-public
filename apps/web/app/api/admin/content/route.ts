import { NextResponse } from "next/server";
import { getAdminPanelApiAccess } from "../../../../lib/admin/admin-access.js";
import { getAdminContentPage } from "../../../../lib/admin/admin-summary-service.js";
import type { AdminContentStatus } from "../../../../lib/admin/mock-data.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

export async function GET(request: Request) {
  const authorization = await getAdminPanelApiAccess(await createServerSupabase());
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  const params = new URL(request.url).searchParams;
  try {
    return NextResponse.json(await getAdminContentPage(createServiceSupabase(), { page: Number(params.get("page") ?? 1), pageSize: Number(params.get("pageSize") ?? 20), status: (params.get("status") ?? "all") as AdminContentStatus | "all" }));
  } catch (error) {
    return NextResponse.json({ error: "admin_content_unavailable" }, { status: error instanceof Error && error.message === "invalid_input" ? 400 : 503 });
  }
}
