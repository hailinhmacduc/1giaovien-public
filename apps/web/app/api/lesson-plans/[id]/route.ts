import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import {
  saveWorkingContent,
  InvalidWorkingContentError,
  LessonPlanNotFoundError,
} from "../../../../lib/lessons/save-working-content.js";
import { softDeleteLesson } from "../../../../lib/lessons/delete-lesson.js";

const lessonPlanIdSchema = z.string().uuid();

/**
 * Returns the lesson plan and its current version's content. Auth +
 * membership is enforced by the session-bound (RLS) client — a lesson row
 * outside the caller's organization is invisible, so this returns 404
 * rather than distinguishing "doesn't exist" from "not your org".
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: lessonPlanId } = await params;

  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { data: lesson, error: lessonError } = await supabase
    .from("lesson_plans")
    .select(
      "id, organization_id, title, status, grade_id, subject_id, education_level_code, duration_minutes, working_content, working_revision, working_schema_version, current_version_id, created_at, updated_at"
    )
    .eq("id", lessonPlanId)
    .maybeSingle();
  if (lessonError) {
    console.error("GET /api/lesson-plans/[id] failed to load lesson", lessonError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!lesson) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  let currentVersion: { id: string; version_number: number; content: unknown; created_at: string } | null = null;
  if (lesson.current_version_id) {
    const { data: version, error: versionError } = await supabase
      .from("lesson_plan_versions")
      .select("id, version_number, content, created_at")
      .eq("id", lesson.current_version_id)
      .maybeSingle();
    if (versionError) {
      console.error("GET /api/lesson-plans/[id] failed to load current version", versionError);
      return NextResponse.json({ error: "internal_error" }, { status: 500 });
    }
    currentVersion = version as typeof currentVersion;
  }

  return NextResponse.json({ lesson, currentVersion });
}

/**
 * Autosaves working content with optimistic-revision conflict detection.
 * Body: `{ expectedRevision: number, content: unknown }`.
 *
 * A pre-fetch (same pattern as the `generate`/`quality-check` routes) gives
 * a clean 404 for a lesson the caller can't see at all, before we ever call
 * the RPC. `saveWorkingContent` itself defends the same boundary again (see
 * its docstring) so it stays correct even when called directly (as the
 * integration test does).
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: lessonPlanId } = await params;

  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { data: lesson, error: lessonError } = await supabase
    .from("lesson_plans")
    .select("id")
    .eq("id", lessonPlanId)
    .maybeSingle();
  if (lessonError) {
    console.error("PATCH /api/lesson-plans/[id] failed to load lesson", lessonError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!lesson) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const { expectedRevision, content } = (body ?? {}) as { expectedRevision?: unknown; content?: unknown };
  if (typeof expectedRevision !== "number" || !Number.isInteger(expectedRevision)) {
    return NextResponse.json({ error: "invalid_body", message: "expectedRevision must be an integer" }, { status: 400 });
  }

  try {
    const result = await saveWorkingContent(supabase, { lessonPlanId, expectedRevision, content });
    if (!result.ok) {
      return NextResponse.json({ currentRevision: result.currentRevision }, { status: 409 });
    }
    return NextResponse.json({ revision: result.revision }, { status: 200 });
  } catch (error) {
    if (error instanceof InvalidWorkingContentError) {
      return NextResponse.json({ error: "invalid_content", message: error.message }, { status: 400 });
    }
    if (error instanceof LessonPlanNotFoundError) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    console.error("PATCH /api/lesson-plans/[id] failed to save working content", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/**
 * Soft-deletes an active lesson. The initial session-bound lookup is both an
 * authorization boundary and a guard against constructing a service client
 * for a lesson the caller cannot see. `softDeleteLesson` repeats that read so
 * its injectable service remains safe when called outside this route.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const parsedId = lessonPlanIdSchema.safeParse((await params).id);
  if (!parsedId.success) return NextResponse.json({ error: "invalid_id" }, { status: 400 });

  try {
    const supabase = await createServerSupabase();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    // No session is an unauthenticated caller (401), not a server failure.
    if (authError && authError.name !== "AuthSessionMissingError") throw authError;
    if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

    const { data: lesson, error: lessonError } = await supabase
      .from("lesson_plans")
      .select("id")
      .eq("id", parsedId.data)
      .maybeSingle();
    if (lessonError) throw lessonError;
    if (!lesson) return NextResponse.json({ error: "not_found" }, { status: 404 });

    const result = await softDeleteLesson(supabase, createServiceSupabase(), parsedId.data);
    if (result.status === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    console.error("DELETE /api/lesson-plans/[id] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
