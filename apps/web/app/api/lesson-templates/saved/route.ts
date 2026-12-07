import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { listSavedLessonTemplateIds } from "../../../../lib/lesson-templates/use-service.js";

export async function GET() {
  const db = await createServerSupabase();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ template_ids: await listSavedLessonTemplateIds(db, user.id) });
  } catch (error) {
    console.error("GET /api/lesson-templates/saved failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
