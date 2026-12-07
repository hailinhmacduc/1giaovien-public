import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import {
  deleteLessonForm,
  getLessonForm,
  LessonFormServiceError,
  updateLessonForm,
} from "../../../../lib/lesson-forms/lesson-form-service.js";

export const runtime = "nodejs";

const idSchema = z.string().uuid();

async function authorize(params: Promise<{ id: string }>) {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return { response: NextResponse.json({ error: "not_found" }, { status: 404 }) } as const;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) } as const;
  return { id, supabase, user } as const;
}

function failure(route: string, error: unknown) {
  if (error instanceof LessonFormServiceError) return NextResponse.json({ error: error.code }, { status: error.status });
  console.error(`${route} failed`, error);
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

/** One form with its structure; polled by the wizard while the analysis runs. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorize(params);
  if ("response" in auth) return auth.response;
  try {
    const item = await getLessonForm({ db: auth.supabase, service: createServiceSupabase(), userId: auth.user.id, formId: auth.id });
    return NextResponse.json({ item }, { status: item.status === "analyzing" ? 202 : 200 });
  } catch (error) {
    return failure("GET /api/lesson-forms/[id]", error);
  }
}

/** Rename and/or save the teacher's edits to the skeleton. Body: `{ name?, structure? }`. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorize(params);
  if ("response" in auth) return auth.response;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  try {
    const item = await updateLessonForm({ db: auth.supabase, userId: auth.user.id, formId: auth.id, body });
    return NextResponse.json({ item });
  } catch (error) {
    return failure("PATCH /api/lesson-forms/[id]", error);
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorize(params);
  if ("response" in auth) return auth.response;
  try {
    await deleteLessonForm({ db: auth.supabase, service: createServiceSupabase(), userId: auth.user.id, formId: auth.id });
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return failure("DELETE /api/lesson-forms/[id]", error);
  }
}
