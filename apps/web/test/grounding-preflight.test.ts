import { describe, expect, it, vi } from "vitest";
import type { GroundingPackV1 } from "@soanday/domain";
import {
  GroundingPreflightSourceError,
  preflightGroundingPack,
} from "../lib/lessons/grounding-preflight.js";

const scope = {
  gradeId: 11,
  subjectId: "11111111-1111-4111-8111-111111111111",
  editionId: "22222222-2222-4222-8222-222222222222",
  textbookLessonId: "33333333-3333-4333-8333-333333333333",
};

const pack: GroundingPackV1 = {
  schemaVersion: "grounding-pack-v1",
  scope,
  textbookLabel: "Toán 11 – Bài 5. Dãy số",
  lessonTitle: "Bài 5. Dãy số",
  pageStart: 40,
  pageEnd: 47,
  evidence: [{
    ref: "T1",
    kind: "text",
    sourceId: "44444444-4444-4444-8444-444444444444",
    chunkId: "55555555-5555-4555-8555-555555555555",
    assetId: null,
    editionId: scope.editionId,
    pageStart: 40,
    pageEnd: 40,
    contentHash: "a".repeat(64),
    headingPath: ["Bài 5. Dãy số"],
    text: "Dãy số là một hàm số xác định trên tập hợp các số nguyên dương.",
    label: null,
    caption: null,
  }],
};

describe("grounding generation preflight", () => {
  it("retries a bounded transient database failure and returns one frozen pack", async () => {
    const resolve = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("db termination"), { code: "57P01" }))
      .mockResolvedValue(pack);
    const wait = vi.fn(async () => undefined);

    await expect(preflightGroundingPack({} as never, {
      scope,
      lessonTitle: pack.lessonTitle,
      query: "Bài 5. Dãy số",
      allowSystemGrounding: true,
      resolve,
      wait,
    })).resolves.toEqual(pack);

    expect(resolve).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(150);
  });

  it("fails closed without retry when the selected immutable source is unavailable", async () => {
    const resolve = vi.fn().mockRejectedValue(Object.assign(new Error("lesson_not_published"), {
      code: "lesson_not_published",
    }));
    const wait = vi.fn(async () => undefined);

    await expect(preflightGroundingPack({} as never, {
      scope,
      lessonTitle: pack.lessonTitle,
      query: "Bài 5. Dãy số",
      allowSystemGrounding: true,
      resolve,
      wait,
    })).rejects.toBeInstanceOf(GroundingPreflightSourceError);

    expect(resolve).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });

  it("rejects a resolver response bound to a different scope", async () => {
    await expect(preflightGroundingPack({} as never, {
      scope,
      lessonTitle: pack.lessonTitle,
      query: "Bài 5. Dãy số",
      allowSystemGrounding: true,
      resolve: vi.fn(async () => ({
        ...pack,
        scope: { ...scope, textbookLessonId: "66666666-6666-4666-8666-666666666666" },
      })),
      wait: vi.fn(async () => undefined),
    })).rejects.toBeInstanceOf(GroundingPreflightSourceError);
  });

  it("keeps 100 concurrent selected-source preflights isolated and bounded to one resolve each", async () => {
    const resolve = vi.fn(async () => pack);

    const results = await Promise.all(Array.from({ length: 100 }, (_, index) => preflightGroundingPack(
      { requestId: index } as never,
      {
        scope,
        lessonTitle: pack.lessonTitle,
        query: `Bài 5. Dãy số request ${index}`,
        allowSystemGrounding: true,
        resolve,
        wait: vi.fn(async () => undefined),
      },
    )));

    expect(results).toHaveLength(100);
    expect(results).toEqual(Array.from({ length: 100 }, () => pack));
    expect(resolve).toHaveBeenCalledTimes(100);
  });
});
