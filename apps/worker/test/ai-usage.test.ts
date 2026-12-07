import { describe, expect, it, vi } from "vitest";
import { gatewayUsage, logAiUsage } from "../src/ai-usage.js";

describe("AI usage telemetry", () => {
  it("persists provider token and latency usage without response content", async () => {
    const insert = vi.fn(async () => ({ error: null }));
    const db = { from: vi.fn(() => ({ insert })) } as never;

    await logAiUsage(db, {
      organizationId: "org-1",
      userId: "user-1",
      provider: "9router",
      alias: "writer",
      success: true,
      usage: {
        latencyMs: 12.6,
        promptTokens: 100,
        completionTokens: 40,
        totalTokens: 140,
        finishReason: "stop",
        providerLabel: "deepseek",
        resolvedModel: "deepseek-v4-flash",
      },
    });

    expect(insert).toHaveBeenCalledWith({
      organization_id: "org-1",
      user_id: "user-1",
      generation_run_id: null,
      model_alias: "writer",
      provider: "deepseek",
      latency_ms: 13,
      input_tokens: 100,
      output_tokens: 40,
      success: true,
    });
  });

  it("returns no fabricated usage for gateways without provider telemetry", () => {
    expect(gatewayUsage({ generateStructured: vi.fn() })).toBeNull();
  });
});
