import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeLessonPlan } from "@soanday/domain";

/** Thrown when `content` fails `normalizeLessonPlan`. Route handlers map this to 400. */
export class InvalidWorkingContentError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : "Invalid lesson plan content");
    this.name = "InvalidWorkingContentError";
  }
}

/**
 * Thrown when the lesson plan is not visible to the caller at all (wrong
 * organization, deleted, or nonexistent id) — as opposed to a genuine
 * revision conflict on a lesson the caller CAN see. Route handlers map this
 * to 404.
 */
export class LessonPlanNotFoundError extends Error {
  constructor(public readonly lessonPlanId: string) {
    super(`Lesson plan not visible: ${lessonPlanId}`);
    this.name = "LessonPlanNotFoundError";
  }
}

export interface SaveWorkingContentParams {
  lessonPlanId: string;
  expectedRevision: number;
  content: unknown;
}

export type SaveWorkingContentResult = { ok: true; revision: number } | { ok: false; currentRevision: number };

/** The `save_working_content` SQL function's sentinel for "no row matched". */
const REVISION_MISMATCH = -1;

/**
 * Core optimistic-revision autosave logic, injectable-client (same pattern
 * as `createLessonDraft`/`startGeneration`) so it can be exercised directly
 * in an integration test with a real signed-in member's session client, and
 * so `PATCH /api/lesson-plans/[id]` stays a thin adapter around it.
 *
 * `db` MUST be the caller's session-bound (RLS) client. `save_working_content`
 * is SECURITY INVOKER (see the migration), so the same `lp_update` RLS
 * policy that gates a plain `UPDATE lesson_plans` also gates this RPC — a
 * caller who isn't a member of the lesson's organization updates zero rows,
 * indistinguishable at the SQL level from a stale-revision conflict. This
 * function tells the two apart by re-reading the row through the SAME
 * RLS-scoped client: if it's still invisible, the caller has no access at
 * all (`LessonPlanNotFoundError`); if it's visible but the revision moved,
 * it's a genuine conflict (`{ ok: false, currentRevision }`) — never
 * overwriting the stale write.
 */
export async function saveWorkingContent(
  db: SupabaseClient,
  params: SaveWorkingContentParams
): Promise<SaveWorkingContentResult> {
  let normalized;
  try {
    normalized = normalizeLessonPlan(params.content);
  } catch (error) {
    throw new InvalidWorkingContentError(error);
  }

  const { data, error } = await db.rpc("save_working_content", {
    p_lesson: params.lessonPlanId,
    p_expected: params.expectedRevision,
    p_content: normalized,
  });
  if (error) throw error;

  const revision = data as number;
  if (revision !== REVISION_MISMATCH) {
    return { ok: true, revision };
  }

  const { data: row, error: readError } = await db
    .from("lesson_plans")
    .select("working_revision")
    .eq("id", params.lessonPlanId)
    .maybeSingle();
  if (readError) throw readError;
  if (!row) {
    throw new LessonPlanNotFoundError(params.lessonPlanId);
  }

  return { ok: false, currentRevision: row.working_revision as number };
}
