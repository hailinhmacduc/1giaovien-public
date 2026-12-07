import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";
import {
  reserveTextbookImportBatch,
  textbookImportErrorStatus,
  TextbookImportError,
} from "../../../../../../lib/textbooks/import-service.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../../../lib/textbooks/platform-auth.js";

export async function POST(request: Request) {
  try {
    const db = await createServerSupabase();
    const actor = await requirePlatformRole(db, ["content_admin"]);
    const baseReservationKey = request.headers.get("idempotency-key")?.trim();
    if (!baseReservationKey) throw new TextbookImportError("invalid_file");

    let input: unknown;
    try {
      input = request.headers.get("content-type")?.includes("text/csv")
        ? await request.text()
        : await request.json();
    } catch (error) {
      throw new TextbookImportError("invalid_manifest", { cause: error });
    }

    const service = createServiceSupabase();
    const result = await reserveTextbookImportBatch(db, service, actor.userId, input, baseReservationKey);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    const code =
      error instanceof PlatformAccessError || error instanceof TextbookImportError
        ? error.code
        : "internal_error";
    if (code === "internal_error") console.error("POST /api/admin/textbooks/imports/batch failed", error);
    return NextResponse.json({ error: code }, { status: textbookImportErrorStatus(code) });
  }
}
