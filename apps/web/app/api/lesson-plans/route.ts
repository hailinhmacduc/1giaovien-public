import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createLessonDraft, InvalidLessonInputError, NoOrganizationError, SampleFormUnavailableError } from "../../../lib/lessons/create-draft.js";
import { getAccountEntitlement } from "../../../lib/licensing/account-entitlement.js";

/**
 * Creates a draft lesson plan for the signed-in caller. Auth and org
 * resolution happen server-side (see createLessonDraft) — the request body
 * can never set organization_id or education_level_code directly.
 */
export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    if (!(await getAccountEntitlement(user.id)).hasAccess) {
      return NextResponse.json({ error: "subscription_required" }, { status: 402 });
    }
  } catch (error) {
    console.error("POST /api/lesson-plans failed to resolve entitlement", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  try {
    const result = await createLessonDraft(supabase, user.id, body);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof InvalidLessonInputError) {
      return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
    }
    if (error instanceof NoOrganizationError) {
      return NextResponse.json({ error: "no_organization" }, { status: 403 });
    }
    if (error instanceof SampleFormUnavailableError) {
      return NextResponse.json({ error: "sample_form_unavailable" }, { status: 409 });
    }
    console.error("POST /api/lesson-plans failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Lists the caller's org's lesson plans, newest first. RLS scopes the rows. */
export async function GET() {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    if (!(await getAccountEntitlement(user.id)).hasAccess) {
      return NextResponse.json({ error: "subscription_required" }, { status: 402 });
    }
  } catch (error) {
    console.error("GET /api/lesson-plans failed to resolve entitlement", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  const { data, error } = await supabase
    .from("lesson_plans")
    .select("id, title, status, grade_id, subject_id, education_level_code, duration_minutes, updated_at")
    .eq("source_mode", "authored")
    .order("updated_at", { ascending: false });

  if (error) {
    console.error("GET /api/lesson-plans failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  return NextResponse.json({ items: data ?? [] });
}
