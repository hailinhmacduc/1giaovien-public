import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";
import { parseLessonTemplateQuery } from "../../../lib/lesson-templates/library-query.js";
import { lessonTemplateLibraryErrorResponse } from "../../../lib/lesson-templates/library-response.js";
import { listPublicLessonTemplates } from "../../../lib/lesson-templates/library-service.js";

export async function GET(request: Request) {
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let query;
  try {
    query = parseLessonTemplateQuery(new URL(request.url).searchParams);
  } catch (error) {
    const response = lessonTemplateLibraryErrorResponse(error);
    if (response) return response;
    return NextResponse.json({ error: "invalid_query" }, { status: 400 });
  }

  try {
    const result = await listPublicLessonTemplates(createServiceSupabase(), query, user.id);
    return NextResponse.json({
      items: result.items,
      next_cursor: result.nextCursor,
      applied_filters: query,
      taxonomy: result.taxonomy,
    });
  } catch (error) {
    const response = lessonTemplateLibraryErrorResponse(error);
    if (response) return response;
    console.error("GET /api/lesson-templates failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
