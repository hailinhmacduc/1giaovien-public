import { NextResponse } from "next/server";

import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";
import { reconcileTextbookOutbox } from "../../../../../../../lib/textbooks/job-dispatch.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../../../../lib/textbooks/platform-auth.js";
import { reviewTextbookEdition, TextbookStructureError } from "../../../../../../../lib/textbooks/structure-review.js";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const db = await createServerSupabase();
    const actor = await requirePlatformRole(db, ["content_admin", "content_reviewer"]);
    const { id } = await params;
    const reviewed = await reviewTextbookEdition(id, actor.userId);
    void reconcileTextbookOutbox().catch(() => undefined);
    return NextResponse.json(reviewed);
  } catch (error) {
    const code = error instanceof PlatformAccessError || error instanceof TextbookStructureError ? error.code : "internal_error";
    if (code === "internal_error") console.error("POST /api/admin/textbooks/editions/[id]/review failed", error);
    const body = error instanceof TextbookStructureError && error.checks.length > 0 ? { error: code, checks: error.checks } : { error: code };
    return NextResponse.json(body, { status: code === "unauthorized" ? 401 : code === "forbidden" ? 403 : ["review_gate_failed", "structure_conflict", "structure_locked"].includes(code) ? 409 : code === "internal_error" ? 500 : 400 });
  }
}
