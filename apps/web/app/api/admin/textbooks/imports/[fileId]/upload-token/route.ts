import { NextResponse } from "next/server";

import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../../lib/supabase/service.js";
import {
  renewTextbookImportUpload,
  textbookImportErrorStatus,
  TextbookImportError,
} from "../../../../../../../lib/textbooks/import-service.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../../../../lib/textbooks/platform-auth.js";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ fileId: string }> },
) {
  try {
    const db = await createServerSupabase();
    const actor = await requirePlatformRole(db, ["content_admin"]);
    const { fileId } = await params;
    const service = createServiceSupabase();
    return NextResponse.json(await renewTextbookImportUpload(service, actor.userId, fileId));
  } catch (error) {
    const code = error instanceof PlatformAccessError || error instanceof TextbookImportError
      ? error.code
      : "internal_error";
    if (code === "internal_error") console.error("POST textbook upload-token failed", error);
    return NextResponse.json({ error: code }, { status: textbookImportErrorStatus(code) });
  }
}
