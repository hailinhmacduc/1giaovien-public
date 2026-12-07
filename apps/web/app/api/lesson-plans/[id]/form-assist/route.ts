import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getAccountEntitlement } from "../../../../../lib/licensing/account-entitlement.js";
import {
  LESSON_FORM_ASSIST_DAILY_LIMITS,
  LessonFormAssistError,
  startLessonFormAssist,
} from "../../../../../lib/lesson-forms/lesson-form-service.js";

export const runtime = "nodejs";

const idSchema = z.string().uuid();

/**
 * AI assistant for a giáo án written on the teacher's own form.
 * Body: `{ action: "suggest", nodeId, content }` or `{ action: "review", content }`.
 * Returns a job id polled through `/api/ai-jobs/{jobId}`.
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
    console.error("POST /api/lesson-plans/[id]/form-assist failed to resolve entitlement", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  try {
    const result = await startLessonFormAssist({ db: supabase, userId: user.id, lessonPlanId: id, body });
    return NextResponse.json(result, { status: 202 });
  } catch (error) {
    if (error instanceof LessonFormAssistError) {
      return NextResponse.json(
        { error: error.code, ...(error.code === "daily_limit_reached" ? { limits: LESSON_FORM_ASSIST_DAILY_LIMITS } : {}) },
        { status: error.status },
      );
    }
    console.error("POST /api/lesson-plans/[id]/form-assist failed", error);
    return NextResponse.json({ error: "ai_unavailable" }, { status: 503 });
  }
}
