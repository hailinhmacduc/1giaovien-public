import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getAccountEntitlement } from "../../../../../lib/licensing/account-entitlement.js";
import { createLessonFromForm, LessonFormServiceError } from "../../../../../lib/lesson-forms/lesson-form-service.js";
import {
  createLessonDraft,
  InvalidLessonInputError,
  NoOrganizationError,
  SampleFormUnavailableError,
} from "../../../../../lib/lessons/create-draft.js";

export const runtime = "nodejs";

const idSchema = z.string().uuid();

/**
 * Creates a lesson straight from a ready form: tên bài / lớp / môn / số tiết
 * are read from the sample. Body (optional): `{ gradeId, subjectId, title,
 * durationMinutes }` — only sent when a previous call answered `needs_info`.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    if (!(await getAccountEntitlement(user.id)).hasAccess) {
      return NextResponse.json({ error: "subscription_required" }, { status: 402 });
    }
  } catch (error) {
    console.error("POST /api/lesson-forms/[id]/lesson failed to resolve entitlement", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    // An empty body is the normal first call.
  }

  try {
    const result = await createLessonFromForm({ db: supabase, userId: user.id, formId: id, body, createDraft: createLessonDraft });
    return NextResponse.json({ id: result.id }, { status: 201 });
  } catch (error) {
    if (error instanceof LessonFormServiceError) {
      return NextResponse.json({ error: error.code, ...(error.details ?? {}) }, { status: error.status });
    }
    if (error instanceof SampleFormUnavailableError) return NextResponse.json({ error: "not_ready" }, { status: 409 });
    if (error instanceof NoOrganizationError) return NextResponse.json({ error: "no_organization" }, { status: 403 });
    if (error instanceof InvalidLessonInputError) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    console.error("POST /api/lesson-forms/[id]/lesson failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
