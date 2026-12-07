import { NextResponse } from "next/server";

import { createServerSupabase } from "../../../../../../../../../lib/supabase/server.js";
import {
  getTextbookLessonPublicationReadiness,
  publishTextbookLesson,
  TextbookLessonPublicationError,
} from "../../../../../../../../../lib/textbooks/lesson-publication.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../../../../../../lib/textbooks/platform-auth.js";

type RouteContext = { params: Promise<{ id: string; lessonId: string }> };

/** Shows only source-readiness codes; no page text, file paths, or hashes. */
export async function GET(_request: Request, { params }: RouteContext) {
  try {
    const db = await createServerSupabase();
    await requirePlatformRole(db, ["content_admin", "content_reviewer"]);
    const { id, lessonId } = await params;
    return NextResponse.json(await getTextbookLessonPublicationReadiness(id, lessonId));
  } catch (error) {
    return publicationErrorResponse(error, "GET /api/admin/textbooks/editions/[id]/lessons/[lessonId]/publication");
  }
}

/** Releases a single exact SGK lesson pack under the cookie-authenticated admin. */
export async function POST(_request: Request, { params }: RouteContext) {
  try {
    const db = await createServerSupabase();
    const actor = await requirePlatformRole(db, ["content_admin"]);
    const { id, lessonId } = await params;
    return NextResponse.json(await publishTextbookLesson(id, lessonId, actor.userId));
  } catch (error) {
    return publicationErrorResponse(error, "POST /api/admin/textbooks/editions/[id]/lessons/[lessonId]/publication");
  }
}

function publicationErrorResponse(error: unknown, operation: string) {
  const code = error instanceof PlatformAccessError || error instanceof TextbookLessonPublicationError ? error.code : "internal_error";
  if (code === "internal_error") console.error(`${operation} failed`, error);
  const body = error instanceof TextbookLessonPublicationError && error.checks.length > 0
    ? { error: code, checks: error.checks }
    : { error: code };
  return NextResponse.json(body, {
    status: code === "unauthorized" ? 401
      : code === "forbidden" ? 403
        : code === "lesson_publication_not_ready" ? 409
          : code === "internal_error" ? 500 : 400,
  });
}
