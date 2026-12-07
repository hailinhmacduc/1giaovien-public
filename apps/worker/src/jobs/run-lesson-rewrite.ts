import { UnrecoverableError } from "bullmq";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  InvalidModelOutputError,
  buildLessonRewriteInput,
  createGateway,
  lessonRewriteSchemaFor,
  materializeLessonRewrite,
  parseLessonPlanV1,
  parseLessonPlanV2,
  type AIGateway,
  type GenerationUsage,
  type LessonPlanV1,
  type LessonPlanV2,
  type LessonRewriteMaterialization,
} from "@soanday/ai-contracts";
import {
  parseLessonRewriteJob,
  type LessonRewriteJobV1,
} from "@soanday/domain";
import { gatewayUsage, logAiUsage } from "../ai-usage.js";
import { failLessonAiRunAndRefund } from "../billing.js";
import { enqueueQualityCheck } from "../queues.js";
import { createServiceSupabase } from "../supabase.js";

const MAX_REWRITE_OUTPUT_BYTES = 256 * 1024;

export interface LessonRewriteExecution {
  attemptsMade: number;
  maxAttempts: number;
}

export interface LessonRewriteDependencies {
  db?: SupabaseClient;
  gateway?: AIGateway;
  enqueueQuality?: (versionId: string) => Promise<void>;
}

type StableLessonAiErrorCode =
  | "revision_conflict"
  | "membership_required"
  | "invalid_ai_output"
  | "invalid_sgk_citation"
  | "provider_unavailable"
  | "timeout"
  | "rate_limited"
  | "ai_unavailable"
  | "invalid_lesson_rewrite_job"
  | "internal_error"
  | "cancelled";

class LessonRewriteTerminalError extends UnrecoverableError {
  constructor(
    readonly code: StableLessonAiErrorCode,
    readonly settlementHandled: boolean,
    readonly skipEventSettlement = false,
  ) {
    super(code);
    this.name = "LessonRewriteTerminalError";
  }
}

class LessonRewriteRetryableError extends Error {
  constructor(readonly code: StableLessonAiErrorCode) {
    super(code);
    this.name = "LessonRewriteRetryableError";
  }
}

class LessonRewriteCommitAmbiguousError extends LessonRewriteRetryableError {
  constructor() {
    super("internal_error");
    this.name = "LessonRewriteCommitAmbiguousError";
  }
}

interface ClaimedRewrite {
  instruction: string;
  expectedRevision: number;
  current: LessonPlanV1 | LessonPlanV2;
  sourceSnapshot: unknown;
}

interface RpcResult {
  ok?: boolean;
  duplicate?: boolean;
  versionId?: unknown;
  reason?: unknown;
  runId?: unknown;
  lessonPlanId?: unknown;
  organizationId?: unknown;
  userId?: unknown;
  expectedRevision?: unknown;
  instruction?: unknown;
  workingContent?: unknown;
  workingSchemaVersion?: unknown;
  sourceSnapshot?: unknown;
}

interface WriterCallResult {
  candidate: unknown;
  usage: GenerationUsage | null;
}

type RewriteReconciliation =
  | { kind: "persisted"; versionId: string }
  | { kind: "absent" }
  | { kind: "terminal"; error: LessonRewriteTerminalError };

