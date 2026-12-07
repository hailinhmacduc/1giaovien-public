import { createHash } from "node:crypto";
import { QUEUE, type LessonRewriteJobV1 } from "@soanday/domain";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Queue } from "bullmq";

export interface StartLessonRewriteParams {
  organizationId: string;
  userId: string;
  lessonPlanId: string;
  baseVersionId: string;
  expectedRevision: number;
  instruction: string;
  /** UUID supplied in the HTTP Idempotency-Key header. */
  idempotencyKey: string;
  /** Present only for a new action whose quota and run must commit atomically. */
  subscriptionId?: string;
}

export class InvalidLessonRewriteRequestError extends Error {
  readonly code = "invalid_request" as const;

  constructor() {
    super("invalid_lesson_rewrite_request");
    this.name = "InvalidLessonRewriteRequestError";
  }
}

export class LessonRewriteStartError extends Error {
  constructor(readonly code: "idempotency_conflict" | "revision_conflict" | "not_found" | "invalid_request" | "internal_error") {
    super(code);
    this.name = "LessonRewriteStartError";
  }
}

interface CreateRunResult {
  ok: boolean;
  duplicate?: boolean;
  runId?: string;
  jobId?: string;
  status?: string;
  requestHash?: string;
  reason?: string;
}

interface ReplayLookupResult {
  ok: boolean;
  found?: boolean;
  runId?: string;
  status?: string;
  baseVersionId?: string;
  expectedRevision?: number;
  requestHash?: string;
  reason?: string;
}

export interface LessonRewriteReplay {
  runId: string;
  status: string;
  baseVersionId: string;
  expectedRevision: number;
  requestHash: string;
}

const TERMINAL_RUN_STATUSES = new Set(["completed", "failed", "cancelled"]);

const SAFE_START_REASONS: Record<string, LessonRewriteStartError["code"]> = {
  IDEMPOTENCY_CONFLICT: "idempotency_conflict",
  REVISION_CONFLICT: "revision_conflict",
  LESSON_NOT_FOUND: "not_found",
  BASE_VERSION_INVALID: "revision_conflict",
  MEMBERSHIP_REQUIRED: "not_found",
  INVALID_REQUEST: "invalid_request",
};

export function normalizeRewriteInstruction(value: unknown): string {
  if (typeof value !== "string") throw new InvalidLessonRewriteRequestError();
  const instruction = value.trim();
  if (instruction.length === 0 || instruction.length > 2_000) throw new InvalidLessonRewriteRequestError();
  return instruction;
}

export function lessonRewriteRequestHash(input: {
  lessonPlanId: string;
  baseVersionId: string;
  expectedRevision: number;
  instruction: string;
}): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

/**
 * Finds a prior action by its hardened internal key without reading the
 * private instruction table from PostgREST. The DB returns immutable fences
 * only; callers compare the supplied instruction through `requestHash`.
 */
export async function findLessonRewriteReplay(
  db: SupabaseClient,
  params: Pick<StartLessonRewriteParams, "organizationId" | "userId" | "lessonPlanId" | "idempotencyKey">,
): Promise<LessonRewriteReplay | null> {
  const { data, error } = await db.rpc("get_lesson_rewrite_replay", {
    p_organization_id: params.organizationId,
    p_user_id: params.userId,
    p_lesson_plan_id: params.lessonPlanId,
    p_idempotency_key: `rewrite:${params.lessonPlanId}:${params.idempotencyKey}`,
  });
  if (error) throw new LessonRewriteStartError("internal_error");
  const replay = data as ReplayLookupResult | null;
  if (!replay?.ok) throw new LessonRewriteStartError(SAFE_START_REASONS[replay?.reason ?? ""] ?? "internal_error");
  if (replay.found === false) return null;
  const { runId, status, baseVersionId, expectedRevision, requestHash } = replay;
  if (
    replay.found !== true
    || !isUuid(runId)
    || !isUuid(baseVersionId)
    || !Number.isInteger(expectedRevision)
    || expectedRevision! < 0
    || typeof status !== "string"
    || typeof requestHash !== "string"
    || !/^[0-9a-f]{64}$/.test(requestHash)
  ) throw new LessonRewriteStartError("internal_error");
  return {
    runId,
    status,
    baseVersionId,
    expectedRevision: expectedRevision as number,
    requestHash,
  };
}

/**
 * Creates/replays the durable rewrite run then publishes its identity-only
 * BullMQ payload. This boundary never receives lesson content or calls a model.
 */
