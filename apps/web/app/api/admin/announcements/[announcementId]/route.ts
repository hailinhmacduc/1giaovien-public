import { NextResponse } from "next/server";
import { getAdminPanelApiAccess } from "../../../../../lib/admin/admin-access.js";
import {
  AnnouncementServiceError,
  deleteAnnouncement,
  parseAnnouncementPatch,
  updateAnnouncement,
} from "../../../../../lib/announcements/announcement-service.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ announcementId: string }> };

function errorResponse(error: unknown, route: string): NextResponse {
  if (error instanceof AnnouncementServiceError) {
    if (error.code === "invalid_input") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    if (error.code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  console.error(`${route} failed`, error);
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

export async function PATCH(request: Request, context: Context): Promise<NextResponse> {
  const authorization = await getAdminPanelApiAccess(await createServerSupabase());
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  const { announcementId } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  try {
    const announcement = await updateAnnouncement(createServiceSupabase(), announcementId, authorization.access.userId, parseAnnouncementPatch(body));
    return NextResponse.json({ announcement });
  } catch (error) {
    return errorResponse(error, "PATCH /api/admin/announcements/:id");
  }
}

export async function DELETE(_request: Request, context: Context): Promise<NextResponse> {
  const authorization = await getAdminPanelApiAccess(await createServerSupabase());
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });
  const { announcementId } = await context.params;
  try {
    return NextResponse.json(await deleteAnnouncement(createServiceSupabase(), announcementId));
  } catch (error) {
    return errorResponse(error, "DELETE /api/admin/announcements/:id");
  }
}