export async function runLessonRewrite(
  raw: unknown,
  execution: LessonRewriteExecution,
  dependencies: LessonRewriteDependencies = {},
): Promise<{ versionId: string }> {
  let job: LessonRewriteJobV1;
  try {
    job = parseLessonRewriteJob(raw);
  } catch {
    throw new LessonRewriteTerminalError("invalid_lesson_rewrite_job", false);
  }

  const db = dependencies.db ?? createServiceSupabase();
  const claim = await claimRewrite(db, job);
  if (claim.kind === "duplicate") {
    await enqueueQualitySafely(dependencies.enqueueQuality ?? enqueueQualityCheck, claim.versionId, job.runId);
    return { versionId: claim.versionId };
  }
  const claimed = claim.value;

  const gateway = dependencies.gateway ?? createGateway();
  const enqueueQuality = dependencies.enqueueQuality ?? enqueueQualityCheck;
  const provider = process.env.AI_PROVIDER ?? "fake";
  const schema = lessonRewriteSchemaFor(claimed.current);
  const baseInput = buildLessonRewriteInput({
    instruction: claimed.instruction,
    current: claimed.current,
  });
  let commitAttempted = false;
  let persisted: { versionId: string } | undefined;

  try {
    await setStage(db, job.runId, "generating");
    const first = await callWriter(db, gateway, job, provider, baseInput, schema);
    await setStage(db, job.runId, "validating");
    let materialized = materializeCandidate(claimed, first.candidate);
    await logUsageSafely(db, job, provider, first.usage, materialized.ok);
    if (!materialized.ok) {
      const repairInput = {
        ...baseInput,
        repair: {
          errors: materialized.errors,
          instruction: "Regenerate the complete canonical lesson and fix only these validation errors.",
        },
      };
      const repaired = await callWriter(db, gateway, job, provider, repairInput, schema);
      materialized = materializeCandidate(claimed, repaired.candidate);
      await logUsageSafely(db, job, provider, repaired.usage, materialized.ok);
    }
    if (!materialized.ok) {
      return terminalizeAndThrow(db, job.runId, materialized.code);
    }

    commitAttempted = true;
    persisted = await commitRewrite(db, job, claimed.expectedRevision, materialized.value);
    await enqueueQualitySafely(enqueueQuality, persisted.versionId, job.runId);
    return persisted;
  } catch (error) {
    if (persisted) return persisted;
    if (error instanceof LessonRewriteTerminalError) throw error;
    const code = normalizeLessonRewriteErrorCode(error);
    const attemptNumber = Math.max(0, execution.attemptsMade) + 1;
    const maxAttempts = Math.max(1, execution.maxAttempts);
    if (commitAttempted) {
      const reconciliation = await reconcilePersistedRewrite(db, job);
      if (reconciliation.kind === "persisted") {
        persisted = { versionId: reconciliation.versionId };
        await enqueueQualitySafely(enqueueQuality, persisted.versionId, job.runId);
        return persisted;
      }
      if (reconciliation.kind === "terminal") throw reconciliation.error;
    }
    if (error instanceof UnrecoverableError || attemptNumber >= maxAttempts) {
      await terminalizeAndThrow(db, job.runId, code);
    }
    throw new LessonRewriteRetryableError(code);
  }
}

async function setStage(
  db: SupabaseClient,
  runId: string,
  stage: "generating" | "validating",
): Promise<void> {
  const result = await db.from("generation_runs").update({ stage }).eq("id", runId);
  if (result.error) throw new LessonRewriteRetryableError("internal_error");
}

async function claimRewrite(
  db: SupabaseClient,
  job: LessonRewriteJobV1,
): Promise<{ kind: "duplicate"; versionId: string } | { kind: "claimed"; value: ClaimedRewrite }> {
  const result = await db.rpc("claim_lesson_rewrite_request", {
    p_generation_run_id: job.runId,
    p_lesson_plan_id: job.lessonPlanId,
    p_organization_id: job.organizationId,
    p_user_id: job.userId,
  });
  if (result.error) throw new LessonRewriteRetryableError("internal_error");
  const data = (result.data ?? {}) as RpcResult;
  if (data.ok === true && data.duplicate === true && isUuid(data.versionId)) {
    return { kind: "duplicate", versionId: data.versionId };
  }
  if (data.ok !== true || data.duplicate !== false) throwClaimFailure(data.reason);
  if (
    data.runId !== job.runId
    || data.lessonPlanId !== job.lessonPlanId
    || data.organizationId !== job.organizationId
    || data.userId !== job.userId
  ) {
    throw new LessonRewriteTerminalError("invalid_lesson_rewrite_job", false, true);
  }
  if (
    typeof data.instruction !== "string"
    || data.instruction.length < 1
    || data.instruction.length > 2_000
    || !Number.isInteger(data.expectedRevision)
    || (data.expectedRevision as number) < 0
  ) {
    throw new LessonRewriteTerminalError("internal_error", false);
  }
  const current = parseCurrentLesson(data.workingContent, data.workingSchemaVersion);
  if (!current) throw new LessonRewriteTerminalError("internal_error", false);
  return {
    kind: "claimed",
    value: {
      instruction: data.instruction,
      expectedRevision: data.expectedRevision as number,
      current,
      sourceSnapshot: data.sourceSnapshot,
    },
  };
}

function throwClaimFailure(reason: unknown): never {
  switch (reason) {
    case "REVISION_CONFLICT":
      throw new LessonRewriteTerminalError("revision_conflict", true, true);
    case "MEMBERSHIP_REQUIRED":
      throw new LessonRewriteTerminalError("membership_required", true, true);
    case "RUN_IDENTITY_MISMATCH":
    case "RUN_NOT_FOUND":
      throw new LessonRewriteTerminalError("invalid_lesson_rewrite_job", false, true);
    case "LESSON_NOT_FOUND":
      throw new LessonRewriteTerminalError("cancelled", false);
    case "RUN_TERMINAL":
    case "REQUEST_TERMINAL":
      throw new LessonRewriteTerminalError("internal_error", true, true);
    default:
      throw new LessonRewriteTerminalError("internal_error", false);
  }
}

