import { NextResponse } from "next/server";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { ModerationServiceError, removeTemplateAsModerator } from "../../../../../lib/lesson-templates/moderation-service.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../../lib/textbooks/platform-auth.js";

/**
 * Post-publication takedown. Sharing publishes straight to the library, so this is
 * the safety net: `mode=takedown` pulls a template out of the library and keeps an
 * auditable moderation event, `mode=delete` removes the row entirely and is refused
 * when other teachers already used it.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await createServerSupabase();
    const { data: { user } } = await session.auth.getUser();
    if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    await requirePlatformRole(session, ["content_admin", "content_reviewer"]);

    const url = new URL(request.url);
    const rawMode = url.searchParams.get("mode") ?? "takedown";
    if (rawMode !== "takedown" && rawMode !== "delete") return NextResponse.json({ error: "invalid_query" }, { status: 400 });

    const result = await removeTemplateAsModerator(
      createServiceSupabase(),
      user.id,
      id,
      rawMode === "delete" ? "DELETE" : "TAKEDOWN",
      url.searchParams.get("note") ?? "",
    );
    return NextResponse.json(result);
  } catch (error) {
    const code = error instanceof PlatformAccessError || error instanceof ModerationServiceError ? error.code : "internal_error";
    if (code === "internal_error") console.error("DELETE admin lesson template failed", error);
    const status = code === "unauthorized" ? 401
      : code === "forbidden" ? 403
      : code === "not_found" ? 404
      : code === "template_in_use" ? 409
      : 500;
    return NextResponse.json({ error: code }, { status });
  }
}
