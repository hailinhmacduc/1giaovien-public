import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import {
  reserveTextbookImport,
  textbookImportErrorStatus,
  TextbookImportError,
} from "../../../../../lib/textbooks/import-service.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../../lib/textbooks/platform-auth.js";

export async function POST(request: Request) {
  try {
    const db = await createServerSupabase();
    const actor = await requirePlatformRole(db, ["content_admin"]);
    const reservationKey = request.headers.get("idempotency-key")?.trim();
    if (!reservationKey) throw new TextbookImportError("invalid_file");

    let input: unknown;
    try {
      input = await request.json();
    } catch (error) {
      throw new TextbookImportError("invalid_manifest", { cause: error });
    }

    // Construct the service-role client only after database-backed platform
    // authorization succeeds.
    const service = createServiceSupabase();
    const reserved = await reserveTextbookImport(
      db,
      service,
      actor.userId,
      input,
      reservationKey,
    );
    return NextResponse.json(reserved, { status: 201 });
  } catch (error) {
    return importErrorResponse(error, "POST /api/admin/textbooks/imports");
  }
}

function importErrorResponse(error: unknown, operation: string) {
  const code =
    error instanceof PlatformAccessError || error instanceof TextbookImportError
      ? error.code
      : "internal_error";
  if (code === "internal_error") console.error(`${operation} failed`, error);
  return NextResponse.json({ error: code }, { status: textbookImportErrorStatus(code) });
}
