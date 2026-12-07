import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeLessonPlan } from "@soanday/domain";
import { freezeCheckpointVersion } from "./freeze-checkpoint.js";

/** Thrown when a lesson has neither a saved version nor any working content to freeze. Route handlers map this to 409. */
export class NoContentToExportError extends Error {
  constructor(public readonly lessonPlanId: string) {
    super(`Lesson plan ${lessonPlanId} has no content to export`);
    this.name = "NoContentToExportError";
  }
}

export interface ResolveExportVersionParams {
  lessonPlanId: string;
  currentVersionId: string | null;
  workingContent: unknown;
}

/**
 * Resolves which `lesson_plan_versions` row `POST
 * /api/lesson-plans/[id]/exports` should render. Export ALWAYS derives from
 * an immutable version's content, never from `working_content` directly —
 * so if the working draft has diverged from the last saved checkpoint, a
 * fresh checkpoint is frozen first (`freezeCheckpointVersion`) and that
 * becomes the export target.
 *
 * `db` must be the caller's session-bound (RLS) client — reading the
 * current version's `content` for comparison goes through the same
 * `lpv_read` policy as any other read, so this can never be used to peek at
 * a version outside the caller's organization.
 */
export async function resolveExportVersionId(
  db: SupabaseClient,
  params: ResolveExportVersionParams
): Promise<string> {
  const { lessonPlanId, currentVersionId, workingContent } = params;

  if (!currentVersionId) {
    if (workingContent == null) {
      throw new NoContentToExportError(lessonPlanId);
    }
    const normalized = normalizeLessonPlan(workingContent);
    const { versionId } = await freezeCheckpointVersion(lessonPlanId, normalized);
    return versionId;
  }

  if (workingContent == null) {
    // No draft edits recorded (or none since the last checkpoint) — export
    // the current version as-is.
    return currentVersionId;
  }

  const { data: version, error } = await db
    .from("lesson_plan_versions")
    .select("content")
    .eq("id", currentVersionId)
    .single();
  if (error) throw error;

  const normalizedWorking = normalizeLessonPlan(workingContent);
  if (stableStringify(normalizedWorking) === stableStringify(version.content)) {
    return currentVersionId;
  }

  const { versionId } = await freezeCheckpointVersion(lessonPlanId, normalizedWorking);
  return versionId;
}

/**
 * Deterministic JSON stringification with recursively sorted object keys.
 * Plain `JSON.stringify` isn't safe for this comparison: Postgres `jsonb`
 * does not preserve key insertion order, so `working_content` (as inserted
 * by the client) and a version's `content` (round-tripped through jsonb)
 * can be logically identical but stringify to different key orders.
 */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
