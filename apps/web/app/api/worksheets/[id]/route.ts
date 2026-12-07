import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { getWorksheetForViewer, WorksheetServiceError } from "../../../../lib/worksheets/worksheet-service.js";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await context.params;
  const view = new URL(request.url).searchParams.get("view") === "student" ? "student" : "teacher";
  try {
    return NextResponse.json(await getWorksheetForViewer(supabase, id, view));
  } catch (error) {
    if (error instanceof WorksheetServiceError && error.code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
    console.error("GET /api/worksheets/:id failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
