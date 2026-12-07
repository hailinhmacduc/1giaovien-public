import { describe, expect, it } from "vitest";
import {
  parseAuthoringInteractiveAiJob,
  parseFastInteractiveAiJob,
} from "../src/interactive-ai.js";
import { QUEUE } from "../src/queue.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORGANIZATION_ID = "22222222-2222-4222-8222-222222222222";
const FAST_JOB_ID = "ai-fast-33333333-3333-4333-8333-333333333333";
const AUTHORING_JOB_ID = "ai-authoring-44444444-4444-4444-8444-444444444444";

describe("interactive AI job contracts", () => {
  it("parses a server-owned homeroom draft job", () => {
    expect(parseFastInteractiveAiJob({
      version: 1,
      kind: "homeroom_draft",
      jobId: FAST_JOB_ID,
      userId: USER_ID,
      organizationId: ORGANIZATION_ID,
      task: "weekly_summary",
      context: { classId: "class-1", attendance: { present: 30 } },
    })).toEqual({
      version: 1,
      kind: "homeroom_draft",
      jobId: FAST_JOB_ID,
      userId: USER_ID,
      organizationId: ORGANIZATION_ID,
      task: "weekly_summary",
      context: { classId: "class-1", attendance: { present: 30 } },
    });
  });

  it.each([
    ["worksheet plan", { version: 1, kind: "worksheet_plan", jobId: AUTHORING_JOB_ID, userId: USER_ID, organizationId: ORGANIZATION_ID, context: { worksheetId: "ws-1" } }],
    ["worksheet rewrite", { version: 1, kind: "worksheet_rewrite", jobId: AUTHORING_JOB_ID, userId: USER_ID, organizationId: ORGANIZATION_ID, context: { worksheetId: "ws-1", questionId: "q1" } }],
  ])("parses a server-owned %s job", (_label, job) => {
    expect(parseAuthoringInteractiveAiJob(job)).toEqual(job);
  });

  it("publishes separate queue names for fast and authoring work", () => {
    expect(QUEUE.interactiveFast).toBe("ai.interactive.fast");
    expect(QUEUE.interactiveAuthoring).toBe("ai.interactive.authoring");
  });

  it.each([
    ["unknown key", { version: 1, kind: "homeroom_draft", jobId: FAST_JOB_ID, userId: USER_ID, organizationId: ORGANIZATION_ID, task: "weekly_summary", context: {}, priority: "urgent" }],
    ["invalid UUID", { version: 1, kind: "homeroom_draft", jobId: "ai-fast-not-a-uuid", userId: USER_ID, organizationId: ORGANIZATION_ID, task: "weekly_summary", context: {} }],
    ["an authoring job on the fast prefix", { version: 1, kind: "worksheet_plan", jobId: FAST_JOB_ID, userId: USER_ID, organizationId: ORGANIZATION_ID, context: {} }],
    ["unsupported homeroom task", { version: 1, kind: "homeroom_draft", jobId: FAST_JOB_ID, userId: USER_ID, organizationId: ORGANIZATION_ID, task: "write_report", context: {} }],
    ["client-selected provider", { version: 1, kind: "worksheet_plan", jobId: AUTHORING_JOB_ID, userId: USER_ID, organizationId: ORGANIZATION_ID, context: {}, provider: "openai" }],
    ["client-selected model", { version: 1, kind: "worksheet_rewrite", jobId: AUTHORING_JOB_ID, userId: USER_ID, organizationId: ORGANIZATION_ID, context: {}, model: "deepseek-v4" }],
    ["oversized context", { version: 1, kind: "worksheet_plan", jobId: AUTHORING_JOB_ID, userId: USER_ID, organizationId: ORGANIZATION_ID, context: { content: "x".repeat(256 * 1024) } }],
  ])("rejects %s with the stable public contract code", (_label, job) => {
    const parser = (job as { kind?: unknown }).kind === "homeroom_draft"
      ? parseFastInteractiveAiJob
      : parseAuthoringInteractiveAiJob;
    expect(() => parser(job)).toThrowError("invalid_interactive_ai_job");
  });
});
