import { describe, expect, it } from "vitest";
import { QUEUE } from "@soanday/domain";
import {
  parseWorkerConcurrency,
  resolveWorkerConcurrencies,
  workerConcurrencyForQueue,
} from "../src/index.js";

describe("lesson worker concurrency", () => {
  it("defaults to one job and clamps unsafe values", () => {
    expect(parseWorkerConcurrency(undefined)).toBe(1);
    expect(parseWorkerConcurrency("not-a-number")).toBe(1);
    expect(parseWorkerConcurrency("0")).toBe(1);
    expect(parseWorkerConcurrency("2")).toBe(2);
    expect(parseWorkerConcurrency("99")).toBe(8);
  });

  it("keeps fast and authoring interactive concurrency independently bounded", () => {
    const resolved = resolveWorkerConcurrencies({
      LESSON_GENERATE_CONCURRENCY: "4",
      LESSON_REWRITE_CONCURRENCY: "5",
      AI_SUGGEST_CONCURRENCY: "3",
      AI_FAST_CONCURRENCY: "8",
      AI_AUTHORING_CONCURRENCY: "6",
    });
    expect(resolved).toEqual({
      lessonGenerate: 4,
      lessonRewrite: 5,
      suggestion: 3,
      interactiveFast: 8,
      interactiveAuthoring: 6,
    });
    expect(workerConcurrencyForQueue(QUEUE.generate, resolved)).toBe(4);
    expect(workerConcurrencyForQueue(QUEUE.lessonRewrite, resolved)).toBe(5);
    expect(workerConcurrencyForQueue(QUEUE.suggest, resolved)).toBe(3);
    expect(workerConcurrencyForQueue(QUEUE.interactiveFast, resolved)).toBe(8);
    expect(workerConcurrencyForQueue(QUEUE.interactiveAuthoring, resolved)).toBe(6);
    expect(workerConcurrencyForQueue(QUEUE.slideIntake, resolved)).toBe(6);

    expect(resolveWorkerConcurrencies({
      AI_FAST_CONCURRENCY: "99",
      AI_AUTHORING_CONCURRENCY: "0",
    })).toMatchObject({
      lessonRewrite: 2,
      interactiveFast: 8,
      interactiveAuthoring: 1,
    });
  });
});
