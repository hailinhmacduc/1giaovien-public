import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";
import { getWorksheetExportDownload, WorksheetServiceError } from "../../../../../../lib/worksheets/worksheet-service.js";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await context.params;
  try {
    return NextResponse.json(await getWorksheetExportDownload(supabase, id, createServiceSupabase()));
  } catch (error) {
    if (error instanceof WorksheetServiceError) {
      return NextResponse.json({ error: error.code }, { status: error.code === "not_found" ? 404 : 409 });
    }
    console.error("GET /api/worksheets/exports/:id/download failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
