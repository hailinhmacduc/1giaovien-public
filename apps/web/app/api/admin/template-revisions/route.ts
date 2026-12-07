import { NextResponse } from "next/server";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { listModerationQueue, ModerationServiceError } from "../../../../lib/lesson-templates/moderation-service.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../lib/textbooks/platform-auth.js";

const statuses = new Set(["PENDING_REVIEW", "NEEDS_CHANGES", "REJECTED", "PUBLISHED"]);

export async function GET(request: Request) {
  try {
    const session = await createServerSupabase();
    await requirePlatformRole(session, ["content_admin", "content_reviewer"]);
    const url = new URL(request.url);
    const rawStatus = url.searchParams.get("status") ?? "PENDING_REVIEW";
    const status = statuses.has(rawStatus) ? rawStatus as "PENDING_REVIEW" | "NEEDS_CHANGES" | "REJECTED" | "PUBLISHED" : null;
    if (!status) return NextResponse.json({ error: "invalid_query" }, { status: 400 });
    const rawLimit = Number(url.searchParams.get("limit") ?? "50");
    const limit = Number.isInteger(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 50;
    return NextResponse.json(await listModerationQueue(createServiceSupabase(), { status, limit }));
  } catch (error) {
    const code = error instanceof PlatformAccessError || error instanceof ModerationServiceError
      ? error.code
      : "internal_error";
    if (code === "internal_error") console.error("GET admin template revision queue failed", error);
    return NextResponse.json({ error: code }, { status: code === "unauthorized" ? 401 : code === "forbidden" ? 403 : 500 });
  }
}
