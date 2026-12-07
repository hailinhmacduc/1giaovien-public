import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  review: vi.fn(),
  reconcile: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({
  createServerSupabase: vi.fn(async () => ({})),
}));

vi.mock("../lib/textbooks/platform-auth.js", () => ({
  PlatformAccessError: class PlatformAccessError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  },
  requirePlatformRole: vi.fn(async () => ({ userId: "00000000-0000-4000-8000-000000000001" })),
}));

vi.mock("../lib/textbooks/structure-review.js", () => ({
  TextbookStructureError: class TextbookStructureError extends Error {
    constructor(readonly code: string, readonly checks: string[] = []) {
      super(code);
    }
  },
  reviewTextbookEdition: mocks.review,
}));

vi.mock("../lib/textbooks/job-dispatch.js", () => ({
  reconcileTextbookOutbox: mocks.reconcile,
}));

import { POST } from "../app/api/admin/textbooks/editions/[id]/review/route.js";

describe("POST textbook edition review", () => {
  beforeEach(() => {
    mocks.review.mockReset();
    mocks.reconcile.mockReset();
  });

  it("best-effort reconciles the chunk outbox only after the transactional review succeeds", async () => {
    const editionId = crypto.randomUUID();
    const ingestionRunId = crypto.randomUUID();
    mocks.review.mockResolvedValue({ editionId, ingestionRunId, contentStatus: "review" });
    mocks.reconcile.mockResolvedValue(undefined);

    const response = await POST(new Request("http://localhost/review", { method: "POST" }), {
      params: Promise.resolve({ id: editionId }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ editionId, ingestionRunId, contentStatus: "review" });
    expect(mocks.reconcile).toHaveBeenCalledOnce();
    expect(mocks.review.mock.invocationCallOrder[0]).toBeLessThan(mocks.reconcile.mock.invocationCallOrder[0]!);
  });

  it("does not enqueue when the review gate rejects the edition", async () => {
    mocks.review.mockRejectedValue(new Error("review failed"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      const response = await POST(new Request("http://localhost/review", { method: "POST" }), {
        params: Promise.resolve({ id: crypto.randomUUID() }),
      });

      expect(response.status).toBe(500);
    expect(mocks.reconcile).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });
});
