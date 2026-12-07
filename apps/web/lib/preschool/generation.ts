import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Queue } from "bullmq";
import {
  preschoolDraftSchema,
  type PreschoolDraft,
  type PreschoolGenerationInput,
} from "@soanday/ai-contracts/src/preschool.js";
import { QUEUE, getQueue } from "../queue.js";
import { assertEntitlement as assertBillingEntitlement } from "../billing/service.js";
import { createServiceSupabase } from "../supabase/service.js";

export type PreschoolGenerationStatus = "queued" | "running" | "completed" | "failed";
export interface PreschoolGenerationDto {
  id: string;
  planId: string | null;
  status: PreschoolGenerationStatus;
  result: PreschoolDraft | null;
  error: string | null;
  source: "fake" | "ai";
  expiresAt: string;
}

interface RunRow {
  id: string;
  plan_id: string | null;
  user_id: string;
  input: unknown;
  status: PreschoolGenerationStatus;
  result: unknown;
  error: unknown;
  source: "fake" | "ai";
  expires_at: string;
}

interface QueueLike {
  getJob(id: string): Promise<unknown>;
  add(name: string, data: { runId: string }, options: {
    jobId: string;
    attempts: number;
    backoff: { type: "exponential"; delay: number };
    removeOnComplete: { age: number; count: number };
    removeOnFail: { age: number; count: number };
  }): Promise<unknown>;
}

interface GenerationDependencies {
  serviceDb: SupabaseClient;
  queue?: QueueLike;
  assertEntitlement: (
    db: SupabaseClient,
    params: { userId: string; featureKey: string },
  ) => Promise<{ subscription: { id: string } }>;
  now(): Date;
}

export interface RequestPreschoolGeneration {
  userDb: SupabaseClient;
  userId: string;
  runId: string;
  input: PreschoolGenerationInput;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function conflict(): Error & { code: string } {
  return Object.assign(new Error("preschool_generation_conflict"), {
    code: "preschool_generation_conflict",
  });
}

function infrastructure(): Error & { code: string } {
  return Object.assign(new Error("preschool_generation_unavailable"), {
    code: "preschool_generation_unavailable",
  });
}

export function preschoolGenerationDto(row: RunRow): PreschoolGenerationDto {
  const parsedResult = row.result === null ? null : preschoolDraftSchema.safeParse(row.result);
  if (parsedResult && !parsedResult.success) throw infrastructure();
  return {
    id: row.id,
    planId: row.plan_id,
    status: row.status,
    result: parsedResult ? parsedResult.data : null,
    error: typeof row.error === "string" && /^[a-z0-9_]{1,80}$/u.test(row.error)
      ? row.error
      : null,
    source: row.source,
    expiresAt: row.expires_at,
  };
}

async function loadServiceRun(db: SupabaseClient, runId: string): Promise<RunRow | null> {
  const result = await db
    .from("preschool_generation_runs")
    .select("id,plan_id,user_id,input,status,result,error,source,expires_at")
    .eq("id", runId)
    .maybeSingle();
  if (result.error) throw result.error;
  return result.data as RunRow | null;
}

async function settleFailure(
  db: SupabaseClient,
  runId: string,
  error: "enqueue_failed" | "generation_expired",
): Promise<RunRow> {
  const settled = await db.rpc("preschool_generation_settle", {
    p_run_id: runId,
    p_status: "failed",
    p_result: null,
    p_error: error,
  });
  if (settled.error || !settled.data || settled.data.reason === "RUN_NOT_FOUND") {
    throw infrastructure();
  }
  return settled.data as RunRow;
}

async function enqueueMissing(queue: QueueLike, runId: string): Promise<void> {
  const current = await queue.getJob(runId);
  if (current) return;
  await queue.add(
    QUEUE.preschoolGenerate,
    { runId },
    {
      jobId: runId,
      attempts: 3,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: { age: 86_400, count: 10_000 },
      removeOnFail: { age: 604_800, count: 10_000 },
    },
  );
}

export async function requestPreschoolGeneration(
  request: RequestPreschoolGeneration,
  provided: Partial<GenerationDependencies> = {},
): Promise<PreschoolGenerationDto> {
  const dependencies: GenerationDependencies = {
    serviceDb: provided.serviceDb ?? createServiceSupabase(),
    queue: provided.queue,
    assertEntitlement: provided.assertEntitlement ?? assertBillingEntitlement,
    now: provided.now ?? (() => new Date()),
  };
  const queue = () => dependencies.queue ?? (getQueue(QUEUE.preschoolGenerate) as Queue);
  const existing = await loadServiceRun(dependencies.serviceDb, request.runId);
  if (existing) {
    if (existing.user_id !== request.userId || canonical(existing.input) !== canonical(request.input)) {
      throw conflict();
    }
    if (existing.status === "completed" || existing.status === "failed") {
      return preschoolGenerationDto(existing);
    }
    if (new Date(existing.expires_at).getTime() <= dependencies.now().getTime()) {
      return preschoolGenerationDto(await settleFailure(dependencies.serviceDb, request.runId, "generation_expired"));
    }
    try {
      await enqueueMissing(queue(), request.runId);
      return preschoolGenerationDto(existing);
    } catch {
      return preschoolGenerationDto(await settleFailure(dependencies.serviceDb, request.runId, "enqueue_failed"));
    }
  }

  const entitlement = await dependencies.assertEntitlement(request.userDb, {
    userId: request.userId,
    featureKey: "lesson_plan.create_ai",
  });
  const source = (process.env.AI_PROVIDER ?? "fake") === "fake" ? "fake" : "ai";
  const reserved = await dependencies.serviceDb.rpc("preschool_generation_reserve", {
    p_run_id: request.runId,
    p_user_id: request.userId,
    p_subscription_id: entitlement.subscription.id,
    p_input: request.input,
    p_source: source,
  });
  if (reserved.error) {
    if (/PRESCHOOL_RUN_CONFLICT/iu.test(reserved.error.message)) throw conflict();
    throw reserved.error;
  }
  const row = reserved.data as RunRow;
  if (row.status === "completed" || row.status === "failed") return preschoolGenerationDto(row);
  try {
    await enqueueMissing(queue(), request.runId);
    return preschoolGenerationDto(row);
  } catch {
    return preschoolGenerationDto(await settleFailure(dependencies.serviceDb, request.runId, "enqueue_failed"));
  }
}

export async function getPreschoolGeneration(
  userDb: SupabaseClient,
  runId: string,
): Promise<PreschoolGenerationDto | null> {
  const result = await userDb
    .from("preschool_generation_runs")
    .select("id,plan_id,user_id,input,status,result,error,source,expires_at")
    .eq("id", runId)
    .maybeSingle();
  if (result.error) throw result.error;
  return result.data ? preschoolGenerationDto(result.data as RunRow) : null;
}
