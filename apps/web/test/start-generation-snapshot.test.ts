import { describe, expect, it, vi } from "vitest";
import type { GroundingPackV1 } from "@soanday/domain";
import { startGeneration } from "../lib/lessons/start-generation.js";

const groundingPack: GroundingPackV1 = {
  schemaVersion: "grounding-pack-v1",
  scope: {
    gradeId: 11,
    subjectId: "11111111-1111-4111-8111-111111111111",
    editionId: "22222222-2222-4222-8222-222222222222",
    textbookLessonId: "33333333-3333-4333-8333-333333333333",
  },
  textbookLabel: "Toán 11 – Dãy số",
  lessonTitle: "Bài 5. Dãy số",
  pageStart: 40,
  pageEnd: 47,
  evidence: [{
    ref: "T1",
    kind: "text",
    sourceId: "44444444-4444-4444-8444-444444444444",
    chunkId: "55555555-5555-4555-8555-555555555555",
    assetId: null,
    editionId: "22222222-2222-4222-8222-222222222222",
    pageStart: 40,
    pageEnd: 40,
    contentHash: "a".repeat(64),
    headingPath: ["Dãy số"],
    text: "Dãy số là một hàm số.",
    label: null,
    caption: null,
  }],
};

describe("startGeneration grounding snapshot", () => {
  it("uses the stable run id and preserves the verified pack when repairing a queued run", async () => {
    const runId = "66666666-6666-4666-8666-666666666666";
    const generationQuery = {
      select: vi.fn(() => generationQuery),
      eq: vi.fn(() => generationQuery),
      maybeSingle: vi.fn(async () => ({ data: { id: runId, status: "queued" }, error: null })),
    };
    const lessonUpdate = { eq: vi.fn(async () => ({ error: null })) };
    const db = {
      from: vi.fn((table: string) => table === "generation_runs"
        ? generationQuery
        : { update: vi.fn(() => lessonUpdate) }),
    };
    const add = vi.fn(async () => undefined);

    await expect(startGeneration(db as never, { add } as never, {
      organizationId: "77777777-7777-4777-8777-777777777777",
      userId: "88888888-8888-4888-8888-888888888888",
      lessonPlanId: "99999999-9999-4999-8999-999999999999",
      idempotencyKey: "generation-repair-1",
      groundingPack,
    })).resolves.toEqual({ jobId: runId });

    expect(add).toHaveBeenCalledWith(
      "lesson.generate",
      expect.objectContaining({ jobId: runId, groundingPack }),
      expect.objectContaining({ jobId: runId, attempts: 3 }),
    );
  });
});
