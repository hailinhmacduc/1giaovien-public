import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Releases the lesson-plan quota reservation belonging to one failed run.
 * The database resolves the original CONSUME event from the run id and owns
 * the idempotency check, so the worker cannot refund another attempt for the
 * same lesson by mistake.
 */
export async function refundLessonGenerationQuota(
  db: Pick<SupabaseClient, "rpc">,
  generationRunId: string,
): Promise<Record<string, unknown>> {
  const result = await db.rpc("billing_refund_lesson_generation_quota", {
    p_generation_run_id: generationRunId,
  });
  if (result.error) throw result.error;
  return (result.data ?? {}) as Record<string, unknown>;
}

/**
 * Atomically marks one lesson AI run terminal and refunds its reservation.
 * The database normalizes the error code again and refuses completed runs, so
 * processor and Bull terminal-event settlement are safe to repeat.
 */
export async function failLessonAiRunAndRefund(
  db: Pick<SupabaseClient, "rpc">,
  generationRunId: string,
  errorCode: string,
): Promise<Record<string, unknown>> {
  const result = await db.rpc("fail_lesson_ai_run_and_refund", {
    p_generation_run_id: generationRunId,
    p_error_code: errorCode,
  });
  if (result.error) throw result.error;
  return (result.data ?? {}) as Record<string, unknown>;
}
