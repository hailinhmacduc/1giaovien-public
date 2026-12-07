import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { getModerationRevision, ModerationServiceError } from "../../../../../lib/lesson-templates/moderation-service.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../../lib/textbooks/platform-auth.js";

function codeOf(error: unknown): string {
  if (error instanceof PlatformAccessError || error instanceof ModerationServiceError) return error.code;
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") return error.code;
  return "internal_error";
}

export async function GET(_request: Request, { params }: { params: Promise<{ revisionId: string }> }) {
  try {
    const session = await createServerSupabase();
    await requirePlatformRole(session, ["content_admin", "content_reviewer"]);
    const { revisionId } = await params;
    return NextResponse.json({ revision: await getModerationRevision(createServiceSupabase(), revisionId) });
  } catch (error) {
    const code = codeOf(error);
    if (code === "internal_error") console.error("GET admin template revision failed", error);
    return NextResponse.json({ error: code }, { status: code === "unauthorized" ? 401 : code === "forbidden" ? 403 : code === "not_found" ? 404 : code === "invalid_source" ? 422 : 500 });
  }
}
