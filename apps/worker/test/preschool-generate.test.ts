import { describe, expect, it, vi } from "vitest";
import { preschoolDraftJsonSchema } from "@soanday/ai-contracts";
import { runPreschoolGeneration } from "../src/preschool/generate.js";

const runId = "11111111-1111-4111-8111-111111111111";
const input = {
  topic: "Lá cây",
  ageGroup: "4-5" as const,
  kind: "activity" as const,
  domain: "cognitive" as const,
  durationMinutes: 25,
  objectives: "Quan sát lá.",
  materials: "Lá lớn.",
  notes: "",
  programFramework: "current-vietnam-preschool" as const,
  className: "",
  expectedOutcomes: "",
  childContext: "",
  organization: "",
  safetyAndInclusion: "",
  localRequirements: "",
};
const draft = {
  title: "Lá cây",
  ageGroup: "4-5" as const,
  kind: "activity" as const,
  scheduledDate: null,
  scheduledTime: null,
  content: {
    schemaVersion: "preschool-plan-v3" as const,
    theme: "Lá cây",
    domain: "cognitive" as const,
    durationMinutes: 25,
    summary: "Trẻ quan sát lá cây.",
    cover: "leaves" as const,
    objectives: { knowledge: ["Nhận biết lá."], skills: ["Quan sát."], attitude: ["Hứng thú."] },
    expectedOutcomes: ["Trẻ nói được màu lá."],
    materials: { teacher: [{ name: "Lá lớn", illustration: "leaves" as const }], children: [] },
    steps: [{ title: "Quan sát", minutes: 25, teacher: ["Cô đưa lá."], children: ["Trẻ quan sát."], observationCue: "Trẻ mô tả?", illustration: null }],
    details: { childContext: "", organization: "", safetyAndInclusion: "", familyConnection: "", evaluationAndAdjustment: "" },
  },
};
const run = {
  id: runId,
  planId: runId,
  userId: "22222222-2222-4222-8222-222222222222",
  organizationId: "33333333-3333-4333-8333-333333333333",
  subscriptionId: "44444444-4444-4444-8444-444444444444",
  input,
  status: "queued" as const,
  result: null,
  error: null,
  source: "fake" as const,
  repairStartedAt: null,
  expiresAt: "2099-01-01T00:00:00.000Z",
};

function dependencies(overrides: Record<string, unknown> = {}) {
  return {
    loadRun: vi.fn(async () => run),
    assertEligible: vi.fn(async () => undefined),
    markRunning: vi.fn(async () => true),
    beginRepair: vi.fn(async () => ({ state: "acquired" as const })),
    settle: vi.fn(async (_id: string, status: string, result: unknown, error: string | null) => ({ ...run, status, result, error })),
    gateway: { generateStructured: vi.fn(async () => draft) },
    logUsage: vi.fn(async () => undefined),
    providerSource: "fake",
    now: () => new Date("2026-09-13T00:00:00.000Z"),
    ...overrides,
  } as any;
}