async function callWriter(
  db: SupabaseClient,
  gateway: AIGateway,
  job: LessonRewriteJobV1,
  provider: string,
  input: unknown,
  schema: object,
): Promise<WriterCallResult> {
  try {
    const value = await gateway.generateStructured<unknown>("writer", input, schema);
    return { candidate: value, usage: snapshotGatewayUsage(gateway) };
  } catch (error) {
    const usage = snapshotGatewayUsage(gateway);
    if (error instanceof InvalidModelOutputError) return { candidate: undefined, usage };
    await logUsageSafely(db, job, provider, usage, false);
    throw error;
  }
}

async function logUsageSafely(
  db: SupabaseClient,
  job: LessonRewriteJobV1,
  provider: string,
  usage: GenerationUsage | null,
  success: boolean,
): Promise<void> {
  try {
    await logAiUsage(db, {
      organizationId: job.organizationId,
      userId: job.userId,
      generationRunId: job.runId,
      provider,
      alias: "writer",
      success,
      usage,
    });
  } catch {
    // Telemetry never controls rewrite settlement.
  }
}

function snapshotGatewayUsage(gateway: AIGateway): GenerationUsage | null {
  const usage = gatewayUsage(gateway);
  return usage ? { ...usage } : null;
}

function materializeCandidate(
  claim: ClaimedRewrite,
  candidate: unknown,
): LessonRewriteMaterialization {
  if (!serializedWithinLimit(candidate, MAX_REWRITE_OUTPUT_BYTES)) {
    return { ok: false, code: "invalid_ai_output", errors: ["candidate_too_large"] };
  }
  return materializeLessonRewrite({
    current: claim.current,
    candidate,
    sourceSnapshot: claim.sourceSnapshot,
  });
}

async function commitRewrite(
  db: SupabaseClient,
  job: LessonRewriteJobV1,
  expectedRevision: number,
  content: LessonPlanV1 | LessonPlanV2,
): Promise<{ versionId: string }> {
  const result = await db.rpc("commit_lesson_rewrite", {
    p_generation_run_id: job.runId,
    p_lesson_plan_id: job.lessonPlanId,
    p_organization_id: job.organizationId,
    p_user_id: job.userId,
    p_expected_revision: expectedRevision,
    p_content: content,
    p_schema_version: content.schemaVersion,
  });
  if (result.error) throw new LessonRewriteCommitAmbiguousError();
  const data = (result.data ?? {}) as RpcResult;
  if (data.ok === true && isUuid(data.versionId)) return { versionId: data.versionId };
  if (data.reason === "REVISION_CONFLICT") {
    throw new LessonRewriteTerminalError("revision_conflict", true, true);
  }
  if (data.reason === "MEMBERSHIP_REQUIRED") {
    throw new LessonRewriteTerminalError("membership_required", true, true);
  }
  if (data.reason === "RUN_TERMINAL") {
    throw new LessonRewriteTerminalError("internal_error", true, true);
  }
  throw new LessonRewriteCommitAmbiguousError();
}

async function reconcilePersistedRewrite(
  db: SupabaseClient,
  job: LessonRewriteJobV1,
): Promise<RewriteReconciliation> {
  const result = await db.rpc("claim_lesson_rewrite_request", {
    p_generation_run_id: job.runId,
    p_lesson_plan_id: job.lessonPlanId,
    p_organization_id: job.organizationId,
    p_user_id: job.userId,
  });
  if (result.error) throw new LessonRewriteRetryableError("internal_error");
  const data = (result.data ?? {}) as RpcResult;
  if (data.ok === true && data.duplicate === true && isUuid(data.versionId)) {
    return { kind: "persisted", versionId: data.versionId };
  }
  if (data.ok === true && data.duplicate === false) return { kind: "absent" };
  switch (data.reason) {
    case "REVISION_CONFLICT":
      return { kind: "terminal", error: new LessonRewriteTerminalError("revision_conflict", true, true) };
    case "MEMBERSHIP_REQUIRED":
      return { kind: "terminal", error: new LessonRewriteTerminalError("membership_required", true, true) };
    case "RUN_TERMINAL":
    case "REQUEST_TERMINAL":
      return { kind: "terminal", error: new LessonRewriteTerminalError("internal_error", true, true) };
    case "RUN_IDENTITY_MISMATCH":
    case "RUN_NOT_FOUND":
      return { kind: "terminal", error: new LessonRewriteTerminalError("invalid_lesson_rewrite_job", false, true) };
    case "LESSON_NOT_FOUND":
      return { kind: "terminal", error: new LessonRewriteTerminalError("cancelled", false) };
    default:
      throw new LessonRewriteRetryableError("internal_error");
  }
}

