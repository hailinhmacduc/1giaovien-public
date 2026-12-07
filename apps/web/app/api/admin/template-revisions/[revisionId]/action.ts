import { z } from "zod";
import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { ModerationServiceError, moderateTemplateRevision } from "../../../../../lib/lesson-templates/moderation-service.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../../lib/textbooks/platform-auth.js";

const actionBodySchema = z.object({
  note: z.string().trim().transform((value) => value.normalize("NFC")).pipe(z.string().max(4000)).optional().default(""),
  reasonCode: z.string().trim().max(80).optional(),
}).strict();

export async function handleModerationAction(
  request: Request,
  revisionId: string,
  action: "APPROVE" | "NEEDS_CHANGES" | "REJECT",
) {
  try {
    const session = await createServerSupabase();
    const actor = await requirePlatformRole(session, ["content_admin", "content_reviewer"]);
    let body: unknown = {};
    const raw = await request.text();
    if (raw.trim()) {
      try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
    }
    const parsed = actionBodySchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    const result = await moderateTemplateRevision(createServiceSupabase(), actor.userId, revisionId, action, parsed.data.note, parsed.data.reasonCode);
    return NextResponse.json({ status: result.status, event_id: result.eventId });
  } catch (error) {
    const code = error instanceof PlatformAccessError || error instanceof ModerationServiceError
      ? error.code
      : error && typeof error === "object" && "code" in error && typeof error.code === "string"
        ? error.code
        : "internal_error";
    if (code === "internal_error") console.error("admin template moderation action failed", error);
    return NextResponse.json({ error: code }, { status: code === "unauthorized" ? 401 : code === "forbidden" ? 403 : code === "not_found" ? 404 : code === "invalid_state" ? 409 : code === "invalid_input" ? 400 : code === "invalid_source" ? 422 : 500 });
  }
}
