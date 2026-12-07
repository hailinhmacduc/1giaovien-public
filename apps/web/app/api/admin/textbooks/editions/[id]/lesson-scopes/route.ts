import { NextResponse } from "next/server";

import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../../../../lib/textbooks/platform-auth.js";
import {
  getTextbookLessonScopeReviewWorklist,
  submitTextbookLessonScopeReviews,
  TextbookLessonScopeReviewError,
} from "../../../../../../../lib/textbooks/lesson-scope-review.js";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const db = await createServerSupabase();
    await requirePlatformRole(db, ["content_admin", "content_reviewer"]);
    const { id } = await params;
    return NextResponse.json(await getTextbookLessonScopeReviewWorklist(id));
  } catch (error) {
    return lessonScopeReviewErrorResponse(error, "GET /api/admin/textbooks/editions/[id]/lesson-scopes");
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const db = await createServerSupabase();
    const actor = await requirePlatformRole(db, ["content_admin", "content_reviewer"]);
    const payload = await request.json().catch(() => { throw new TextbookLessonScopeReviewError("invalid_request"); });
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new TextbookLessonScopeReviewError("invalid_request");
    }
    const { id } = await params;
    return NextResponse.json(await submitTextbookLessonScopeReviews(id, actor.userId, payload));
  } catch (error) {
    return lessonScopeReviewErrorResponse(error, "PUT /api/admin/textbooks/editions/[id]/lesson-scopes");
  }
}

function lessonScopeReviewErrorResponse(error: unknown, operation: string) {
  const code = error instanceof PlatformAccessError || error instanceof TextbookLessonScopeReviewError
    ? error.code
    : "internal_error";
  if (code === "internal_error") console.error(`${operation} failed`, error);
  return NextResponse.json({ error: code }, {
    status: code === "unauthorized" ? 401
      : code === "forbidden" ? 403
        : ["catalog_revision_conflict", "scope_review_locked", "lesson_scope_review_overlap"].includes(code) ? 409
          : code === "internal_error" ? 500 : 400,
  });
}
