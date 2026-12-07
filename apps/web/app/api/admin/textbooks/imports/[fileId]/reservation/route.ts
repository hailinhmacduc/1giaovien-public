import { NextResponse } from "next/server";

import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";
import {
  abandonTextbookReservation,
  adoptLegacyTextbookReservation,
  textbookImportErrorStatus,
  TextbookImportError,
} from "../../../../../../../lib/textbooks/import-service.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../../../../lib/textbooks/platform-auth.js";

export async function POST(request: Request, { params }: { params: Promise<{ fileId: string }> }) {
  try {
    const db = await createServerSupabase();
    const actor = await requirePlatformRole(db, ["content_admin"]);
    const { fileId } = await params;
    const body = await request.json() as { action?: unknown; reason?: unknown };
    if (body.action === "adopt") await adoptLegacyTextbookReservation(actor.userId, fileId);
    else if (body.action === "abandon") {
      await abandonTextbookReservation(actor.userId, fileId,
        typeof body.reason === "string" ? body.reason : "cancelled_by_actor");
    } else throw new TextbookImportError("invalid_file");
    return NextResponse.json({ ok: true });
  } catch (error) {
    const code = error instanceof PlatformAccessError || error instanceof TextbookImportError
      ? error.code : "internal_error";
    if (code === "internal_error") console.error("POST textbook reservation action failed", error);
    return NextResponse.json({ error: code }, { status: textbookImportErrorStatus(code) });
  }
}
