import { UnrecoverableError } from "bullmq";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createGateway, type OutcomeSuggestions } from "@soanday/ai-contracts";
import { resolveGroundingPack } from "@soanday/db";
import {
  OutcomeSuggestionServiceError,
  suggestGroundedOutcomes,
} from "@soanday/domain";
import { createServiceSupabase } from "../supabase.js";
import { gatewayUsage, logAiUsage } from "../ai-usage.js";

export interface SuggestOutcomesJob {
  jobId: string;
  organizationId: string;
  userId: string;
  scope: unknown;
  title: string;
  topic: string;
  allowSystemGrounding: boolean;
}

/** Executes one asynchronous source-bound suggestion request. */
export async function runSuggestOutcomes(
  job: SuggestOutcomesJob,
): Promise<{ items: OutcomeSuggestions["outcomes"] }> {
  const db = createServiceSupabase();
  // One gateway instance per job so its per-call telemetry can be read back
  // for `ai_usage_events` — the suggestion path used to spend tokens without
  // ever showing up in the Admin quota screen.
  const gateway = createGateway();
  try {
    const suggestions = await suggestGroundedOutcomes({
      db,
      gateway,
      scope: job.scope,
      title: job.title,
      topic: job.topic,
      allowSystemGrounding: job.allowSystemGrounding,
      retrieveGroundingPack: (inputDb, args) => resolveGroundingPack(inputDb as SupabaseClient, args),
    });
    await logAiUsage(db, {
      organizationId: job.organizationId,
      userId: job.userId,
      provider: process.env.AI_PROVIDER ?? "fake",
      alias: "outcomes",
      success: true,
      usage: gatewayUsage(gateway),
    });
    return suggestions;
  } catch (error) {
    // Deterministic input/contract errors (no usage recorded) never reached a
    // model, so they must not be logged as failed AI calls.
    const usage = gatewayUsage(gateway);
    if (usage || !(error instanceof OutcomeSuggestionServiceError)) {
      await logAiUsage(db, {
        organizationId: job.organizationId,
        userId: job.userId,
        provider: process.env.AI_PROVIDER ?? "fake",
        alias: "outcomes",
        success: false,
        usage,
      });
    }
    // Source/title/contract errors are deterministic and must not burn all
    // BullMQ attempts. Provider and transport errors remain ordinary throws so
    // the queue's bounded retry/backoff can recover them.
    if (error instanceof OutcomeSuggestionServiceError) {
      throw new UnrecoverableError(`suggestion_error:${error.code}`);
    }
    throw error;
  }
}
