import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  LESSON_REWRITE_MAX_PAYLOAD_BYTES,
  parseLessonRewriteJob,
} from "../src/lesson-rewrite.js";

const valid = {
  version: 1 as const,
  jobId: "11111111-1111-4111-8111-111111111111",
  runId: "11111111-1111-4111-8111-111111111111",
  lessonPlanId: "22222222-2222-4222-8222-222222222222",
  organizationId: "33333333-3333-4333-8333-333333333333",
  userId: "44444444-4444-4444-8444-444444444444",
};

describe("lesson rewrite queue contract", () => {
  it("accepts the identity-only v1 payload", () => {
    expect(parseLessonRewriteJob(valid)).toEqual(valid);
  });

  it("rejects instructions or any other unknown queue fields", () => {
    expect(() => parseLessonRewriteJob({ ...valid, instruction: "must not cross queue" }))
      .toThrow("invalid_lesson_rewrite_job");
  });

  it("rejects a job identity that is not the run identity", () => {
    expect(() => parseLessonRewriteJob({ ...valid, jobId: randomUUID() }))
      .toThrow("invalid_lesson_rewrite_job");
  });

  it("rejects mismatched identities even when both values are valid UUIDs", () => {
    expect(() => parseLessonRewriteJob({
      ...valid,
      runId: "55555555-5555-4555-8555-555555555555",
    })).toThrow("invalid_lesson_rewrite_job");
  });

  it("rejects malformed UUID identities", () => {
    expect(() => parseLessonRewriteJob({ ...valid, lessonPlanId: "not-a-uuid" }))
      .toThrow("invalid_lesson_rewrite_job");
  });

  it("retains a serialized payload-size rejection guard", () => {
    const oversized = { ...valid, padding: "x".repeat(LESSON_REWRITE_MAX_PAYLOAD_BYTES) };
    expect(new TextEncoder().encode(JSON.stringify(oversized)).byteLength)
      .toBeGreaterThan(LESSON_REWRITE_MAX_PAYLOAD_BYTES);
    expect(() => parseLessonRewriteJob(oversized)).toThrow("invalid_lesson_rewrite_job");
  });
});
