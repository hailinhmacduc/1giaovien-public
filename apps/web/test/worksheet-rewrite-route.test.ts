import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  assertEntitlement: vi.fn(),
  suggestWorksheetQuestion: vi.fn(),
  rewriteWorksheetQuestion: vi.fn(),
  prepareWorksheetRewriteJob: vi.fn(),
  enqueueInteractiveAi: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/billing/service.js", () => ({ assertEntitlement: mocks.assertEntitlement }));
vi.mock("../lib/worksheets/worksheet-service.js", () => ({
  suggestWorksheetQuestion: mocks.suggestWorksheetQuestion,
  rewriteWorksheetQuestion: mocks.rewriteWorksheetQuestion,
  prepareWorksheetRewriteJob: mocks.prepareWorksheetRewriteJob,
  WorksheetServiceError: class WorksheetServiceError extends Error { constructor(public code: string, message: string) { super(message); } },
}));
vi.mock("../lib/ai/interactive-jobs.js", () => ({ enqueueInteractiveAi: mocks.enqueueInteractiveAi }));

import { POST } from "../app/api/worksheets/[id]/questions/[questionId]/rewrite/route.js";

describe("worksheet rewrite route", () => {
  beforeEach(() => {
    mocks.createServerSupabase.mockReset();
    mocks.createServiceSupabase.mockReset();
    mocks.createServiceSupabase.mockReturnValue({});
    mocks.assertEntitlement.mockReset();
    mocks.assertEntitlement.mockResolvedValue({});
    mocks.suggestWorksheetQuestion.mockReset();
    mocks.rewriteWorksheetQuestion.mockReset();
    mocks.prepareWorksheetRewriteJob.mockReset();
    mocks.enqueueInteractiveAi.mockReset();
    mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) } });
    mocks.suggestWorksheetQuestion.mockResolvedValue({ revisionNo: 2, document: { sections: [] } });
    mocks.prepareWorksheetRewriteJob.mockResolvedValue({
      version: 1,
      kind: "worksheet_rewrite",
      jobId: "ai-authoring-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      userId: "user-1",
      organizationId: "org-1",
      context: { worksheetId: "ws", revisionNo: 2, questionId: "q1", mode: "suggest" },
    });
    mocks.enqueueInteractiveAi.mockResolvedValue({
      jobId: "ai-authoring-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      statusUrl: "/api/ai-jobs/ai-authoring-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });
  });

  it("queues an AI proposal and returns the owner-only polling URL", async () => {
    const response = await POST(new Request("http://localhost/api/worksheets/ws/questions/q1/rewrite", { method: "POST", body: JSON.stringify({ revisionNo: 2, mode: "suggest" }) }), { params: Promise.resolve({ id: "ws", questionId: "q1" }) });
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({
      jobId: "ai-authoring-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      statusUrl: "/api/ai-jobs/ai-authoring-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });
    expect(mocks.prepareWorksheetRewriteJob).toHaveBeenCalledWith(expect.anything(), "user-1", "ws", 2, "q1", undefined, "suggest");
    expect(mocks.enqueueInteractiveAi).toHaveBeenCalledWith(expect.objectContaining({ kind: "worksheet_rewrite" }));
    expect(mocks.suggestWorksheetQuestion).not.toHaveBeenCalled();
    expect(mocks.rewriteWorksheetQuestion).not.toHaveBeenCalled();
  });
});
