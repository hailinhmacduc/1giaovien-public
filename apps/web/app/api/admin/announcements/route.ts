import { NextResponse } from "next/server";
import { getAdminPanelApiAccess } from "../../../../lib/admin/admin-access.js";
import {
  AnnouncementServiceError,
  createAnnouncement,
  listAdminAnnouncements,
  parseAnnouncementInput,
  type AnnouncementStatus,
} from "../../../../lib/announcements/announcement-service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

export const dynamic = "force-dynamic";

function errorResponse(error: unknown, route: string): NextResponse {
  if (error instanceof AnnouncementServiceError) {
    if (error.code === "invalid_input") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    if (error.code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  console.error(`${route} failed`, error);
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

export async function GET(request: Request): Promise<NextResponse> {
  const authorization = await getAdminPanelApiAccess(await createServerSupabase());
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  const params = new URL(request.url).searchParams;
  const page = Number(params.get("page") ?? "1");
  const pageSize = Number(params.get("pageSize") ?? "20");
  const status = (params.get("status") ?? "all") as AnnouncementStatus | "all";
  try {
    return NextResponse.json(await listAdminAnnouncements(createServiceSupabase(), { page, pageSize, status }));
  } catch (error) {
    return errorResponse(error, "GET /api/admin/announcements");
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const authorization = await getAdminPanelApiAccess(await createServerSupabase());
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  try {
    const announcement = await createAnnouncement(createServiceSupabase(), authorization.access.userId, parseAnnouncementInput(body));
    return NextResponse.json({ announcement }, { status: 201 });
  } catch (error) {
    return errorResponse(error, "POST /api/admin/announcements");
  }
}
