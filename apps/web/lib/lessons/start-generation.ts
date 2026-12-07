import type { SupabaseClient } from "@supabase/supabase-js";
import type { Queue } from "bullmq";
import type { GroundingPackV1 } from "@soanday/domain";
import { QUEUE } from "../queue.js";

export interface StartGenerationParams {
  organizationId: string;
  userId: string;
  lessonPlanId: string;
  idempotencyKey: string;
  /** Server-verified immutable SGK snapshot; never accepted from the browser. */
  groundingPack?: GroundingPackV1;
}

/** Postgres unique_violation error code. */
const UNIQUE_VIOLATION = "23505";

interface RunRow {
  id: string;
  status: string;
}

/**
 * Core "start generation" logic, injectable-client and injectable-queue
 * (same pattern as `createLessonDraft`/`ensureUserWorkspaceWith`) so it can
 * be exercised directly in an integration test without cookies or a route
 * handler.
 *
 * `db` MUST be a service-role client: `generation_runs` only has a SELECT
 * RLS policy for org members, so a session-bound client cannot insert into
 * it.
 *
 * Idempotent on `(organizationId, idempotencyKey)` (enforced by the
 * `generation_runs` unique constraint) in two layers:
 *
 * 1. **Row-level**: if a run already exists for the key, no second row is
 *    ever inserted (verified by the unique constraint, with a `23505`
 *    fallback for the concurrent-insert race).
 * 2. **Enqueue-level**: every `queue.add()` call for a run uses a *stable*
 *    BullMQ `jobId` (= the run's id), so enqueuing the same run twice can
 *    never create two jobs — see `enqueueGenerateJob`.
 *
 * That second layer is what makes this function self-healing: if a prior
 * attempt committed the `generation_runs` row but crashed before enqueuing
 * or before flipping the lesson to `generating` (process crash, Redis
 * hiccup, etc.), a retry with the same Idempotency-Key finds the row still
 * `queued` and repeats the enqueue + status update — safely, because the
 * stable jobId dedups and the status update is a plain idempotent write.
 */
export async function startGeneration(
  db: SupabaseClient,
  queue: Pick<Queue, "add">,
  params: StartGenerationParams
): Promise<{ jobId: string }> {
  const { organizationId, userId, lessonPlanId, idempotencyKey } = params;

  const existing = await findRunByIdempotencyKey(db, organizationId, idempotencyKey);
  if (existing) {
    return repairAndReturn(db, queue, existing, params);
  }

  const { data: run, error: insertError } = await db
    .from("generation_runs")
    .insert({
      organization_id: organizationId,
      lesson_plan_id: lessonPlanId,
      user_id: userId,
      run_type: "lesson_generate",
      status: "queued",
      stage: "queued",
      idempotency_key: idempotencyKey,
    })
    .select("id, status")
    .single();

  if (insertError) {
    // Concurrent request raced us to the same idempotency key — the unique
    // constraint on (organization_id, idempotency_key) rejected our insert.
    // The winning request's run row exists (or is about to); fall back to
    // the same self-healing path used for a normal repeat call.
    if (insertError.code === UNIQUE_VIOLATION) {
      const raceWinner = await findRunByIdempotencyKey(db, organizationId, idempotencyKey);
      if (raceWinner) return repairAndReturn(db, queue, raceWinner, params);
    }
    throw insertError;
  }

  const runId = run.id as string;

  // Order matters for crash-safety: the run row is committed first (so a
  // retry can find it), then the job is enqueued with a stable jobId, then
  // the lesson's status is flipped last. If either of the last two steps
  // throws, the row is left `queued` and a retry repairs it via
  // repairAndReturn.
  await enqueueGenerateJob(queue, runId, params);

  const { error: statusError } = await db
    .from("lesson_plans")
    .update({ status: "generating" })
    .eq("id", lessonPlanId);
  if (statusError) throw statusError;

  return { jobId: runId };
}

/**
 * Self-healing path for an already-existing run (found either by a normal
 * repeat call, or by losing the insert race to a `23505`). If the run is
 * still `queued`, a previous attempt may have committed the row but never
 * successfully enqueued the job / flipped the lesson status — repeat both
 * steps. Both are idempotent (stable BullMQ jobId dedups; the lesson status
 * update just re-writes the same value), so repairing an already-enqueued
 * `queued` run is harmless. Once the run has moved past `queued`
 * (`generating`/`completed`/`failed`), skip the repair entirely — the run
 * is already fully started (or finished) and re-enqueuing risks reviving
 * work a later stage has already moved past.
 */
async function repairAndReturn(
  db: SupabaseClient,
  queue: Pick<Queue, "add">,
  run: RunRow,
  params: StartGenerationParams
): Promise<{ jobId: string }> {
  if (run.status === "queued") {
    await enqueueGenerateJob(queue, run.id, params);
    const { error: statusError } = await db
      .from("lesson_plans")
      .update({ status: "generating" })
      .eq("id", params.lessonPlanId);
    if (statusError) throw statusError;
  }
  return { jobId: run.id };
}

/**
 * Enqueues the `lesson.generate` job for a run with a stable BullMQ
 * `jobId` (= `runId`). BullMQ refuses to create a second job for an
 * `jobId` that's already present in the queue (verified empirically: a
 * second `add()` with a colliding `jobId` is a no-op, the original job's
 * data wins), which is what makes repeating this call from
 * `repairAndReturn` safe.
 */
function enqueueGenerateJob(
  queue: Pick<Queue, "add">,
  runId: string,
  params: StartGenerationParams
): Promise<unknown> {
  const { organizationId, userId, lessonPlanId, idempotencyKey, groundingPack } = params;
  return queue.add(
    QUEUE.generate,
    { jobId: runId, organizationId, userId, lessonPlanId, idempotencyKey, groundingPack },
    {
      jobId: runId,
      // Provider/network failures are retried by BullMQ; deterministic model
      // validation failures return normally after refunding quota and are not
      // retried. Stable job ids preserve idempotency across every attempt.
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { age: 86_400, count: 10_000 },
      removeOnFail: { age: 604_800, count: 10_000 },
    }
  );
}

async function findRunByIdempotencyKey(
  db: SupabaseClient,
  organizationId: string,
  idempotencyKey: string
): Promise<RunRow | undefined> {
  const { data, error } = await db
    .from("generation_runs")
    .select("id, status")
    .eq("organization_id", organizationId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();
  if (error) throw error;
  return data ? { id: data.id as string, status: data.status as string } : undefined;
}
