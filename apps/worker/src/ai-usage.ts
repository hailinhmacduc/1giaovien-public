import type { SupabaseClient } from "@supabase/supabase-js";
import type { AIGateway, GenerationUsage } from "@soanday/ai-contracts";

export type AiUsageArgs = {
  organizationId: string;
  userId: string;
  generationRunId?: string | null;
  provider: string;
  alias: string;
  success: boolean;
  usage?: GenerationUsage | null;
};

/** Returns provider telemetry when the selected gateway exposes it. */
export function gatewayUsage(gateway: AIGateway): GenerationUsage | null {
  const usage = (gateway as AIGateway & { lastUsage?: GenerationUsage | null }).lastUsage;
  return usage ?? null;
}

/**
 * Persists non-sensitive model telemetry only. Prompt/response content is
 * intentionally excluded; fake gateways have no usage and therefore retain
 * null token values instead of inventing numbers.
 */
export async function logAiUsage(db: SupabaseClient, args: AiUsageArgs): Promise<void> {
  const { error } = await db.from("ai_usage_events").insert({
    organization_id: args.organizationId,
    user_id: args.userId,
    generation_run_id: args.generationRunId ?? null,
    model_alias: args.alias,
    provider: args.usage?.providerLabel ?? args.provider,
    latency_ms: args.usage ? Math.max(0, Math.round(args.usage.latencyMs)) : null,
    input_tokens: args.usage?.promptTokens ?? null,
    output_tokens: args.usage?.completionTokens ?? null,
    success: args.success,
  });
  if (error) {
    console.error(`[worker] failed to log ai_usage_events (alias=${args.alias}):`, error);
  }
}