async function terminalizeAndThrow(
  db: SupabaseClient,
  runId: string,
  code: StableLessonAiErrorCode,
): Promise<never> {
  let handled = false;
  try {
    await failLessonAiRunAndRefund(db, runId, code);
    handled = true;
  } catch {
    // The Bull final-event handler repeats this idempotently.
  }
  throw new LessonRewriteTerminalError(code, handled);
}

async function enqueueQualitySafely(
  enqueueQuality: (versionId: string) => Promise<void>,
  versionId: string,
  runId: string,
): Promise<void> {
  try {
    await enqueueQuality(versionId);
  } catch {
    console.error("lesson_rewrite_quality_enqueue_failed", { runId, versionId });
  }
}

export async function handleLessonRewriteFailedEvent(
  job: { id?: string; data?: unknown; attemptsMade: number; opts: { attempts?: number } } | undefined,
  error: unknown,
  dependencies: Pick<LessonRewriteDependencies, "db" | "enqueueQuality"> = {},
): Promise<void> {
  if (!job || !isUuid(job.id)) return;
  if (error instanceof LessonRewriteTerminalError) {
    if (error.settlementHandled || error.skipEventSettlement) return;
  } else if (!isFinalBullFailure(job, error)) {
    return;
  }
  const db = dependencies.db ?? createServiceSupabase();
  const identity = validBullJobIdentity(job.data, job.id);
  if (identity) {
    const reconciliation = await reconcilePersistedRewrite(db, identity);
    if (reconciliation.kind === "persisted") {
      await enqueueQualitySafely(
        dependencies.enqueueQuality ?? enqueueQualityCheck,
        reconciliation.versionId,
        identity.runId,
      );
      return;
    }
    if (reconciliation.kind === "terminal") {
      if (reconciliation.error.settlementHandled || reconciliation.error.skipEventSettlement) return;
      await failLessonAiRunAndRefund(db, identity.runId, reconciliation.error.code);
      return;
    }
  }
  await failLessonAiRunAndRefund(db, job.id, normalizeLessonRewriteErrorCode(error));
}

function validBullJobIdentity(raw: unknown, jobId: string): LessonRewriteJobV1 | null {
  try {
    const parsed = parseLessonRewriteJob(raw);
    return parsed.jobId === jobId && parsed.runId === jobId ? parsed : null;
  } catch {
    return null;
  }
}

function isFinalBullFailure(
  job: { attemptsMade: number; opts: { attempts?: number } },
  error: unknown,
): boolean {
  if (error instanceof UnrecoverableError) return true;
  if (error instanceof Error && error.message === "job stalled more than allowable limit") return true;
  return job.attemptsMade >= Math.max(1, job.opts.attempts ?? 1);
}

export function normalizeLessonRewriteErrorCode(error: unknown): StableLessonAiErrorCode {
  if (error instanceof LessonRewriteTerminalError || error instanceof LessonRewriteRetryableError) return error.code;
  const explicitCode = typeof (error as { code?: unknown } | null)?.code === "string"
    ? (error as { code: string }).code
    : "";
  if (isStableCode(explicitCode)) return explicitCode;
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  const status = typeof (error as { status?: unknown } | null)?.status === "number"
    ? (error as { status: number }).status
    : undefined;
  if (message.includes("rate limit") || message.includes("429") || status === 429) return "rate_limited";
  if (message.includes("timeout") || message.includes("timed out") || message.includes("etimedout") || message.includes("aborted") || status === 504 || status === 524) return "timeout";
  if (message.includes("connection error") || message.includes("econnreset") || message.includes("socket hang up") || status === 502 || status === 503) return "provider_unavailable";
  return "internal_error";
}

function parseCurrentLesson(content: unknown, schemaVersion: unknown): LessonPlanV1 | LessonPlanV2 | null {
  if (schemaVersion === "lesson-plan-v1") {
    const parsed = parseLessonPlanV1(content);
    return parsed.ok ? parsed.value : null;
  }
  if (schemaVersion === "lesson-plan-v2") {
    const parsed = parseLessonPlanV2(content);
    return parsed.ok ? parsed.value : null;
  }
  return null;
}

function serializedWithinLimit(value: unknown, limit: number): boolean {
  try {
    const serialized = JSON.stringify(value);
    return typeof serialized === "string" && new TextEncoder().encode(serialized).byteLength <= limit;
  } catch {
    return false;
  }
}

function isStableCode(value: string): value is StableLessonAiErrorCode {
  return value === "revision_conflict"
    || value === "membership_required"
    || value === "invalid_ai_output"
    || value === "invalid_sgk_citation"
    || value === "provider_unavailable"
    || value === "timeout"
    || value === "rate_limited"
    || value === "ai_unavailable"
    || value === "invalid_lesson_rewrite_job"
    || value === "internal_error"
    || value === "cancelled";
}

function isUuid(value: unknown): value is string {
  return typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}