export async function startLessonRewrite(
  db: SupabaseClient,
  queue: Pick<Queue, "add" | "getJob">,
  params: StartLessonRewriteParams,
): Promise<{ jobId: string; duplicate: boolean }> {
  const instruction = normalizeRewriteInstruction(params.instruction);
  const requestHash = lessonRewriteRequestHash({
    lessonPlanId: params.lessonPlanId,
    baseVersionId: params.baseVersionId,
    expectedRevision: params.expectedRevision,
    instruction,
  });
  const internalIdempotencyKey = `rewrite:${params.lessonPlanId}:${params.idempotencyKey}`;
  const rpcName = params.subscriptionId ? "reserve_lesson_rewrite_run" : "create_lesson_rewrite_run";
  const rpcParams = {
    p_organization_id: params.organizationId,
    p_user_id: params.userId,
    p_lesson_plan_id: params.lessonPlanId,
    p_idempotency_key: internalIdempotencyKey,
    p_base_version_id: params.baseVersionId,
    p_expected_revision: params.expectedRevision,
    p_request_hash: requestHash,
    p_instruction: instruction,
    ...(params.subscriptionId ? { p_subscription_id: params.subscriptionId } : {}),
  };
  const { data, error } = await db.rpc(rpcName, rpcParams);

  let run = data as CreateRunResult | null;
  // The atomic reservation RPC can commit successfully while its HTTP
  // response is lost. Re-read the immutable same-key fences before deciding
  // that the start failed; the UI also retains this action UUID for any
  // explicit retry. If no replay exists, the transaction left no quota/run.
  if (params.subscriptionId && (error || !run?.ok || !isUuid(run.runId) || run.jobId !== run.runId)) {
    let replay: LessonRewriteReplay | null = null;
    try {
      replay = await findLessonRewriteReplay(db, params);
    } catch {
      if (error) throw error;
    }
    if (replay) {
      if (
        replay.baseVersionId !== params.baseVersionId
        || replay.expectedRevision !== params.expectedRevision
        || replay.requestHash !== requestHash
      ) throw new LessonRewriteStartError("idempotency_conflict");
      run = {
        ok: true,
        duplicate: true,
        runId: replay.runId,
        jobId: replay.runId,
        status: replay.status,
        requestHash: replay.requestHash,
      };
    } else if (error) {
      // Preserve billing error details such as QUOTA_EXHAUSTED for the route's
      // existing safe billing mapper. Atomic SQL guarantees no orphan charge.
      throw error;
    }
  } else if (error) {
    throw new LessonRewriteStartError("internal_error");
  }

  if (!run?.ok) throw new LessonRewriteStartError(SAFE_START_REASONS[run?.reason ?? ""] ?? "internal_error");
  if (!isUuid(run.runId) || run.jobId !== run.runId || run.requestHash !== requestHash) {
    throw new LessonRewriteStartError(run?.requestHash && run.requestHash !== requestHash ? "idempotency_conflict" : "internal_error");
  }

  const duplicate = run.duplicate === true;
  if (TERMINAL_RUN_STATUSES.has(run.status ?? "")) return { jobId: run.runId, duplicate };

  // A repeated HTTP request must not add or settle a run that is already
  // durably represented in BullMQ under the stable job ID.
  if (duplicate && await queue.getJob(run.runId)) return { jobId: run.runId, duplicate };

  const payload: LessonRewriteJobV1 = {
    version: 1,
    jobId: run.runId,
    runId: run.runId,
    lessonPlanId: params.lessonPlanId,
    organizationId: params.organizationId,
    userId: params.userId,
  };
  try {
    await queue.add(QUEUE.lessonRewrite, payload, {
      jobId: run.runId,
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { age: 86_400, count: 10_000 },
      removeOnFail: { age: 604_800, count: 10_000 },
    });
  } catch (enqueueError) {
    let existingJob: unknown;
    try {
      existingJob = await queue.getJob(run.runId);
    } catch {
      // The outcome is ambiguous, so preserve the durable run for Task 6's
      // dispatcher instead of risking an erroneous terminal refund.
      throw enqueueError;
    }
    if (existingJob) return { jobId: run.runId, duplicate };
    if (!duplicate) {
      try {
        await db.rpc("fail_lesson_ai_run_and_refund", {
          p_generation_run_id: run.runId,
          p_error_code: "provider_unavailable",
        });
      } catch {
        // Preserve the original queue error; a later reconciler can observe
        // the durable run if the compensating RPC itself is unavailable.
      }
    }
    throw enqueueError;
  }

  return { jobId: run.runId, duplicate };
}

function isUuid(value: unknown): value is string {
  return typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
