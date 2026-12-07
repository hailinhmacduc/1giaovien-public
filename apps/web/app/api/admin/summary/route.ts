import { NextResponse } from "next/server";
import { getAdminPanelApiAccess } from "../../../../lib/admin/admin-access.js";
import { getCachedAdminSummary, type AdminSummarySurface } from "../../../../lib/admin/admin-summary-service.js";
import type { AdminRange } from "../../../../lib/admin/mock-data.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

export async function GET(request: Request) {
  const authorization = await getAdminPanelApiAccess(await createServerSupabase());
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  const params = new URL(request.url).searchParams;
  const surface = params.get("surface") ?? "overview";
  const range = params.get("range") ?? "today";
  if (!["overview", "traffic", "behavior", "activity"].includes(surface) || !["today", "7d", "30d", "quarter"].includes(range)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    return NextResponse.json(await getCachedAdminSummary(createServiceSupabase(), authorization.access, { surface: surface as AdminSummarySurface, range: range as AdminRange }));
  } catch {
    return NextResponse.json({ error: "admin_summary_unavailable" }, { status: 503 });
  }
}
