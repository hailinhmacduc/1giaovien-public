import { describe, expect, it, vi } from "vitest";
import type { GroundingPackV1 } from "@soanday/domain";
import { failLessonAiRunAndRefund, refundLessonGenerationQuota } from "../src/billing.js";
import { runGeneration } from "../src/jobs/generate-lesson.js";

describe("lesson generation quota settlement", () => {
  it("terminalizes a lesson AI rewrite through the stable run-scoped RPC", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { ok: true, refunded: true }, error: null });

    await failLessonAiRunAndRefund(
      { rpc } as never,
      "11111111-1111-4111-8111-111111111111",
      "provider_unavailable",
    );

    expect(rpc).toHaveBeenCalledWith("fail_lesson_ai_run_and_refund", {
      p_generation_run_id: "11111111-1111-4111-8111-111111111111",
      p_error_code: "provider_unavailable",
    });
  });

  it("refunds the reservation through the run-scoped idempotent RPC", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { ok: true, refunded: 1 }, error: null });

    await refundLessonGenerationQuota({ rpc } as never, "11111111-1111-4111-8111-111111111111");

    expect(rpc).toHaveBeenCalledWith("billing_refund_lesson_generation_quota", {
      p_generation_run_id: "11111111-1111-4111-8111-111111111111",
    });
  });

  it("surfaces an RPC failure so the failed settlement is observable", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: new Error("rpc unavailable") });

    await expect(
      refundLessonGenerationQuota({ rpc } as never, "11111111-1111-4111-8111-111111111111"),
    ).rejects.toThrow("rpc unavailable");
  });

  it("settles a retrieval failure after the run is terminalized", async () => {
    const refundFailedQuota = vi.fn().mockResolvedValue(undefined);
    const chains = new Map<string, Record<string, any>>();
    const from = vi.fn((table: string) => {
      const chain = chains.get(table) ?? {};
      chains.set(table, chain);
      chain.select ??= vi.fn(() => chain);
      chain.update ??= vi.fn(() => chain);
      chain.eq ??= vi.fn(() => chain);
      chain.in ??= vi.fn(() => chain);
      chain.single ??= vi.fn(async () => {
        if (table === "generation_runs") return { data: { status: "queued" }, error: null };
        if (table === "lesson_plans") {
          return {
            data: {
              title: "Bài kiểm thử",
              grade_id: 3,
              subject_id: "11111111-1111-4111-8111-111111111111",
              education_level_code: "primary",
              duration_minutes: 40,
              input_config: {
                outcomes: [],
                textbookScope: {
                  gradeId: 3,
                  subjectId: "11111111-1111-4111-8111-111111111111",
                  editionId: "66666666-6666-4666-8666-666666666666",
                  textbookLessonId: "77777777-7777-4777-8777-777777777777",
                },
              },
            },
            error: null,
          };
        }
        return { data: { name_vi: "Toán" }, error: null };
      });
      chain.single ??= vi.fn(async () => ({ data: null, error: null }));
      chain.update ??= vi.fn(() => chain);
      chain.eq ??= vi.fn(() => chain);
      return chain;
    });

    await expect(runGeneration({
      jobId: "22222222-2222-4222-8222-222222222222",
      organizationId: "33333333-3333-4333-8333-333333333333",
      userId: "44444444-4444-4444-8444-444444444444",
      lessonPlanId: "55555555-5555-4555-8555-555555555555",
      idempotencyKey: "generation-quota-test",
    }, {
      db: { from } as never,
      retrieveGroundingPack: async () => {
        throw Object.assign(new Error("edition_not_published"), { code: "edition_not_published" });
      },
      refundFailedQuota,
    })).rejects.toMatchObject({ code: "needs_sgk_source" });

    expect(refundFailedQuota).toHaveBeenCalledWith("22222222-2222-4222-8222-222222222222");
  });

  it("does not refund quota before the final BullMQ retry attempt", async () => {
    const refundFailedQuota = vi.fn().mockResolvedValue(undefined);
    const chains = new Map<string, Record<string, any>>();
    const from = vi.fn((table: string) => {
      const chain = chains.get(table) ?? {};
      chains.set(table, chain);
      chain.select ??= vi.fn(() => chain);
      chain.update ??= vi.fn(() => chain);
      chain.eq ??= vi.fn(() => chain);
      chain.in ??= vi.fn(() => chain);
      chain.single ??= vi.fn(async () => {
        if (table === "generation_runs") return { data: { status: "queued" }, error: null };
        if (table === "lesson_plans") {
          return {
            data: {
              title: "Bài kiểm thử",
              grade_id: 3,
              subject_id: "11111111-1111-4111-8111-111111111111",
              education_level_code: "primary",
              duration_minutes: 40,
              input_config: {
                outcomes: [],
                textbookScope: {
                  gradeId: 3,
                  subjectId: "11111111-1111-4111-8111-111111111111",
                  editionId: "66666666-6666-4666-8666-666666666666",
                  textbookLessonId: "77777777-7777-4777-8777-777777777777",
                },
              },
            },
            error: null,
          };
        }
        return { data: { name_vi: "Toán" }, error: null };
      });
      return chain;
    });

    await expect(runGeneration({
      jobId: "88888888-8888-4888-8888-888888888888",
      organizationId: "33333333-3333-4333-8333-333333333333",
      userId: "44444444-4444-4444-8444-444444444444",
      lessonPlanId: "55555555-5555-4555-8555-555555555555",
      idempotencyKey: "generation-quota-retry-test",
      attemptsMade: 0,
      maxAttempts: 3,
    }, {
      db: { from } as never,
      retrieveGroundingPack: async () => {
        throw Object.assign(new Error("edition_not_published"), { code: "edition_not_published" });
      },
      refundFailedQuota,
    })).rejects.toMatchObject({ code: "needs_sgk_source" });

    expect(refundFailedQuota).not.toHaveBeenCalled();
  });

  it("uses the web-verified grounding snapshot without re-reading mutable source state", async () => {
    const subjectId = "11111111-1111-4111-8111-111111111111";
    const scope = {
      gradeId: 11,
      subjectId,
      editionId: "66666666-6666-4666-8666-666666666666",
      textbookLessonId: "77777777-7777-4777-8777-777777777777",
    };
    const groundingPack: GroundingPackV1 = {
      schemaVersion: "grounding-pack-v1",
      scope,
      textbookLabel: "Toán 11 – Dãy số",
      lessonTitle: "Bài 5. Dãy số",
      pageStart: 40,
      pageEnd: 47,
      evidence: [{
        ref: "T1",
        kind: "text",
        sourceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        chunkId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        assetId: null,
        editionId: scope.editionId,
        pageStart: 40,
        pageEnd: 40,
        contentHash: "a".repeat(64),
        headingPath: ["Dãy số"],
        text: "Dãy số là một hàm số xác định trên tập số nguyên dương.",
        label: null,
        caption: null,
      }],
    };
    const chains = new Map<string, Record<string, any>>();
    const from = vi.fn((table: string) => {
      const chain = chains.get(table) ?? {};
      chains.set(table, chain);
      chain.select ??= vi.fn(() => chain);
      chain.update ??= vi.fn(() => chain);
      chain.eq ??= vi.fn(() => chain);
      chain.in ??= vi.fn(() => chain);
      chain.single ??= vi.fn(async () => {
        if (table === "generation_runs") return { data: { status: "queued" }, error: null };
        if (table === "lesson_plans") {
          return {
            data: {
              title: groundingPack.lessonTitle,
              grade_id: scope.gradeId,
              subject_id: subjectId,
              education_level_code: "secondary",
              duration_minutes: 45,
              input_config: { outcomes: [], textbookScope: scope },
            },
            error: null,
          };
        }
        return { data: { name_vi: "Toán" }, error: null };
      });
      return chain;
    });
    const retrieveGroundingPack = vi.fn(async () => {
      throw new Error("worker must not re-read the source");
    });
    const gateway = {
      generateStructured: vi.fn(async () => {
        throw new Error("stop_after_snapshot_boundary");
      }),
    };

    await expect(runGeneration({
      jobId: "22222222-2222-4222-8222-222222222222",
      organizationId: "33333333-3333-4333-8333-333333333333",
      userId: "44444444-4444-4444-8444-444444444444",
      lessonPlanId: "55555555-5555-4555-8555-555555555555",
      idempotencyKey: "generation-snapshot-test",
      groundingPack,
      attemptsMade: 0,
      maxAttempts: 3,
    }, {
      db: { from } as never,
      gateway: gateway as never,
      retrieveGroundingPack,
      refundFailedQuota: vi.fn(async () => undefined),
    })).rejects.toThrow("stop_after_snapshot_boundary");

    expect(retrieveGroundingPack).not.toHaveBeenCalled();
    expect(gateway.generateStructured).toHaveBeenCalledTimes(1);
  });
});
