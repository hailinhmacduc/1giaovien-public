import { UnrecoverableError } from "bullmq";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createGateway,
  InvalidModelOutputError,
  preschoolDraftJsonSchema,
  preschoolDraftSchema,
  preschoolGenerationInputSchema,
  preschoolGenerationPrompt,
  type AIGateway,
  type PreschoolDraft,
  type PreschoolGenerationInput,
} from "@soanday/ai-contracts";
import type { PreschoolGenerateJobPayload } from "@soanday/domain";
import { gatewayUsage, logAiUsage as persistAiUsage } from "../ai-usage.js";
import { createServiceSupabase } from "../supabase.js";
import { PRESCHOOL_PHOTO_BUCKET } from "@soanday/domain";
import { attachPexelsPhotos } from "./photos.js";

export type PreschoolRunStatus = "queued" | "running" | "completed" | "failed";
export interface PreschoolGenerationRun {
  id: string;
  planId: string | null;
  userId: string;
  organizationId: string;
  subscriptionId: string;
  input: unknown;
  status: PreschoolRunStatus;
  result: unknown;
  error: string | null;
  source: "fake" | "ai";
  repairStartedAt: string | null;
  expiresAt: string;
}

type RepairClaim =
  | { state: "acquired" }
  | { state: "in_progress" }
  | { state: "terminal"; run: PreschoolGenerationRun }
  | { state: "not_found" };

type GenerationOutcome =
  | { kind: "draft"; draft: PreschoolDraft }
  | { kind: "invalid" }
  | { kind: "in_progress" }
  | { kind: "terminal"; run: PreschoolGenerationRun };

interface AttemptContext {
  attemptsMade: number;
  maxAttempts: number | undefined;
}

interface Dependencies {
  loadRun(runId: string): Promise<PreschoolGenerationRun | null>;
  assertEligible(run: PreschoolGenerationRun): Promise<void>;
  markRunning(runId: string): Promise<boolean>;
  beginRepair(runId: string): Promise<RepairClaim>;
  settle(runId: string, status: "completed" | "failed", result: PreschoolDraft | null, error: string | null): Promise<PreschoolGenerationRun>;
  gateway: AIGateway;
  logUsage(run: PreschoolGenerationRun, gateway: AIGateway, success: boolean): Promise<void>;
  providerSource: "fake" | "ai";
  now(): Date;
  /** Adds Pexels fallback photos to empty visuals; optional so tests stay offline. */
  attachPhotos?(draft: PreschoolDraft, run: PreschoolGenerationRun): Promise<PreschoolDraft>;
}

function parseJob(raw: unknown): PreschoolGenerateJobPayload {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new UnrecoverableError("invalid_preschool_generation_job");
  const entries = Object.entries(raw as Record<string, unknown>);
  const runId = (raw as { runId?: unknown }).runId;
  if (entries.length !== 1 || typeof runId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(runId)) {
    throw new UnrecoverableError("invalid_preschool_generation_job");
  }
  return { runId };
}

function mapRun(row: Record<string, unknown>): PreschoolGenerationRun {
  return {
    id: String(row.id),
    planId: typeof row.plan_id === "string" ? row.plan_id : null,
    userId: String(row.user_id),
    organizationId: String(row.organization_id),
    subscriptionId: String(row.subscription_id),
    input: row.input,
    status: row.status as PreschoolRunStatus,
    result: row.result,
    error: typeof row.error === "string" ? row.error : null,
    source: row.source as "fake" | "ai",
    repairStartedAt: typeof row.repair_started_at === "string" ? row.repair_started_at : null,
    expiresAt: String(row.expires_at),
  };
}

