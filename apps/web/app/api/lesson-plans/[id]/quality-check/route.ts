import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { qualityQueue, QUEUE } from "../../../../../lib/queue.js";

/**
 * Enqueues a deterministic quality check for a lesson plan's CURRENT
 * version. Mirrors `POST /api/lesson-plans/[id]/generate`: auth + org
 * membership is checked via the session-bound (RLS) client — the lesson row
 * (and its `current_version_id`) is only visible if the caller is a member
 * of its organization.
 *
 * Uses the same stable-`jobId` (= `versionId`) pattern as the automatic
 * enqueue in `runGeneration` (`apps/worker/src/queues.ts`), so a manual
 * trigger here can never create a duplicate `lesson.quality` job for a
 * version that was already (or is about to be) checked.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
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
    .select("id, current_version_id")
    .eq("id", lessonPlanId)
    .maybeSingle();
  if (lessonError) {
    console.error("POST /api/lesson-plans/[id]/quality-check failed to load lesson", lessonError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!lesson) {
    // RLS hides lessons outside the caller's org, so this also covers
    // "not a member" without leaking whether the id exists elsewhere.
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const versionId = lesson.current_version_id as string | null;
  if (!versionId) {
    return NextResponse.json({ error: "no_version" }, { status: 409 });
  }

  try {
    const jobId = versionId;
    await qualityQueue().add(QUEUE.quality, { versionId }, { jobId });
    return NextResponse.json({ jobId }, { status: 202 });
  } catch (error) {
    console.error("POST /api/lesson-plans/[id]/quality-check failed to enqueue", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