describe("preschool generation worker", () => {
  it("attaches fallback photos before settling and keeps the plan when that fails", async () => {
    const ref = {
      kind: "pexels" as const,
      path: "22222222-2222-4222-8222-222222222222/pexels-42.jpg",
      alt: "leaf",
      photographer: "Lan",
      photographerUrl: "https://www.pexels.com/@lan",
      pexelsUrl: "https://www.pexels.com/photo/42/",
    };
    const withPhoto = { ...draft, content: { ...draft.content, cover: ref } };
    const attachPhotos = vi.fn(async () => withPhoto);
    const deps = dependencies({ attachPhotos });
    await runPreschoolGeneration({ runId }, { attemptsMade: 0, maxAttempts: 3 }, deps);
    expect(attachPhotos).toHaveBeenCalledWith(draft, run);
    expect(deps.settle).toHaveBeenCalledWith(runId, "completed", withPhoto, null);

    const failing = dependencies({ attachPhotos: vi.fn(async () => { throw new Error("storage down"); }) });
    await runPreschoolGeneration({ runId }, { attemptsMade: 0, maxAttempts: 3 }, failing);
    expect(failing.settle).toHaveBeenCalledWith(runId, "completed", draft, null);

    const invalid = dependencies({ attachPhotos: vi.fn(async () => ({ ...draft, content: { ...draft.content, cover: { kind: "pexels", path: "bad" } } })) });
    await runPreschoolGeneration({ runId }, { attemptsMade: 0, maxAttempts: 3 }, invalid);
    expect(invalid.settle).toHaveBeenCalledWith(runId, "completed", draft, null);
  });

  it("rejects legacy writer output so new AI plans are always visual v3", async () => {
    const legacy = {
      ...draft,
      content: {
        schemaVersion: "preschool-plan-v1" as const,
        theme: "Lá cây", domain: "cognitive" as const, durationMinutes: 25,
        objectives: "Quan sát lá.", preparation: "Lá lớn.",
        steps: [{ title: "Quan sát", description: "Trẻ quan sát." }], observations: "Ghi nhận.",
      },
    };
    const deps = dependencies({ gateway: { generateStructured: vi.fn(async () => legacy) } });
    await runPreschoolGeneration({ runId }, { attemptsMade: 0, maxAttempts: 3 }, deps);
    expect(deps.settle).toHaveBeenCalledWith(runId, "failed", null, "invalid_ai_output");
  });

  it("loads authoritative identity/input and settles validated output", async () => {
    const deps = dependencies();
    const result = await runPreschoolGeneration({ runId }, { attemptsMade: 0, maxAttempts: 3 }, deps);
    expect(deps.loadRun).toHaveBeenCalledWith(runId);
    expect(deps.gateway.generateStructured).toHaveBeenCalledWith("writer", expect.objectContaining({ task: "preschool_generation", input }), preschoolDraftJsonSchema);
    expect(deps.settle).toHaveBeenCalledWith(runId, "completed", draft, null);
    expect(result).toMatchObject({ status: "completed" });
  });

  it("keeps the durable plan identity through successful settlement", async () => {
    const deps = dependencies();
    const result = await runPreschoolGeneration({ runId }, { attemptsMade: 0, maxAttempts: 3 }, deps);
    expect(result).toMatchObject({ status: "completed", planId: runId });
    expect(deps.settle).toHaveBeenCalledWith(runId, "completed", draft, null);
  });

  it("repairs malformed output at most once then terminalizes invalid output", async () => {
    const gateway = { generateStructured: vi.fn().mockResolvedValue({ broken: true }) };
    const deps = dependencies({ gateway });
    const result = await runPreschoolGeneration({ runId }, { attemptsMade: 0, maxAttempts: 3 }, deps);
    expect(gateway.generateStructured).toHaveBeenCalledTimes(2);
    expect(deps.beginRepair).toHaveBeenCalledTimes(1);
    expect(deps.settle).toHaveBeenLastCalledWith(runId, "failed", null, "invalid_ai_output");
    expect(result).toMatchObject({ status: "failed" });
  });

  it("does not restart a repair cycle when the one repair call has a transport error", async () => {
    const gateway = {
      generateStructured: vi.fn()
        .mockResolvedValueOnce({ broken: true })
        .mockRejectedValueOnce(new Error("repair transport")),
    };
    const deps = dependencies({ gateway });
    await expect(runPreschoolGeneration({ runId }, { attemptsMade: 0, maxAttempts: 3 }, deps)).resolves.toMatchObject({ status: "failed" });
    expect(gateway.generateStructured).toHaveBeenCalledTimes(2);
    expect(deps.settle).toHaveBeenCalledWith(runId, "failed", null, "invalid_ai_output");
  });

  it.each([
    {
      name: "completed repair",
      repairResult: draft,
      expectedStatus: "completed",
      expectedError: null,
    },
    {
      name: "repair transport failure",
      repairResult: new Error("repair transport"),
      expectedStatus: "failed",
      expectedError: "invalid_ai_output",
    },
  ])("does not repeat provider or repair after $name settlement rejects", async ({ repairResult, expectedStatus, expectedError }) => {
    let durableRun = {
      ...run,
      status: "queued" as "queued" | "running",
      repairStartedAt: null as string | null,
    };
    const generateStructured = vi.fn().mockResolvedValueOnce({ broken: true });
    if (repairResult instanceof Error) generateStructured.mockRejectedValueOnce(repairResult);
    else generateStructured.mockResolvedValueOnce(repairResult);
    const gateway = { generateStructured };
    const settle = vi.fn(async () => {
      throw new Error("settlement unavailable");
    });
    const deps = dependencies({
      gateway,
      loadRun: vi.fn(async () => durableRun),
      beginRepair: vi.fn(async () => {
        durableRun = { ...durableRun, status: "running", repairStartedAt: "2026-09-13T00:01:00.000Z" };
        return { state: "acquired" as const };
      }),
      settle,
    });

    await expect(runPreschoolGeneration({ runId }, { attemptsMade: 0, maxAttempts: 3 }, deps)).rejects.toThrow("settlement unavailable");
    expect(settle).toHaveBeenCalledWith(runId, expectedStatus, expectedStatus === "completed" ? draft : null, expectedError);

    await expect(runPreschoolGeneration({ runId }, { attemptsMade: 1, maxAttempts: 3 }, deps)).resolves.toMatchObject({
      status: "running",
      repairStartedAt: "2026-09-13T00:01:00.000Z",
    });
    expect(gateway.generateStructured).toHaveBeenCalledTimes(2);
    expect(deps.beginRepair).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it("leaves an in-flight durable repair for the claiming processor to settle", async () => {
    const deps = dependencies({
      loadRun: vi.fn(async () => ({ ...run, status: "running", repairStartedAt: "2026-09-13T00:01:00.000Z" })),
    });
    const result = await runPreschoolGeneration({ runId }, { attemptsMade: 1, maxAttempts: 3 }, deps);
    expect(result).toMatchObject({ status: "running" });
    expect(deps.gateway.generateStructured).not.toHaveBeenCalled();
    expect(deps.beginRepair).not.toHaveBeenCalled();
    expect(deps.settle).not.toHaveBeenCalled();
  });

  it("rejects provider-source drift before invoking any provider", async () => {
    const deps = dependencies({ providerSource: "ai" });
    await runPreschoolGeneration({ runId }, { attemptsMade: 0, maxAttempts: 3 }, deps);
    expect(deps.gateway.generateStructured).not.toHaveBeenCalled();
    expect(deps.settle).toHaveBeenCalledWith(runId, "failed", null, "provider_mismatch");
  });

  it("does not resurrect terminal or expired runs", async () => {
    const terminal = dependencies({ loadRun: vi.fn(async () => ({ ...run, status: "failed", error: "enqueue_failed" })) });
    await runPreschoolGeneration({ runId }, { attemptsMade: 0, maxAttempts: 3 }, terminal);
    expect(terminal.gateway.generateStructured).not.toHaveBeenCalled();
    expect(terminal.settle).not.toHaveBeenCalled();

    const expired = dependencies({ now: () => new Date("2100-01-01T00:00:00.000Z") });
    await runPreschoolGeneration({ runId }, { attemptsMade: 0, maxAttempts: 3 }, expired);
    expect(expired.gateway.generateStructured).not.toHaveBeenCalled();
    expect(expired.settle).toHaveBeenCalledWith(runId, "failed", null, "generation_expired");
  });

  it("retries transport errors but settles the exhausted attempt", async () => {
    const transient = dependencies({ gateway: { generateStructured: vi.fn(async () => { throw new Error("transport"); }) } });
    await expect(runPreschoolGeneration({ runId }, { attemptsMade: 0, maxAttempts: 3 }, transient)).rejects.toThrow("transport");
    expect(transient.settle).not.toHaveBeenCalled();

    const exhausted = dependencies({ gateway: { generateStructured: vi.fn(async () => { throw new Error("transport"); }) } });
    await runPreschoolGeneration({ runId }, { attemptsMade: 2, maxAttempts: 3 }, exhausted);
    expect(exhausted.settle).toHaveBeenCalledWith(runId, "failed", null, "provider_unavailable");
  });

  it("rejects output that changes authoritative age/kind or exceeds the save envelope", async () => {
    for (const invalid of [
      { ...draft, ageGroup: "5-6" },
      { ...draft, kind: "week" },
      {
        ...draft,
        content: {
          ...draft.content,
          objectives: "o".repeat(5_000),
          preparation: "p".repeat(5_000),
          observations: "v".repeat(5_000),
          steps: Array.from({ length: 10 }, (_, index) => ({
            title: `Bước ${index + 1}`,
            description: "d".repeat(5_000),
          })),
        },
      },
    ]) {
      const deps = dependencies({ gateway: { generateStructured: vi.fn(async () => invalid) } });
      await runPreschoolGeneration({ runId }, { attemptsMade: 0, maxAttempts: 3 }, deps);
      expect(deps.settle).toHaveBeenLastCalledWith(runId, "failed", null, "invalid_ai_output");
    }
  });
});