function defaultDependencies(db: SupabaseClient): Omit<Dependencies, "gateway"> {
  return {
    async loadRun(runId) {
      const result = await db.from("preschool_generation_runs")
        .select("id,plan_id,user_id,organization_id,subscription_id,input,status,result,error,source,repair_started_at,expires_at")
        .eq("id", runId)
        .maybeSingle();
      if (result.error) throw result.error;
      return result.data ? mapRun(result.data as Record<string, unknown>) : null;
    },
    async assertEligible(run) {
      const [settings, profile, membership, subscription] = await Promise.all([
        db.from("teacher_workspace_settings").select("preschool_enabled").eq("user_id", run.userId).maybeSingle(),
        db.from("teacher_profiles").select("onboarding_required").eq("user_id", run.userId).maybeSingle(),
        db.from("organization_members").select("user_id").eq("organization_id", run.organizationId).eq("user_id", run.userId).maybeSingle(),
        db.from("subscriptions").select("id,status,current_period_end,team_id").eq("id", run.subscriptionId).maybeSingle(),
      ]);
      const failed = [settings, profile, membership, subscription].find((result) => result.error);
      if (failed?.error) throw failed.error;
      const active = subscription.data
        && subscription.data.team_id === run.organizationId
        && ["ACTIVE", "PAST_DUE"].includes(String(subscription.data.status))
        && new Date(String(subscription.data.current_period_end)).getTime() > Date.now();
      if (!settings.data?.preschool_enabled || profile.data?.onboarding_required !== false || !membership.data || !active) {
        throw Object.assign(new Error("preschool_account_disabled"), { code: "preschool_account_disabled" });
      }
    },
    async markRunning(runId) {
      const result = await db.from("preschool_generation_runs")
        .update({ status: "running" })
        .eq("id", runId)
        .in("status", ["queued", "running"])
        .select("id")
        .maybeSingle();
      if (result.error) throw result.error;
      return Boolean(result.data);
    },
    async beginRepair(runId) {
      const result = await db.rpc("preschool_generation_begin_repair", { p_run_id: runId });
      if (result.error) throw result.error;
      const value = result.data as Record<string, unknown> | null;
      if (!value || typeof value.state !== "string") throw new Error("preschool_generation_repair_claim_invalid");
      if (value.state === "terminal" && value.run && typeof value.run === "object") {
        return { state: "terminal", run: mapRun(value.run as Record<string, unknown>) };
      }
      if (value.state === "acquired" || value.state === "in_progress" || value.state === "not_found") {
        return { state: value.state };
      }
      throw new Error("preschool_generation_repair_claim_invalid");
    },
    async settle(runId, status, result, error) {
      const settled = await db.rpc("preschool_generation_settle", {
        p_run_id: runId,
        p_status: status,
        p_result: result,
        p_error: error,
      });
      if (settled.error) throw settled.error;
      if (!settled.data || settled.data.reason === "RUN_NOT_FOUND") throw new Error("preschool_generation_run_missing");
      return mapRun(settled.data as Record<string, unknown>);
    },
    async logUsage(run, gateway, success) {
      await persistAiUsage(db, {
        organizationId: run.organizationId,
        userId: run.userId,
        provider: process.env.AI_PROVIDER ?? "fake",
        alias: "writer",
        success,
        usage: gatewayUsage(gateway),
      });
    },
    providerSource: (process.env.AI_PROVIDER ?? "fake") === "fake" ? "fake" : "ai",
    now: () => new Date(),
    attachPhotos: (draft, run) => attachPexelsPhotos(draft, {
      userId: run.userId,
      apiKey: process.env.PEXELS_API_KEY?.trim() || undefined,
      upload: async (path, bytes) => {
        const uploaded = await db.storage.from(PRESCHOOL_PHOTO_BUCKET).upload(path, bytes, { contentType: "image/jpeg", upsert: true });
        return !uploaded.error;
      },
    }),
  };
}

function validateOutput(raw: unknown, input: PreschoolGenerationInput, runId: string): PreschoolDraft | null {
  const parsed = preschoolDraftSchema.safeParse(raw);
  if (!parsed.success) return null;
  const draft = parsed.data;
  if (draft.content.schemaVersion !== "preschool-plan-v3") return null;
  if (draft.ageGroup !== input.ageGroup
    || draft.kind !== input.kind
    || draft.content.domain !== input.domain
    || draft.content.durationMinutes !== input.durationMinutes) return null;
  const bytes = new TextEncoder().encode(JSON.stringify({ id: runId, plan: draft })).byteLength;
  return bytes <= 65_536 ? draft : null;
}

