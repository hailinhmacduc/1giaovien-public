import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { lessonTemplateLibraryErrorResponse } from "../../../../lib/lesson-templates/library-response.js";
import { getLessonTemplatePreview } from "../../../../lib/lesson-templates/library-service.js";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const template = await getLessonTemplatePreview(createServiceSupabase(), id, user.id);
    if (!template) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json({ template });
  } catch (error) {
    const response = lessonTemplateLibraryErrorResponse(error);
    if (response) return response;
    console.error("GET /api/lesson-templates/[id] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
