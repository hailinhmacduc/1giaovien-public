import { beforeEach, describe, expect, it, vi } from "vitest";
import { OutcomeSuggestionServiceError } from "@soanday/domain";

const usageRows: Array<Record<string, unknown>> = [];
const suggest = vi.hoisted(() => vi.fn());

vi.mock("../src/supabase.js", () => ({
  createServiceSupabase: () => ({
    from(table: string) {
      if (table !== "ai_usage_events") throw new Error(`Unexpected table ${table}`);
      return {
        insert: async (value: Record<string, unknown>) => {
          usageRows.push(value);
          return { error: null };
        },
      };
    },
  }),
}));

vi.mock("@soanday/domain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@soanday/domain")>()),
  suggestGroundedOutcomes: suggest,
}));

const { runSuggestOutcomes } = await import("../src/jobs/suggest-outcomes.js");

const job = {
  jobId: "suggest-1",
  organizationId: "22222222-2222-4222-8222-222222222222",
  userId: "11111111-1111-4111-8111-111111111111",
  scope: { gradeId: "g", subjectId: "s" },
  title: "Phân số",
  topic: "Phân số bằng nhau",
  allowSystemGrounding: true,
};

describe("outcome suggestion AI usage", () => {
  beforeEach(() => {
    usageRows.length = 0;
    suggest.mockReset();
  });

  it("records the suggestion call in ai_usage_events", async () => {
    suggest.mockResolvedValue({ items: [] });

    await runSuggestOutcomes(job);

    expect(usageRows).toHaveLength(1);
    expect(usageRows[0]).toMatchObject({
      organization_id: job.organizationId,
      user_id: job.userId,
      model_alias: "outcomes",
      success: true,
    });
  });

  it("does not invent a failed AI call for deterministic input errors", async () => {
    suggest.mockRejectedValue(new OutcomeSuggestionServiceError("needs_sgk_source"));

    await expect(runSuggestOutcomes(job)).rejects.toThrow(/suggestion_error/);
    expect(usageRows).toHaveLength(0);
  });

  it("records provider and transport failures", async () => {
    suggest.mockRejectedValue(new Error("upstream timeout"));

    await expect(runSuggestOutcomes(job)).rejects.toThrow("upstream timeout");
    expect(usageRows).toHaveLength(1);
    expect(usageRows[0]).toMatchObject({ model_alias: "outcomes", success: false });
  });
});