async function generateDraft(
  gateway: AIGateway,
  input: PreschoolGenerationInput,
  runId: string,
  beginRepair: (runId: string) => Promise<RepairClaim>,
): Promise<GenerationOutcome> {
  const base = { task: "preschool_generation", input, prompt: preschoolGenerationPrompt(input) };
  let first: unknown;
  try {
    first = await gateway.generateStructured<unknown>("writer", base, preschoolDraftJsonSchema);
  } catch (error) {
    if (!(error instanceof InvalidModelOutputError)) throw error;
    first = null;
  }
  const validated = validateOutput(first, input, runId);
  if (validated) return { kind: "draft", draft: validated };
  const claim = await beginRepair(runId);
  if (claim.state === "terminal") return { kind: "terminal", run: claim.run };
  if (claim.state === "in_progress") return { kind: "in_progress" };
  if (claim.state === "not_found") throw new UnrecoverableError("preschool_generation_run_missing");
  let repaired: unknown;
  try {
    repaired = await gateway.generateStructured<unknown>(
      "writer",
      { ...base, repair: true, prompt: `${base.prompt}\nLần trả lời trước không hợp lệ. Hãy tạo lại toàn bộ JSON đúng schema; đây là lần sửa duy nhất.` },
      preschoolDraftJsonSchema,
    );
  } catch {
    // A repair attempt is terminal regardless of failure class; allowing the
    // BullMQ retry to start a fresh repair cycle would exceed max-one repair.
    return { kind: "invalid" };
  }
  const repairedDraft = validateOutput(repaired, input, runId);
  return repairedDraft ? { kind: "draft", draft: repairedDraft } : { kind: "invalid" };
}

export async function runPreschoolGeneration(
  rawJob: unknown,
  attempt: AttemptContext,
  provided: Partial<Dependencies> = {},
): Promise<PreschoolGenerationRun> {
  const job = parseJob(rawJob);
  const needsBase = !provided.loadRun
    || !provided.assertEligible
    || !provided.markRunning
    || !provided.beginRepair
    || !provided.settle
    || !provided.logUsage
    || !provided.providerSource
    || !provided.now;
  const db = needsBase ? createServiceSupabase() : null;
  const base = db ? defaultDependencies(db) : null;
  const dependencies = {
    loadRun: provided.loadRun ?? base!.loadRun,
    assertEligible: provided.assertEligible ?? base!.assertEligible,
    markRunning: provided.markRunning ?? base!.markRunning,
    beginRepair: provided.beginRepair ?? base!.beginRepair,
    settle: provided.settle ?? base!.settle,
    logUsage: provided.logUsage ?? base!.logUsage,
    providerSource: provided.providerSource ?? base!.providerSource,
    now: provided.now ?? base!.now,
    attachPhotos: provided.attachPhotos ?? base?.attachPhotos,
  };
  const run = await dependencies.loadRun(job.runId);
  if (!run) throw new UnrecoverableError("preschool_generation_run_missing");
  if (run.status === "completed" || run.status === "failed") return run;
  const input = preschoolGenerationInputSchema.safeParse(run.input);
  if (!input.success) return dependencies.settle(run.id, "failed", null, "invalid_request");
  if (new Date(run.expiresAt).getTime() <= dependencies.now().getTime()) {
    return dependencies.settle(run.id, "failed", null, "generation_expired");
  }
  if (run.source !== dependencies.providerSource) {
    return dependencies.settle(run.id, "failed", null, "provider_mismatch");
  }
  if (run.repairStartedAt) return run;
  try {
    await dependencies.assertEligible(run);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "preschool_account_disabled") {
      return dependencies.settle(run.id, "failed", null, "account_disabled");
    }
    throw error;
  }
  if (!await dependencies.markRunning(run.id)) {
    const refreshed = await dependencies.loadRun(run.id);
    if (refreshed?.status === "completed" || refreshed?.status === "failed") return refreshed;
    throw new Error("preschool_generation_state_changed");
  }
  const gateway = provided.gateway ?? createGateway();
  let outcome: GenerationOutcome;
  try {
    outcome = await generateDraft(gateway, input.data, run.id, dependencies.beginRepair);
  } catch (error) {
    await dependencies.logUsage(run, gateway, false);
    const maxAttempts = attempt.maxAttempts ?? 1;
    if (attempt.attemptsMade + 1 >= maxAttempts) {
      return dependencies.settle(run.id, "failed", null, "provider_unavailable");
    }
    throw error;
  }
  if (outcome.kind === "terminal") return outcome.run;
  if (outcome.kind === "in_progress") {
    return await dependencies.loadRun(run.id) ?? { ...run, status: "running" };
  }
  if (outcome.kind === "invalid") {
    await dependencies.logUsage(run, gateway, false);
    return dependencies.settle(run.id, "failed", null, "invalid_ai_output");
  }
  await dependencies.logUsage(run, gateway, true);
  let finalDraft = outcome.draft;
  if (dependencies.attachPhotos) {
    try {
      const withPhotos = await dependencies.attachPhotos(outcome.draft, run);
      finalDraft = validateOutput(withPhotos, input.data, run.id) ?? outcome.draft;
    } catch {
      finalDraft = outcome.draft;
    }
  }
  return dependencies.settle(run.id, "completed", finalDraft, null);
}
